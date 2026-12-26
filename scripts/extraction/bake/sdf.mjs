// Signed-distance primitives, chainable transforms and noise for the offline sculpt tool.
// Node 22 ESM. No DOM, no three.js. Metres, Y up.
export const TAU = Math.PI * 2;

export function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }
export function lerp(a, b, t) { return a + (b - a) * t; }

// Quadratic polynomial smooth min/max. Exactly min/max when |a-b| >= k. k<=0 is plain min/max.
export function smin(a, b, k) {
  if (!(k > 0)) return a < b ? a : b;
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return (a < b ? a : b) - h * h * k * 0.25;
}
export function smax(a, b, k) { return -smin(-a, -b, k); }

// ---------------------------------------------------------------------------
// rotation helpers (no allocation in the hot closures)
function rotFwd(px, py, pz, rx, ry, rz) {
  let c = Math.cos(rx), s = Math.sin(rx);
  const x0 = px, y0 = c * py - s * pz, z0 = s * py + c * pz;
  c = Math.cos(ry); s = Math.sin(ry);
  const x1 = c * x0 + s * z0, z1 = -s * x0 + c * z0, y1 = y0;
  c = Math.cos(rz); s = Math.sin(rz);
  return [c * x1 - s * y1, s * x1 + c * y1, z1];
}
function rotateBB(bb, rx, ry, rz) {
  if (!bb) return null;
  let mnx = Infinity, mny = Infinity, mnz = Infinity;
  let mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < 8; i++) {
    const p = rotFwd(i & 1 ? bb[3] : bb[0], i & 2 ? bb[4] : bb[1], i & 4 ? bb[5] : bb[2], rx, ry, rz);
    if (p[0] < mnx) mnx = p[0]; if (p[0] > mxx) mxx = p[0];
    if (p[1] < mny) mny = p[1]; if (p[1] > mxy) mxy = p[1];
    if (p[2] < mnz) mnz = p[2]; if (p[2] > mxz) mxz = p[2];
  }
  return [mnx, mny, mnz, mxx, mxy, mxz];
}

