// PhysWorld — deterministic broadphase + collision for yaw-rotated boxes and
// vertical cylinders. No THREE import; vectors are treated as {x,y,z}.
// Broadphase: uniform 4 m grid with 8 m margin, integer stamps to dedupe.
// Raycast: 2D DDA over the grid + exact local-frame slab / cylinder tests.

const CELL = 4;
const MARGIN = 8;
const TERRAIN_H = [0, 0.05, 0.15];

// module-level scratch (no per-frame allocation)
const _n = { x: 0, y: 0, z: 0 };
const _pen = { nx: 0, nz: 0, d: 0 };

function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }

// Finite-number guard. A missing/undefined/NaN field must never reach the
// broadphase: NaN dimensions allocate zero-length arrays, every grid index
// becomes undefined, and the DDA node walk then never sees -1 (endless loop).
function num(v, d) {
  return (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity) ? v : d;
}

// LEVEL.bounds is spelled {x0,x1,z0,z1}; accept {minX,maxX,minZ,maxZ} as well
// and always return a sane, ordered, finite rectangle.
function readBounds(b) {
  const x0 = num(b && b.minX, num(b && b.x0, -62));
  const x1 = num(b && b.maxX, num(b && b.x1, 62));
  const z0 = num(b && b.minZ, num(b && b.z0, -86));
  const z1 = num(b && b.maxZ, num(b && b.z1, 84));
  return {
    minX: Math.min(x0, x1), maxX: Math.max(x0, x1),
    minZ: Math.min(z0, z1), maxZ: Math.max(z0, z1),
  };
}

export class PhysWorld {
  constructor(G) {
    this.G = G;
    this.level = G.level || {};
    this.bounds = readBounds(this.level.bounds);
    this._groundY = (this.level.groundY && this.level.groundY.bind(this.level)) || null;
    this._surface = (this.level.surface && this.level.surface.bind(this.level)) || null;

    // collider storage (slot array + id map + free list)
    this.cols = [];
    this.byId = new Map();
    this.freeSlots = [];
    this.nextId = 1;
    this.deadCount = 0;

    // broadphase grid
    this.gMinX = this.bounds.minX - MARGIN;
    this.gMinZ = this.bounds.minZ - MARGIN;
    this.gMaxX = this.bounds.maxX + MARGIN;
    this.gMaxZ = this.bounds.maxZ + MARGIN;
    this.gInv = 1 / CELL;
    this.gNX = Math.max(1, Math.ceil((this.gMaxX - this.gMinX) * this.gInv) | 0);
    this.gNZ = Math.max(1, Math.ceil((this.gMaxZ - this.gMinZ) * this.gInv) | 0);
    this.gHead = new Int32Array(this.gNX * this.gNZ).fill(-1);
    this.gNodeNext = new Int32Array(4096);
    this.gNodeCol = new Int32Array(4096);
    this.gNodeCount = 0;

    this.stamp = new Int32Array(1024);
    this.stampGen = 0;

    this._qList = new Array(2048);
    this._qCount = 0;
    this.n = { x: 0, y: 0, z: 0 };
    this._result = { grounded: false, wall: false, nx: 0, nz: 0, mat: 'concrete' };
  }

  // ---------------- collider management ----------------
  _ensureSlotCap(n) {
    if (n > this.stamp.length) {
      const len = Math.max(n * 2, 1024);
      const ns = new Int32Array(len);
      ns.set(this.stamp);
      this.stamp = ns;
    }
  }

  _computeAABB(col) {
    if (col.kind === 0) {
      const ex = Math.abs(col.cy) * col.hx + Math.abs(col.sy) * col.hz;
      const ez = Math.abs(col.sy) * col.hx + Math.abs(col.cy) * col.hz;
      col.minX = col.x - ex; col.maxX = col.x + ex;
      col.minZ = col.z - ez; col.maxZ = col.z + ez;
      col.minY = col.y - col.hy; col.maxY = col.y + col.hy;
    } else {
      col.minX = col.x - col.r; col.maxX = col.x + col.r;
      col.minZ = col.z - col.r; col.maxZ = col.z + col.r;
      col.minY = col.y - col.hh; col.maxY = col.y + col.hh;
    }
  }