// A shape is { dist(x,y,z), c:[x,y,z], R, bb? }. c/R bound the surface (R may be Infinity).
// bb is an exact or conservative AABB [minx,miny,minz,maxx,maxy,maxz] or null when unbounded.
export class Shape {
  constructor(dist, c, R, bb) {
    this.dist = dist; this.c = c; this.R = R; this.bb = bb === undefined ? null : bb;
  }
  at(x, y, z) {
    const d = this.dist, c = this.c, R = this.R, bb = this.bb;
    return new Shape((px, py, pz) => d(px - x, py - y, pz - z),
      [c[0] + x, c[1] + y, c[2] + z], R,
      bb ? [bb[0] + x, bb[1] + y, bb[2] + z, bb[3] + x, bb[4] + y, bb[5] + z] : null);
  }
  // rotates about the shape's current origin; authors write box(...).rot(...).at(...)
  rot(rx, ry, rz) {
    const d = this.dist, c = this.c, R = this.R, bb = this.bb;
    const nc = rotFwd(c[0], c[1], c[2], rx, ry, rz);
    const c0 = Math.cos(rx), s0 = -Math.sin(rx);
    const c1 = Math.cos(ry), s1 = -Math.sin(ry);
    const c2 = Math.cos(rz), s2 = -Math.sin(rz);
    return new Shape((px, py, pz) => {
      // R^-1 = Rx(-rx) Ry(-ry) Rz(-rz)
      let x = c2 * px - s2 * py, y = s2 * px + c2 * py, z = pz;
      let x2 = c1 * x + s1 * z, z2 = -s1 * x + c1 * z, y2 = y;
      let y3 = c0 * y2 - s0 * z2, z3 = s0 * y2 + c0 * z2;
      return d(x2, y3, z3);
    }, nc, R, rotateBB(bb, rx, ry, rz));
  }
  scale(s) { return this.stretch(s, s, s); }
  stretch(sx, sy, sz) {
    const d = this.dist, c = this.c, R = this.R, bb = this.bb;
    const m = Math.min(sx, sy, sz), M = Math.max(sx, sy, sz);
    let nbb = null;
    if (bb) {
      const x0 = Math.min(bb[0] * sx, bb[3] * sx), x1 = Math.max(bb[0] * sx, bb[3] * sx);
      const y0 = Math.min(bb[1] * sy, bb[4] * sy), y1 = Math.max(bb[1] * sy, bb[4] * sy);
      const z0 = Math.min(bb[2] * sz, bb[5] * sz), z1 = Math.max(bb[2] * sz, bb[5] * sz);
      nbb = [x0, y0, z0, x1, y1, z1];
    }
    return new Shape((x, y, z) => m * d(x / sx, y / sy, z / sz),
      [c[0] * sx, c[1] * sy, c[2] * sz], R === Infinity ? Infinity : R * M, nbb);
  }
  round(r) {
    const d = this.dist, c = this.c, R = this.R, bb = this.bb;
    return new Shape((x, y, z) => d(x, y, z) - r, c,
      R === Infinity ? Infinity : R + r,
      bb ? [bb[0] - r, bb[1] - r, bb[2] - r, bb[3] + r, bb[4] + r, bb[5] + r] : null);
  }
  shell(t) {
    const d = this.dist, c = this.c, R = this.R, bb = this.bb;
    return new Shape((x, y, z) => Math.abs(d(x, y, z)) - t, c,
      R === Infinity ? Infinity : R + t,
      bb ? [bb[0] - t, bb[1] - t, bb[2] - t, bb[3] + t, bb[4] + t, bb[5] + t] : null);
  }
  mirror() {
    const d = this.dist, c = this.c, R = this.R, bb = this.bb;
    let nbb = null;
    if (bb) nbb = [-bb[3], bb[1], bb[2], -bb[0], bb[4], bb[5]];
    return new Shape((x, y, z) => d(-x, y, z), [-c[0], c[1], c[2]], R, nbb);
  }
}