  _cellX(x) {
    let i = ((x - this.gMinX) * this.gInv) | 0;
    if (i < 0) i = 0; else if (i >= this.gNX) i = this.gNX - 1;
    return i;
  }
  _cellZ(z) {
    let j = ((z - this.gMinZ) * this.gInv) | 0;
    if (j < 0) j = 0; else if (j >= this.gNZ) j = this.gNZ - 1;
    return j;
  }

  _ensureNodeCap(n) {
    if (n > this.gNodeNext.length) {
      const len = Math.max(n * 2, 4096);
      const a = new Int32Array(len); a.set(this.gNodeNext); this.gNodeNext = a;
      const b = new Int32Array(len); b.set(this.gNodeCol); this.gNodeCol = b;
    }
  }

  _insert(col) {
    const slot = col.slot;
    const x0 = this._cellX(col.minX), x1 = this._cellX(col.maxX);
    const z0 = this._cellZ(col.minZ), z1 = this._cellZ(col.maxZ);
    for (let j = z0; j <= z1; j++) {
      const row = j * this.gNX;
      for (let i = x0; i <= x1; i++) {
        this._ensureNodeCap(this.gNodeCount + 1);
        const n = this.gNodeCount++;
        this.gNodeCol[n] = slot;
        this.gNodeNext[n] = this.gHead[row + i];
        this.gHead[row + i] = n;
      }
    }
  }

  _rebuildGrid() {
    this.gHead.fill(-1);
    this.gNodeCount = 0;
    for (let s = 0; s < this.cols.length; s++) {
      const col = this.cols[s];
      if (col && col.alive) this._insert(col);
    }
    this.deadCount = 0;
  }

  _addCol(col) {
    let slot;
    if (this.freeSlots.length) {
      slot = this.freeSlots.pop();
      this.cols[slot] = col;
      col.slot = slot;
      this._rebuildGrid(); // old nodes may reference this slot
    } else {
      slot = this.cols.length;
      this.cols.push(col);
      col.slot = slot;
      this._ensureSlotCap(slot + 1);
      this._insert(col);
    }
    this.byId.set(col.id, col);
  }

  addBox(o) {
    const yaw = o.yaw || 0;
    const col = {
      id: this.nextId++, kind: 0,
      x: o.x, y: o.y, z: o.z,
      hx: o.hx, hy: o.hy, hz: o.hz,
      yaw, sy: Math.sin(yaw), cy: Math.cos(yaw),
      minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0,
      mat: o.mat || 'concrete',
      climb: !!o.climb, see: o.see !== false, nav: o.nav !== false,
      tag: o.tag === undefined ? null : o.tag,
      alive: true, slot: -1
    };
    this._computeAABB(col);
    this._addCol(col);
    return col.id;
  }

  addCyl(o) {
    const col = {
      id: this.nextId++, kind: 1,
      x: o.x, y: o.y, z: o.z, r: o.r, hh: o.hh,
      yaw: 0, sy: 0, cy: 1,
      minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0,
      mat: o.mat || 'concrete',
      climb: !!o.climb, see: o.see !== false, nav: o.nav !== false,
      tag: o.tag === undefined ? null : o.tag,
      alive: true, slot: -1
    };
    this._computeAABB(col);
    this._addCol(col);
    return col.id;
  }

  remove(id) {
    const col = this.byId.get(id);
    if (!col) return;
    col.alive = false;
    this.byId.delete(id);
    this.freeSlots.push(col.slot);
    this.cols[col.slot] = null;
    this.deadCount++;
    if (this.deadCount > 64 || this.deadCount > this.cols.length * 0.25) this._rebuildGrid();
  }

  get(id) { return this.byId.get(id) || null; }

  // ---------------- terrain ----------------
  ground(x, z) {
    // Tolerate a detached call (G.physics.ground passed as a bare function)
    // and a level without groundY: never throw, never return NaN.
    const fn = this && this._groundY;
    if (typeof fn === 'function') {
      const y = fn.call(this, x, z);
      return (typeof y === 'number' && y === y && y !== Infinity && y !== -Infinity) ? y : 0;
    }
    return 0;
  }
  _mat(x, z) {
    if (this._surface) {
      const m = this._surface(x, z);
      return m === undefined ? 'asphalt' : m;
    }
    return 'asphalt';
  }

  // ---------------- broadphase query ----------------
  _queryAABB(minX, minZ, maxX, maxZ) {
    this.stampGen++;
    const gen = this.stampGen;
    const x0 = this._cellX(minX), x1 = this._cellX(maxX);
    const z0 = this._cellZ(minZ), z1 = this._cellZ(maxZ);
    const head = this.gHead, nodeNext = this.gNodeNext, nodeCol = this.gNodeCol;
    const cols = this.cols, stamp = this.stamp;
    let qList = this._qList;
    let qCount = 0;
    for (let j = z0; j <= z1; j++) {
      const row = j * this.gNX;
      for (let i = x0; i <= x1; i++) {
        let node = head[row + i];
        while (node !== -1) {
          const slot = nodeCol[node];
          const col = cols[slot];
          if (col && col.alive && stamp[slot] !== gen) {
            stamp[slot] = gen;
            if (col.maxX >= minX && col.minX <= maxX && col.maxZ >= minZ && col.minZ <= maxZ) {
              if (qCount >= qList.length) {
                const nl = new Array(qList.length * 2);
                nl.set(qList);
                this._qList = nl;
                qList = nl;
              }
              qList[qCount++] = col;
            }
          }
          node = nodeNext[node];
        }
      }
    }
    this._qCount = qCount;
    return qCount;
  }

  query(x, z, r, fn) {
    const n = this._queryAABB(x - r, z - r, x + r, z + r);
    const list = this._qList;
    for (let i = 0; i < n; i++) fn(list[i]);
  }

  // ---------------- horizontal helpers ----------------
  _horizDist2(col, x, z) {
    if (col.kind === 0) {
      const dx = x - col.x, dz = z - col.z;
      const lx = col.cy * dx - col.sy * dz;
      const lz = col.sy * dx + col.cy * dz;
      const cx = clamp(lx, -col.hx, col.hx);
      const cz = clamp(lz, -col.hz, col.hz);
      const vx = lx - cx, vz = lz - cz;
      return vx * vx + vz * vz;
    } else {
      const dx = x - col.x, dz = z - col.z;
      const d2 = dx * dx + dz * dz;
      const r = col.r;
      if (d2 <= r * r) return 0;
      const d = Math.sqrt(d2) - r;
      return d * d;
    }
  }

  _penetration(col, x, z, r) {
    if (col.kind === 0) {
      const dx = x - col.x, dz = z - col.z;
      const lx = col.cy * dx - col.sy * dz;
      const lz = col.sy * dx + col.cy * dz;
      const cx = clamp(lx, -col.hx, col.hx);
      const cz = clamp(lz, -col.hz, col.hz);
      const vx = lx - cx, vz = lz - cz;
      const d2 = vx * vx + vz * vz;
      if (d2 >= r * r) { _pen.d = 0; return _pen; }
      if (d2 > 1e-12) {
        const d = Math.sqrt(d2);
        const inv = 1 / d;
        const nlx = vx * inv, nlz = vz * inv;
        _pen.nx = nlx * col.cy + nlz * col.sy;
        _pen.nz = -nlx * col.sy + nlz * col.cy;
        _pen.d = r - d;
      } else {
        const px1 = col.hx - lx, px2 = col.hx + lx;
        const pz1 = col.hz - lz, pz2 = col.hz + lz;
        let m = px1, ax = 1, az = 0;
        if (px2 < m) { m = px2; ax = -1; az = 0; }
        if (pz1 < m) { m = pz1; ax = 0; az = 1; }
        if (pz2 < m) { m = pz2; ax = 0; az = -1; }
        _pen.nx = ax * col.cy + az * col.sy;
        _pen.nz = -ax * col.sy + az * col.cy;
        _pen.d = m + r;
      }
    } else {
      const dx = x - col.x, dz = z - col.z;
      const d2 = dx * dx + dz * dz;
      const rr = col.r + r;
      if (d2 >= rr * rr) { _pen.d = 0; return _pen; }
      const d = Math.sqrt(d2);
      if (d > 1e-9) {
        const inv = 1 / d;
        _pen.nx = dx * inv; _pen.nz = dz * inv;
        _pen.d = rr - d;
      } else {
        _pen.nx = 1; _pen.nz = 0; _pen.d = rr;
      }
    }
    return _pen;
  }