// ---------------------------------------------------------------------------
// primitives
export function sphere(r) {
  return new Shape((x, y, z) => Math.sqrt(x * x + y * y + z * z) - r,
    [0, 0, 0], r, [-r, -r, -r, r, r, r]);
}
export function ellipsoid(rx, ry, rz) {
  const irx = 1 / rx, iry = 1 / ry, irz = 1 / rz;
  const jrx = 1 / (rx * rx), jry = 1 / (ry * ry), jrz = 1 / (rz * rz);
  const R = Math.max(rx, ry, rz), mn = Math.min(rx, ry, rz);
  return new Shape((x, y, z) => {
    const k0 = Math.sqrt(x * x * irx * irx + y * y * iry * iry + z * z * irz * irz);
    if (k0 < 1e-12) return -mn;
    const k1 = Math.sqrt(x * x * jrx * jrx + y * y * jry * jry + z * z * jrz * jrz);
    if (k1 < 1e-12) return -mn;
    return k0 * (k0 - 1) / k1;
  }, [0, 0, 0], R, [-rx, -ry, -rz, rx, ry, rz]);
}
export function capsule(a, b, r) {
  const ax = a[0], ay = a[1], az = a[2], bx = b[0], by = b[1], bz = b[2];
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const l2 = dx * dx + dy * dy + dz * dz;
  const R = 0.5 * Math.sqrt(l2) + r;
  const mnx = Math.min(ax, bx) - r, mny = Math.min(ay, by) - r, mnz = Math.min(az, bz) - r;
  const mxx = Math.max(ax, bx) + r, mxy = Math.max(ay, by) + r, mxz = Math.max(az, bz) + r;
  return new Shape((x, y, z) => {
    const px = x - ax, py = y - ay, pz = z - az;
    const h = l2 > 1e-12 ? clamp((px * dx + py * dy + pz * dz) / l2, 0, 1) : 0;
    const qx = px - dx * h, qy = py - dy * h, qz = pz - dz * h;
    return Math.sqrt(qx * qx + qy * qy + qz * qz) - r;
  }, [(ax + bx) / 2, (ay + by) / 2, (az + bz) / 2], R, [mnx, mny, mnz, mxx, mxy, mxz]);
}
// round cone between two spheres
export function cone(a, b, r1, r2) {
  const ax = a[0], ay = a[1], az = a[2], bx = b[0], by = b[1], bz = b[2];
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const l2 = dx * dx + dy * dy + dz * dz;
  if (l2 < 1e-12) return sphere(r1).at(ax, ay, az);
  const rr = r1 - r2;
  const a2 = Math.max(l2 - rr * rr, 1e-9);
  const il2 = 1 / l2;
  const R = 0.5 * Math.sqrt(l2) + Math.max(r1, r2);
  const rm = Math.max(r1, r2);
  const mnx = Math.min(ax, bx) - rm, mny = Math.min(ay, by) - rm, mnz = Math.min(az, bz) - rm;
  const mxx = Math.max(ax, bx) + rm, mxy = Math.max(ay, by) + rm, mxz = Math.max(az, bz) + rm;
  return new Shape((x, y, z) => {
    const pax = x - ax, pay = y - ay, paz = z - az;
    const yv = pax * dx + pay * dy + paz * dz;
    const zv = yv - l2;
    const qx = pax * l2 - dx * yv, qy = pay * l2 - dy * yv, qz = paz * l2 - dz * yv;
    const x2 = qx * qx + qy * qy + qz * qz;
    const y2 = yv * yv * l2;
    const z2 = zv * zv * l2;
    const k = (rr < 0 ? -1 : rr > 0 ? 1 : 0) * rr * rr * x2;
    if ((zv < 0 ? -1 : zv > 0 ? 1 : 0) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
    if ((yv < 0 ? -1 : yv > 0 ? 1 : 0) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
    return (Math.sqrt(x2 * a2 * il2) + yv * rr) * il2 - r1;
  }, [(ax + bx) / 2, (ay + by) / 2, (az + bz) / 2], R, [mnx, mny, mnz, mxx, mxy, mxz]);
}
// hx..hz are the OUTER half extents including rounding
export function box(hx, hy, hz, round = 0) {
  const r = round, ix = hx - r, iy = hy - r, iz = hz - r;
  return new Shape((x, y, z) => {
    const qx = Math.abs(x) - ix, qy = Math.abs(y) - iy, qz = Math.abs(z) - iz;
    const mx = Math.max(qx, 0), my = Math.max(qy, 0), mz = Math.max(qz, 0);
    return Math.sqrt(mx * mx + my * my + mz * mz) + Math.min(Math.max(qx, qy, qz), 0) - r;
  }, [0, 0, 0], Math.sqrt(hx * hx + hy * hy + hz * hz), [-hx, -hy, -hz, hx, hy, hz]);
}
// vertical cylinder, round rounds the top/bottom rims
export function cyl(halfHeight, r, round = 0) {
  const rr = r - round, hh = halfHeight - round;
  return new Shape((x, y, z) => {
    const dx = Math.sqrt(x * x + z * z) - rr;
    const dy = Math.abs(y) - hh;
    const mx = Math.max(dx, 0), my = Math.max(dy, 0);
    return Math.sqrt(mx * mx + my * my) + Math.min(Math.max(dx, dy), 0) - round;
  }, [0, 0, 0], Math.sqrt(r * r + halfHeight * halfHeight), [-r, -halfHeight, -r, r, halfHeight, r]);
}
export function torus(R, r) {
  return new Shape((x, y, z) => {
    const qx = Math.sqrt(x * x + z * z) - R;
    return Math.sqrt(qx * qx + y * y) - r;
  }, [0, 0, 0], R + r, [-R - r, -r, -R - r, R + r, r, R + r]);
}
// smooth union chain of round cones
export function tube(points, radii, k = 0) {
  const n = points.length;
  if (n < 2) throw new Error('tube needs at least 2 points');
  const rs = typeof radii === 'number' ? null : radii;
  let rmax = 0;
  if (rs) { for (let i = 0; i < rs.length; i++) if (rs[i] > rmax) rmax = rs[i]; } else rmax = radii;
  let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < n; i++) {
    const p = points[i];
    if (p[0] < mnx) mnx = p[0]; if (p[0] > mxx) mxx = p[0];
    if (p[1] < mny) mny = p[1]; if (p[1] > mxy) mxy = p[1];
    if (p[2] < mnz) mnz = p[2]; if (p[2] > mxz) mxz = p[2];
  }
  const c = [(mnx + mxx) / 2, (mny + mxy) / 2, (mnz + mxz) / 2];
  let R = 0;
  for (let i = 0; i < n; i++) {
    const p = points[i];
    const d = Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]);
    if (d > R) R = d;
  }
  R += rmax;
  const segs = [];
  for (let i = 0; i < n - 1; i++) {
    segs.push(cone(points[i], points[i + 1], rs ? rs[i] : radii, rs ? rs[i + 1] : radii));
  }
  return new Shape((x, y, z) => {
    let d = Infinity;
    for (let i = 0; i < segs.length; i++) d = smin(d, segs[i].dist(x, y, z), k);
    return d;
  }, c, R, [mnx - rmax, mny - rmax, mnz - rmax, mxx + rmax, mxy + rmax, mxz + rmax]);
}

// --- 2D polygon helpers -----------------------------------------------------
function polyArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return a * 0.5;
}
function polyPerim(pts) {
  let p = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) p += Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
  return p;
}
// signed 2D distance to a simple polygon (any winding)
function polyDist2(px, py, pts) {
  let d2 = Infinity, ins = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const ax = pts[j][0], ay = pts[j][1], bx = pts[i][0], by = pts[i][1];
    const ex = bx - ax, ey = by - ay;
    const wx = px - ax, wy = py - ay;
    const ee = ex * ex + ey * ey;
    let t = ee > 0 ? (wx * ex + wy * ey) / ee : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = wx - ex * t, dy = wy - ey * t;
    const dd = dx * dx + dy * dy;
    if (dd < d2) d2 = dd;
    if (((by > py) !== (ay > py)) && (px < (ax - bx) * (py - by) / (ay - by) + bx)) ins = !ins;
  }
  return ins ? -Math.sqrt(d2) : Math.sqrt(d2);
}
// inward offset of a CCW polygon by d (line intersection)
function offsetPolygon(pts, d) {
  const n = pts.length;
  if (d <= 0) return pts;
  const lines = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    let ex = b[0] - a[0], ey = b[1] - a[1];
    const len = Math.hypot(ex, ey) || 1;
    ex /= len; ey /= len;
    const nx = -ey, ny = ex; // left of travel = inward for CCW
    lines.push([a[0] + nx * d, a[1] + ny * d, ex, ey]);
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const l1 = lines[(i - 1 + n) % n], l2 = lines[i];
    const det = l1[2] * l2[3] - l1[3] * l2[2];
    if (Math.abs(det) < 1e-9) { out.push([l2[0], l2[1]]); continue; }
    const t = ((l2[0] - l1[0]) * l2[3] - (l2[1] - l1[1]) * l2[2]) / det;
    out.push([l1[0] + l1[2] * t, l1[1] + l1[3] * t]);
  }
  return out;
}
function shrinkPoly(pts, round) {
  if (round <= 0) return pts;
  const area = Math.abs(polyArea(pts));
  const perim = polyPerim(pts);
  const inr = perim > 1e-9 ? (2 * area) / perim : 0;
  const rr = Math.min(round, inr * 0.45);
  return offsetPolygon(pts, rr);
}
// arbitrary simple polygon extruded. axis 'x': pts are [z,y]; 'z': [x,y]; 'y': [x,z].
export function poly(points2D, halfDepth, round = 0, axis = 'x') {
  if (points2D.length < 3) throw new Error('poly needs at least 3 points');
  let pts = points2D;
  if (polyArea(pts) < 0) pts = pts.slice().reverse();
  const rr = Math.min(round, (polyPerim(pts) > 1e-9 ? (2 * Math.abs(polyArea(pts))) / polyPerim(pts) : 0) * 0.45);
  const shrunk = offsetPolygon(pts, rr);
  const hd = halfDepth - rr;
  // bounds from the original polygon
  let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const u = pts[i][0], v = pts[i][1];
    let x0, y0, z0, x1, y1, z1;
    if (axis === 'x') { x0 = -halfDepth; x1 = halfDepth; y0 = y1 = v; z0 = z1 = u; }
    else if (axis === 'z') { x0 = x1 = u; y0 = y1 = v; z0 = -halfDepth; z1 = halfDepth; }
    else { x0 = x1 = u; y0 = -halfDepth; y1 = halfDepth; z0 = z1 = v; }
    if (x0 < mnx) mnx = x0; if (x1 > mxx) mxx = x1;
    if (y0 < mny) mny = y0; if (y1 > mxy) mxy = y1;
    if (z0 < mnz) mnz = z0; if (z1 > mxz) mxz = z1;
  }
  const c = [(mnx + mxx) / 2, (mny + mxy) / 2, (mnz + mxz) / 2];
  let R = 0;
  for (let i = 0; i < pts.length; i++) {
    const u = pts[i][0], v = pts[i][1];
    let x, y, z;
    if (axis === 'x') { x = halfDepth; y = v; z = u; }
    else if (axis === 'z') { x = u; y = v; z = halfDepth; }
    else { x = u; y = halfDepth; z = v; }
    const d = Math.hypot(x - c[0], y - c[1], z - c[2]);
    if (d > R) R = d;
  }
  return new Shape((x, y, z) => {
    let u, v, w;
    if (axis === 'x') { u = z; v = y; w = x; }
    else if (axis === 'z') { u = x; v = y; w = z; }
    else { u = x; v = z; w = y; }
    const d2 = polyDist2(u, v, shrunk);
    const dw = Math.abs(w) - hd;
    const mx = Math.max(d2, 0), mw = Math.max(dw, 0);
    return Math.sqrt(mx * mx + mw * mw) + Math.min(Math.max(d2, dw), 0) - rr;
  }, c, R, [mnx, mny, mnz, mxx, mxy, mxz]);
}
// polygon revolved around Y; points2D are [r,y] with r>=0
export function lathe(points2D, round = 0) {
  if (points2D.length < 3) throw new Error('lathe needs at least 3 points');
  let pts = points2D;
  if (polyArea(pts) < 0) pts = pts.slice().reverse();
  const rr = Math.min(round, (polyPerim(pts) > 1e-9 ? (2 * Math.abs(polyArea(pts))) / polyPerim(pts) : 0) * 0.45);
  const shrunk = offsetPolygon(pts, rr);
  let rmax = 0, ymin = Infinity, ymax = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    if (pts[i][0] > rmax) rmax = pts[i][0];
    if (pts[i][1] < ymin) ymin = pts[i][1];
    if (pts[i][1] > ymax) ymax = pts[i][1];
  }
  const cy = (ymin + ymax) / 2;
  let R = 0;
  for (let i = 0; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0], pts[i][1] - cy);
    if (d > R) R = d;
  }
  return new Shape((x, y, z) => {
    const r = Math.sqrt(x * x + z * z);
    return polyDist2(r, y, shrunk) - rr;
  }, [0, cy, 0], R, [-rmax, ymin, -rmax, rmax, ymax, rmax]);
}
// flat ribbon along a polyline. up = ribbon normal, halfWidth across, halfThick along up.
export function strap(points, halfWidth, halfThick, up) {
  const n = points.length;
  if (n < 2) throw new Error('strap needs at least 2 points');
  let ux = up[0], uy = up[1], uz = up[2];
  const ul = Math.hypot(ux, uy, uz);
  if (ul > 1e-9) { ux /= ul; uy /= ul; uz /= ul; }
  else { ux = 0; uy = 1; uz = 0; }
  const segs = [];
  let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < n; i++) {
    const p = points[i];
    if (p[0] < mnx) mnx = p[0]; if (p[0] > mxx) mxx = p[0];
    if (p[1] < mny) mny = p[1]; if (p[1] > mxy) mxy = p[1];
    if (p[2] < mnz) mnz = p[2]; if (p[2] > mxz) mxz = p[2];
  }
  for (let i = 0; i < n - 1; i++) {
    const a = points[i], b = points[i + 1];
    let dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-9) continue;
    dx /= len; dy /= len; dz /= len;

    // Build a complete orthonormal frame for every segment.  Projecting up
    // onto the tangent's perpendicular plane preserves the old orientation
    // for ordinary ribbons.  When up is parallel to the tangent, projection
    // alone collapses to zero; in that case project the coordinate axis
    // least aligned with the tangent instead.  A zero third axis here used
    // to turn a short segment into an infinite, mesh-tearing slab.
    const ud = dx * ux + dy * uy + dz * uz;
    let nx = ux - dx * ud, ny = uy - dy * ud, nz = uz - dz * ud;
    let nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-7) {
      let rx = 0, ry = 0, rz = 0;
      const ax = Math.abs(dx), ay = Math.abs(dy), az = Math.abs(dz);
      if (ax <= ay && ax <= az) rx = 1;
      else if (ay <= az) ry = 1;
      else rz = 1;
      const rd = dx * rx + dy * ry + dz * rz;
      nx = rx - dx * rd; ny = ry - dy * rd; nz = rz - dz * rd;
      nl = Math.hypot(nx, ny, nz);
    }
    // For a unit tangent the least-aligned axis above always has a nonzero
    // perpendicular component.  Keep a defensive normalization for roundoff.
    if (nl > 1e-12) { nx /= nl; ny /= nl; nz /= nl; }
    else { nx = 1; ny = 0; nz = 0; }

    let sx = dy * nz - dz * ny, sy = dz * nx - dx * nz, sz = dx * ny - dy * nx;
    const sl = Math.hypot(sx, sy, sz);
    if (sl > 1e-12) { sx /= sl; sy /= sl; sz /= sl; }
    else {
      // Unreachable for the orthonormal frame above, but never emit a
      // degenerate axis if presented with pathological floating point input.
      sx = 1 - dx * dx; sy = -dx * dy; sz = -dx * dz;
      const q = Math.hypot(sx, sy, sz);
      if (q > 1e-12) { sx /= q; sy /= q; sz /= q; }
      else { sx = 0; sy = 1; sz = 0; }
    }
    segs.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2,
      dx, dy, dz, sx, sy, sz, nx, ny, nz, len / 2 + halfThick]);
  }
  const hw = halfWidth, ht = halfThick;
  const c = [(mnx + mxx) / 2, (mny + mxy) / 2, (mnz + mxz) / 2];
  let R = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(points[i][0] - c[0], points[i][1] - c[1], points[i][2] - c[2]);
    if (d > R) R = d;
  }
  R += hw + ht;
  const ex = hw + ht;
  return new Shape((x, y, z) => {
    let d = Infinity;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      const px = x - s[0], py = y - s[1], pz = z - s[2];
      const a = px * s[3] + py * s[4] + pz * s[5];
      const b = px * s[6] + py * s[7] + pz * s[8];
      const cc = px * s[9] + py * s[10] + pz * s[11];
      const qa = Math.abs(a) - s[12], qb = Math.abs(b) - hw, qc = Math.abs(cc) - ht;
      const mx = Math.max(qa, 0), my = Math.max(qb, 0), mz = Math.max(qc, 0);
      const dd = Math.sqrt(mx * mx + my * my + mz * mz) + Math.min(Math.max(qa, qb, qc), 0) - 0.001;
      d = smin(d, dd, 0.002);
    }
    return d;
  }, c, R, [mnx - ex, mny - ex, mnz - ex, mxx + ex, mxy + ex, mxz + ex]);
}
export function halfspace(nx, ny, nz, d) {
  const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
  return new Shape((x, y, z) => nx * x + ny * y + nz * z - d, [nx * d, ny * d, nz * d], Infinity, null);
}
export function fn(f, c, R) { return new Shape(f, c, R, null); }