  // ---------------- raycast ----------------
  _rayBox(col, ox, oy, oz, dx, dy, dz, maxT) {
    const px = ox - col.x, py = oy - col.y, pz = oz - col.z;
    const lx = col.cy * px - col.sy * pz;
    const ly = py;
    const lz = col.sy * px + col.cy * pz;
    const ldx = col.cy * dx - col.sy * dz;
    const ldy = dy;
    const ldz = col.sy * dx + col.cy * dz;
    let tmin = -Infinity, tmax = Infinity;
    let enx = 0, eny = 0, enz = 0;
    let xnx = 0, xny = 0, xnz = 0;
    // x slab
    if (Math.abs(ldx) < 1e-12) {
      if (lx < -col.hx || lx > col.hx) return -1;
    } else {
      let t1 = (-col.hx - lx) / ldx, t2 = (col.hx - lx) / ldx;
      let s = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
      if (t1 > tmin) { tmin = t1; enx = s; eny = 0; enz = 0; }
      if (t2 < tmax) { tmax = t2; xnx = -s; xny = 0; xnz = 0; }
      if (tmin > tmax) return -1;
    }
    // y slab
    if (Math.abs(ldy) < 1e-12) {
      if (ly < -col.hy || ly > col.hy) return -1;
    } else {
      let t1 = (-col.hy - ly) / ldy, t2 = (col.hy - ly) / ldy;
      let s = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
      if (t1 > tmin) { tmin = t1; enx = 0; eny = s; enz = 0; }
      if (t2 < tmax) { tmax = t2; xnx = 0; xny = -s; xnz = 0; }
      if (tmin > tmax) return -1;
    }
    // z slab
    if (Math.abs(ldz) < 1e-12) {
      if (lz < -col.hz || lz > col.hz) return -1;
    } else {
      let t1 = (-col.hz - lz) / ldz, t2 = (col.hz - lz) / ldz;
      let s = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
      if (t1 > tmin) { tmin = t1; enx = 0; eny = 0; enz = s; }
      if (t2 < tmax) { tmax = t2; xnx = 0; xny = 0; xnz = -s; }
      if (tmin > tmax) return -1;
    }
    if (tmax < 0) return -1;
    let t, nx, ny, nz;
    if (tmin >= 0) { t = tmin; nx = enx; ny = eny; nz = enz; }
    else { t = 0; nx = xnx; ny = xny; nz = xnz; }
    if (t > maxT) return -1;
    _n.x = nx * col.cy + nz * col.sy;
    _n.y = ny;
    _n.z = -nx * col.sy + nz * col.cy;
    return t;
  }

  _rayCyl(col, ox, oy, oz, dx, dy, dz, maxT) {
    const px = ox - col.x, pz = oz - col.z;
    const r = col.r, r2 = r * r;
    const ymin = col.y - col.hh, ymax = col.y + col.hh;
    let best = Infinity, bnx = 0, bny = 0, bnz = 0;
    const a = dx * dx + dz * dz;
    if (a > 1e-12) {
      const b = 2 * (px * dx + pz * dz);
      const c = px * px + pz * pz - r2;
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        const sq = Math.sqrt(disc);
        const inv = 0.5 / a;
        const t0 = (-b - sq) * inv;
        const t1 = (-b + sq) * inv;
        if (t0 >= 0 && t0 < best && t0 <= maxT) {
          const y = oy + dy * t0;
          if (y >= ymin && y <= ymax) {
            const hx = px + dx * t0, hz = pz + dz * t0;
            const len = Math.sqrt(hx * hx + hz * hz);
            if (len > 1e-9) { const il = 1 / len; bnx = hx * il; bnz = hz * il; } else { bnx = 1; bnz = 0; }
            bny = 0; best = t0;
          }
        }
        if (t1 >= 0 && t1 < best && t1 <= maxT) {
          const y = oy + dy * t1;
          if (y >= ymin && y <= ymax) {
            const hx = px + dx * t1, hz = pz + dz * t1;
            const len = Math.sqrt(hx * hx + hz * hz);
            if (len > 1e-9) { const il = 1 / len; bnx = hx * il; bnz = hz * il; } else { bnx = 1; bnz = 0; }
            bny = 0; best = t1;
          }
        }
      }
    }
    // caps (both, so rays starting inside are handled)
    if (dy > 1e-12) {
      let t = (ymin - oy) / dy;
      if (t >= 0 && t < best && t <= maxT) {
        const hx = px + dx * t, hz = pz + dz * t;
        if (hx * hx + hz * hz <= r2) { best = t; bnx = 0; bny = -1; bnz = 0; }
      }
      t = (ymax - oy) / dy;
      if (t >= 0 && t < best && t <= maxT) {
        const hx = px + dx * t, hz = pz + dz * t;
        if (hx * hx + hz * hz <= r2) { best = t; bnx = 0; bny = 1; bnz = 0; }
      }
    } else if (dy < -1e-12) {
      let t = (ymax - oy) / dy;
      if (t >= 0 && t < best && t <= maxT) {
        const hx = px + dx * t, hz = pz + dz * t;
        if (hx * hx + hz * hz <= r2) { best = t; bnx = 0; bny = 1; bnz = 0; }
      }
      t = (ymin - oy) / dy;
      if (t >= 0 && t < best && t <= maxT) {
        const hx = px + dx * t, hz = pz + dz * t;
        if (hx * hx + hz * hz <= r2) { best = t; bnx = 0; bny = -1; bnz = 0; }
      }
    }
    if (best === Infinity) {
      if (px * px + pz * pz <= r2 && oy >= ymin && oy <= ymax) {
        best = 0; bnx = 0; bny = dy < 0 ? 1 : -1; bnz = 0;
      } else {
        return -1;
      }
    }
    if (best > maxT) return -1;
    _n.x = bnx; _n.y = bny; _n.z = bnz;
    return best;
  }

  raycast(ox, oy, oz, dx, dy, dz, max, opts) {
    if (!(max > 0)) return null;
    const sight = opts && opts.sight;
    let bestT = max;
    let found = false;
    let bId = -1, bMat = null, bTag = null;
    let bNx = 0, bNy = 0, bNz = 0;

    // terrain: piecewise constant heights, first plane whose groundY matches
    if (dy !== 0) {
      for (let k = 0; k < 3; k++) {
        const h = TERRAIN_H[k];
        const t = (h - oy) / dy;
        if (t >= 0 && t < bestT) {
          const hx = ox + dx * t, hz = oz + dz * t;
          const gy = this.ground(hx, hz);
          if (Math.abs(gy - h) < 1e-3) {
            bestT = t; found = true;
            bId = -1; bMat = this._mat(hx, hz); bTag = null;
            bNx = 0; bNy = dy < 0 ? 1 : -1; bNz = 0;
          }
        }
      }
    }

    // 2D DDA through the broadphase grid
    this.stampGen++;
    const gen = this.stampGen;
    const gInv = this.gInv, gMinX = this.gMinX, gMinZ = this.gMinZ;
    const gNX = this.gNX, gNZ = this.gNZ;
    let ix = ((ox - gMinX) * gInv) | 0;
    let iz = ((oz - gMinZ) * gInv) | 0;
    if (ix < 0) ix = 0; else if (ix >= gNX) ix = gNX - 1;
    if (iz < 0) iz = 0; else if (iz >= gNZ) iz = gNZ - 1;
    const stepX = dx > 0 ? 1 : (dx < 0 ? -1 : 0);
    const stepZ = dz > 0 ? 1 : (dz < 0 ? -1 : 0);
    let tDeltaX = Infinity, tDeltaZ = Infinity;
    let tMaxX = Infinity, tMaxZ = Infinity;
    if (stepX !== 0) {
      tDeltaX = Math.abs(CELL / dx);
      const boundary = gMinX + (stepX > 0 ? (ix + 1) * CELL : ix * CELL);
      tMaxX = (boundary - ox) / dx;
      if (tMaxX < 0) tMaxX = 0;
    }
    if (stepZ !== 0) {
      tDeltaZ = Math.abs(CELL / dz);
      const boundary = gMinZ + (stepZ > 0 ? (iz + 1) * CELL : iz * CELL);
      tMaxZ = (boundary - oz) / dz;
      if (tMaxZ < 0) tMaxZ = 0;
    }
    const head = this.gHead, nodeNext = this.gNodeNext, nodeCol = this.gNodeCol;
    const cols = this.cols, stamp = this.stamp;
    const gNodeCount = this.gNodeCount;
    let t = 0;
    let guard = 0;
    for (;;) {
      let node = head[iz * gNX + ix];
      while (node !== -1 && node >= 0 && node < gNodeCount) {
        const slot = nodeCol[node];
        const col = cols[slot];
        if (col && col.alive && stamp[slot] !== gen) {
          stamp[slot] = gen;
          if (!sight || col.see) {
            const ht = col.kind === 0
              ? this._rayBox(col, ox, oy, oz, dx, dy, dz, bestT)
              : this._rayCyl(col, ox, oy, oz, dx, dy, dz, bestT);
            if (ht >= 0 && ht < bestT) {
              bestT = ht; found = true;
              bId = col.id; bMat = col.mat; bTag = col.tag;
              bNx = _n.x; bNy = _n.y; bNz = _n.z;
            }
          }
        }
        node = nodeNext[node];
      }
      if (bestT <= 0) break;
      if (tMaxX < tMaxZ) { t = tMaxX; tMaxX += tDeltaX; ix += stepX; }
      else { t = tMaxZ; tMaxZ += tDeltaZ; iz += stepZ; }
      if (!(t <= bestT) || !(t <= max)) break;   // NaN-safe: a bad step can never spin
      if (ix < 0 || ix >= gNX || iz < 0 || iz >= gNZ) break;
      if (++guard > 4096) break;
    }

    if (!found) return null;
    return {
      t: bestT,
      x: ox + dx * bestT, y: oy + dy * bestT, z: oz + dz * bestT,
      nx: bNx, ny: bNy, nz: bNz,
      id: bId, mat: bMat, tag: bTag
    };
  }

  clear(ax, ay, az, bx, by, bz) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1e-6) return true;
    const inv = 1 / len;
    return this.raycast(ax, ay, az, dx * inv, dy * inv, dz * inv, len, { sight: true }) === null;
  }

  // ---------------- support ----------------
  supportY(x, z, fromY, r) {
    if (r === undefined) r = 0.2;
    let best = -Infinity;
    const g = this.ground(x, z);
    if (g <= fromY + 1e-4) best = g;
    const n = this._queryAABB(x - r, z - r, x + r, z + r);
    const list = this._qList;
    for (let i = 0; i < n; i++) {
      const col = list[i];
      const top = col.kind === 0 ? col.maxY : col.y + col.hh;
      if (top > fromY + 1e-4 || top <= best) continue;
      if (this._horizDist2(col, x, z) < r * r) best = top;
    }
    return best === -Infinity ? g : best;
  }

  // ---------------- capsule ----------------
  _resolveHorizontal(pos, vel, radius, feetStep, head, res) {
    const n = this._queryAABB(pos.x - radius, pos.z - radius, pos.x + radius, pos.z + radius);
    const list = this._qList;
    for (let iter = 0; iter < 3; iter++) {
      let any = false;
      for (let i = 0; i < n; i++) {
        const col = list[i];
        const cminY = col.kind === 0 ? col.minY : col.y - col.hh;
        const cmaxY = col.kind === 0 ? col.maxY : col.y + col.hh;
        if (cmaxY <= feetStep + 1e-6 || cminY >= head - 1e-6) continue;
        const p = this._penetration(col, pos.x, pos.z, radius);
        if (p.d > 0) {
          pos.x += p.nx * p.d;
          pos.z += p.nz * p.d;
          const vn = vel.x * p.nx + vel.z * p.nz;
          if (vn < 0) { vel.x -= p.nx * vn; vel.z -= p.nz * vn; }
          res.wall = true;
          res.nx = p.nx; res.nz = p.nz;
          res.mat = col.mat;
          any = true;
        }
      }
      if (!any) break;
    }
  }

  moveCapsule(pos, vel, radius, height, dt, step) {
    if (step === undefined) step = 0.4;
    const res = this._result;
    res.grounded = false; res.wall = false; res.nx = 0; res.nz = 0; res.mat = 'concrete';

    const feetY = pos.y;
    const sup0 = this.supportY(pos.x, pos.z, feetY + 0.06, radius * 0.7);
    let grounded = (feetY - sup0) <= 0.06 && vel.y <= 0.001;

    // horizontal move in substeps of at most radius*0.5 (and <= 0.1 m, so a
    // 0.1 m wall cannot be tunnelled at 14 m/s)
    const dx = vel.x * dt, dz = vel.z * dt;
    const dist = Math.sqrt(dx * dx + dz * dz);
    if (dist > 1e-9) {
      const maxStep = Math.min(radius * 0.5, 0.1);
      let n = Math.ceil(dist / maxStep);
      if (n > 24) n = 24;
      const sx = dx / n, sz = dz / n;
      const feetStep = feetY + ((grounded && vel.y <= 0.0) ? step : 0);
      const head = feetY + height;
      for (let s = 0; s < n; s++) {
        pos.x += sx; pos.z += sz;
        this._resolveHorizontal(pos, vel, radius, feetStep, head, res);
      }
    }

    // vertical (step-up is resolved here: when grounded and not jumping, the
    // support query reaches up to `step` above the feet so low lips are climbed)
    pos.y += vel.y * dt;
    const sup3 = this.supportY(pos.x, pos.z, pos.y + ((grounded && vel.y <= 0.0) ? step : 1e-4), radius * 0.7);
    if (pos.y <= sup3 + 1e-4) {
      pos.y = sup3;
      if (vel.y < 0) vel.y = 0;
      grounded = true;
    } else if (grounded && vel.y <= 0 && pos.y - sup3 <= step) {
      pos.y = sup3;
      vel.y = 0;
      grounded = true;
    } else {
      grounded = false;
    }

    // ceiling
    if (vel.y > 0) {
      const headOld = feetY + height;
      const headNew = pos.y + height;
      let ceil = Infinity;
      const n = this._queryAABB(pos.x - radius, pos.z - radius, pos.x + radius, pos.z + radius);
      const list = this._qList;
      const rr = radius * radius * 0.49;
      for (let i = 0; i < n; i++) {
        const col = list[i];
        const bot = col.kind === 0 ? col.minY : col.y - col.hh;
        if (bot > headOld - 1e-4 && bot < ceil && bot <= headNew + 1e-4) {
          if (this._horizDist2(col, pos.x, pos.z) < rr) ceil = bot;
        }
      }
      if (ceil < Infinity) { pos.y = ceil - height; vel.y = 0; }
    }

    // keep inside level bounds
    const b = this.bounds;
    if (pos.x < b.minX + radius) { pos.x = b.minX + radius; if (vel.x < 0) vel.x = 0; }
    if (pos.x > b.maxX - radius) { pos.x = b.maxX - radius; if (vel.x > 0) vel.x = 0; }
    if (pos.z < b.minZ + radius) { pos.z = b.minZ + radius; if (vel.z < 0) vel.z = 0; }
    if (pos.z > b.maxZ - radius) { pos.z = b.maxZ - radius; if (vel.z > 0) vel.z = 0; }

    res.grounded = grounded;
    return res;
  }

  overlapCapsule(x, y, z, r, h) {
    const y0 = y, y1 = y + h;
    const n = this._queryAABB(x - r, z - r, x + r, z + r);
    const list = this._qList;
    for (let i = 0; i < n; i++) {
      const col = list[i];
      const cminY = col.kind === 0 ? col.minY : col.y - col.hh;
      const cmaxY = col.kind === 0 ? col.maxY : col.y + col.hh;
      let vg = 0;
      if (y1 < cminY) vg = cminY - y1;
      else if (y0 > cmaxY) vg = y0 - cmaxY;
      const hd2 = this._horizDist2(col, x, z);
      if (hd2 + vg * vg < r * r) return true;
    }
    return false;
  }

  pushSphere(p, r) {
    let touched = false;
    this.n.x = 0; this.n.y = 0; this.n.z = 0;
    const g = this.ground(p.x, p.z);
    if (p.y < g + r) {
      p.y = g + r;
      this.n.x = 0; this.n.y = 1; this.n.z = 0;
      touched = true;
    }
    const n = this._queryAABB(p.x - r, p.z - r, p.x + r, p.z + r);
    const list = this._qList;
    for (let i = 0; i < n; i++) {
      const col = list[i];
      const cminY = col.kind === 0 ? col.minY : col.y - col.hh;
      const cmaxY = col.kind === 0 ? col.maxY : col.y + col.hh;
      if (p.y + r < cminY || p.y - r > cmaxY) continue;
      let cx, cy, cz;
      if (col.kind === 0) {
        const dx = p.x - col.x, dy = p.y - col.y, dz = p.z - col.z;
        const lx = col.cy * dx - col.sy * dz;
        const ly = dy;
        const lz = col.sy * dx + col.cy * dz;
        const qx = clamp(lx, -col.hx, col.hx);
        const qy = clamp(ly, -col.hy, col.hy);
        const qz = clamp(lz, -col.hz, col.hz);
        cx = col.x + qx * col.cy + qz * col.sy;
        cy = col.y + qy;
        cz = col.z - qx * col.sy + qz * col.cy;
      } else {
        const dx = p.x - col.x, dz = p.z - col.z;
        const d2 = dx * dx + dz * dz;
        const d = Math.sqrt(d2);
        if (d > 1e-9) {
          const s = col.r / d;
          cx = col.x + dx * s;
          cz = col.z + dz * s;
        } else { cx = col.x; cz = col.z; }
        cy = clamp(p.y, cminY, cmaxY);
      }
      let vx = p.x - cx, vy = p.y - cy, vz = p.z - cz;
      const d2 = vx * vx + vy * vy + vz * vz;
      if (d2 < r * r) {
        const d = Math.sqrt(d2);
        if (d > 1e-9) {
          const inv = 1 / d;
          vx *= inv; vy *= inv; vz *= inv;
          const push = r - d;
          p.x += vx * push; p.y += vy * push; p.z += vz * push;
          this.n.x = vx; this.n.y = vy; this.n.z = vz;
        } else {
          p.y = cmaxY + r;
          this.n.x = 0; this.n.y = 1; this.n.z = 0;
        }
        touched = true;
      }
    }
    return touched;
  }

  ledge(x, y, z, yaw, reach, maxUp) {
    if (reach === undefined) reach = 0.9;
    if (maxUp === undefined) maxUp = 2.3;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const ox = Math.cos(yaw), oz = -Math.sin(yaw);
    for (let k = -1; k <= 1; k++) {
      const sx = x + ox * (k * 0.3);
      const sz = z + oz * (k * 0.3);
      const hit = this.raycast(sx, y + 0.6, sz, fx, 0, fz, reach, { sight: false });
      if (!hit || hit.id < 0) continue;
      const col = this.byId.get(hit.id);
      if (!col) continue;
      const top = col.kind === 0 ? col.maxY : col.y + col.hh;
      const up = top - y;
      if (up < 0.1 || up > maxUp) continue;
      if (!col.climb && up < 0.5) continue;
      const standX = hit.x - hit.nx * 0.4;
      const standZ = hit.z - hit.nz * 0.4;
      const sy = this.supportY(standX, standZ, top + 0.02, 0.2);
      if (Math.abs(sy - top) > 0.06) continue;
      const upHit = this.raycast(standX, top + 0.05, standZ, 0, 1, 0, 1.7, { sight: false });
      if (upHit) continue;
      return { x: standX, y: top, z: standZ, h: top, nx: hit.nx, nz: hit.nz, id: col.id, yaw: col.yaw };
    }
    return null;
  }
}