// ---------------------------------------------------------------------------
// noise (own seeded permutation table)
const perm = new Uint8Array(512);
(function () {
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  let s = 1337;
  for (let i = 255; i > 0; i--) {
    s = (s * 16807) % 2147483647;
    const j = s % (i + 1);
    const t = p[i]; p[i] = p[j]; p[j] = t;
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
})();
function fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
function pgrad(hash, x, y, z) {
  const h = hash & 15;
  const u = h < 8 ? x : y;
  const v = h < 4 ? y : (h === 12 || h === 14 ? x : z);
  return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}
// gradient noise, roughly -1..1
export function noise3(x, y, z) {
  const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
  const X = fx & 255, Y = fy & 255, Z = fz & 255;
  x -= fx; y -= fy; z -= fz;
  const u = fade(x), v = fade(y), w = fade(z);
  const A = perm[X] + Y, AA = perm[A] + Z, AB = perm[A + 1] + Z;
  const B = perm[X + 1] + Y, BA = perm[B] + Z, BB = perm[B + 1] + Z;
  const l1 = pgrad(perm[AA], x, y, z) + u * (pgrad(perm[BA], x - 1, y, z) - pgrad(perm[AA], x, y, z));
  const l2 = pgrad(perm[AB], x, y - 1, z) + u * (pgrad(perm[BB], x - 1, y - 1, z) - pgrad(perm[AB], x, y - 1, z));
  const l3 = pgrad(perm[AA + 1], x, y, z - 1) + u * (pgrad(perm[BA + 1], x - 1, y, z - 1) - pgrad(perm[AA + 1], x, y, z - 1));
  const l4 = pgrad(perm[AB + 1], x, y - 1, z - 1) + u * (pgrad(perm[BB + 1], x - 1, y - 1, z - 1) - pgrad(perm[AB + 1], x, y - 1, z - 1));
  const m1 = l1 + v * (l2 - l1);
  const m2 = l3 + v * (l4 - l3);
  return m1 + w * (m2 - m1);
}
export function fbm3(x, y, z, oct = 4) {
  let a = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) { a += amp * noise3(x * f, y * f, z * f); norm += amp; amp *= 0.5; f *= 2; }
  return a / norm;
}
export function ridge3(x, y, z, oct = 4) {
  let a = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) { const n = 1 - Math.abs(noise3(x * f, y * f, z * f)); a += amp * n * n; norm += amp; amp *= 0.5; f *= 2; }
  return a / norm;
}
// Worley: returns {f1,f2} distances to the nearest two feature points.
export function cell3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let f1 = Infinity, f2 = Infinity;
  for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const cx = xi + dx, cy = yi + dy, cz = zi + dz;
    const h = perm[(perm[(perm[cx & 255] + cy) & 255] + cz) & 255];
    const px = cx + perm[h] / 255;
    const py = cy + perm[(h + 1) & 255] / 255;
    const pz = cz + perm[(h + 2) & 255] / 255;
    const d = Math.sqrt((x - px) * (x - px) + (y - py) * (y - py) + (z - pz) * (z - pz));
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
  }
  return { f1, f2 };
}
