// NavGrid — 0.5 m flow-field / A* navigation over PhysWorld colliders.
// blocked: Uint8, cost: Uint8 (extra cost near obstacles / narrow gaps),
// dist: Float32 distance field from flowTo (Dijkstra, bucket queue).

const CS = 0.5;
const INV_CS = 2;
const SQRT2 = Math.SQRT2;
// 8-connected neighbour offsets (di, dj)
const DIRS = new Int8Array([0, -1, 0, 1, -1, 0, 1, 0, -1, -1, 1, -1, -1, 1, 1, 1]);

function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }

// Finite-number guard: NaN bounds would make nx/nz NaN, every typed array
// zero-length, and flowTo() would then expand NaN cells forever.
function num(v, d) {
  return (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity) ? v : d;
}

// LEVEL.bounds is spelled {x0,x1,z0,z1}; accept {minX,maxX,minZ,maxZ} as well.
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

export class NavGrid {
  constructor(G) {
    this.G = G;
    this.world = G.physics || null;
    const b = readBounds(G.level && G.level.bounds);
    this.minX = b.minX; this.maxX = b.maxX; this.minZ = b.minZ; this.maxZ = b.maxZ;
    this.nx = Math.max(1, Math.ceil((this.maxX - this.minX) / CS) | 0);
    this.nz = Math.max(1, Math.ceil((this.maxZ - this.minZ) / CS) | 0);
    this.n = this.nx * this.nz;
    this.blocked = new Uint8Array(this.n);
    this.cost = new Uint8Array(this.n);
    this.field = new Float32Array(this.n);
    this.field.fill(Infinity);
    // A* buffers (generation-tagged so we never clear the whole array)
    this.gScore = new Float32Array(this.n);
    this.gGen = new Int32Array(this.n);
    this.doneGen = new Int32Array(this.n);
    this.came = new Int32Array(this.n);
    this.gen = 0;
    this.heapCell = new Int32Array(4096);
    this.heapKey = new Float32Array(4096);
    this.heapSize = 0;
    // bucket queue for flowTo
    this.NBUCK = 1024;
    this.SCALE = 4;
    this.bHead = new Int32Array(this.NBUCK);
    this.bNodeNext = new Int32Array(1 << 20);
    this.bNodeCell = new Int32Array(1 << 20);
    this._pathCells = new Int32Array(this.n);
    this._pathCount = 0;
    this.flowTarget = null;
  }

  _cellI(x) {
    let i = ((x - this.minX) * INV_CS) | 0;
    if (i < 0) i = 0; else if (i >= this.nx) i = this.nx - 1;
    return i;
  }
  _cellJ(z) {
    let j = ((z - this.minZ) * INV_CS) | 0;
    if (j < 0) j = 0; else if (j >= this.nz) j = this.nz - 1;
    return j;
  }
  _cellAt(x, z) {
    return this._cellJ(z) * this.nx + this._cellI(x);
  }

  build() {
    this.blocked.fill(0);
    const w = this.world;
    if (w) {
      for (let s = 0; s < w.cols.length; s++) {
        const col = w.cols[s];
        if (col && col.alive && col.nav) this._markCollider(col, 0, this.nx - 1, 0, this.nz - 1);
      }
    }
    this._computeCost(0, this.nx - 1, 0, this.nz - 1);
  }

  _markCollider(col, x0, x1, z0, z1) {
    // climbable colliders are traversable (ledges, rubble, ladders): they do
    // not wall off the navigation field
    if (col.climb) return;
    const cminY = col.kind === 0 ? col.minY : col.y - col.hh;
    const cmaxY = col.kind === 0 ? col.maxY : col.y + col.hh;
    // low lips and overhead geometry do not block
    if (cmaxY <= 0.45 || cminY >= 1.6) return;
    const infl = 0.35;
    let i0 = this._cellI(col.minX - infl), i1 = this._cellI(col.maxX + infl);
    let j0 = this._cellJ(col.minZ - infl), j1 = this._cellJ(col.maxZ + infl);
    if (i0 < x0) i0 = x0; if (i1 > x1) i1 = x1;
    if (j0 < z0) j0 = z0; if (j1 > z1) j1 = z1;
    const blocked = this.blocked, nx = this.nx;
    if (col.kind === 0) {
      const hx = col.hx + infl, hz = col.hz + infl;
      for (let j = j0; j <= j1; j++) {
        const cz = this.minZ + (j + 0.5) * CS;
        const dz0 = cz - col.z;
        for (let i = i0; i <= i1; i++) {
          const cx = this.minX + (i + 0.5) * CS;
          const dx = cx - col.x;
          const lx = col.cy * dx - col.sy * dz0;
          const lz = col.sy * dx + col.cy * dz0;
          if (lx >= -hx && lx <= hx && lz >= -hz && lz <= hz) blocked[j * nx + i] = 1;
        }
      }
    } else {
      const rr = col.r + infl, rr2 = rr * rr;
      for (let j = j0; j <= j1; j++) {
        const cz = this.minZ + (j + 0.5) * CS;
        const dz = cz - col.z;
        for (let i = i0; i <= i1; i++) {
          const cx = this.minX + (i + 0.5) * CS;
          const dx = cx - col.x;
          if (dx * dx + dz * dz <= rr2) blocked[j * nx + i] = 1;
        }
      }
    }
  }

  _computeCost(x0, x1, z0, z1) {
    const blocked = this.blocked, cost = this.cost, nx = this.nx, nz = this.nz;
    if (x0 < 0) x0 = 0; if (x1 >= nx) x1 = nx - 1;
    if (z0 < 0) z0 = 0; if (z1 >= nz) z1 = nz - 1;
    for (let j = z0; j <= z1; j++) {
      const row = j * nx;
      for (let i = x0; i <= x1; i++) {
        const idx = row + i;
        if (blocked[idx]) { cost[idx] = 0; continue; }
        let c = 0;
        const l = i > 0 && blocked[idx - 1];
        const r = i < nx - 1 && blocked[idx + 1];
        const u = j > 0 && blocked[idx - nx];
        const d = j < nz - 1 && blocked[idx + nx];
        if (l) c++; if (r) c++; if (u) c++; if (d) c++;
        if ((l && r) || (u && d)) c += 2; // narrow gap penalty
        cost[idx] = c;
      }
    }
  }

  flowTo(x, z) {
    let ci = this._cellAt(x, z);
    if (!(ci >= 0 && ci < this.n)) { this.field.fill(Infinity); return; }
    if (this.blocked[ci]) {
      const nn = this.nearest(x, z);
      ci = this._cellAt(nn.x, nn.z);
      if (!(ci >= 0 && ci < this.n) || this.blocked[ci]) { this.field.fill(Infinity); return; }
    }
    this.flowTarget = { x, z };
    const dist = this.field;
    dist.fill(Infinity);
    const bHead = this.bHead;
    bHead.fill(-1);
    let bNodeNext = this.bNodeNext, bNodeCell = this.bNodeCell;
    let bNodeCount = 0;
    const blocked = this.blocked, cost = this.cost, nx = this.nx, nz = this.nz;
    const nCells = this.n;
    const SCALE = this.SCALE, NBUCK = this.NBUCK;
    const maxDist = 70;
    dist[ci] = 0;
    bNodeCell[0] = ci; bNodeNext[0] = -1; bHead[0] = 0; bNodeCount = 1;
    let entries = 1, cur = 0;
    // Hard stop: guarantees termination even if a future change breaks the
    // bucket invariant (a hang here freezes every zombie in the game).
    const maxIter = nCells * 32 + 65536;
    let iter = 0;
    while (entries > 0 && ++iter <= maxIter) {
      while (cur < NBUCK && bHead[cur] === -1) cur++;
      if (cur >= NBUCK) break;
      const node = bHead[cur];
      bHead[cur] = bNodeNext[node];
      entries--;
      const cell = bNodeCell[node];
      const d = dist[cell];
      if ((d * SCALE | 0) !== cur) continue; // stale entry
      const i = cell % nx, j = (cell / nx) | 0;
      const base = j * nx + i;
      for (let k = 0; k < 8; k++) {
        const di = DIRS[k * 2], dj = DIRS[k * 2 + 1];
        const ni = i + di, nj = j + dj;
        if (ni < 0 || ni >= nx || nj < 0 || nj >= nz) continue;
        const nidx = nj * nx + ni;
        if (!(nidx >= 0 && nidx < nCells) || blocked[nidx]) continue;
        // no corner cutting
        if (di !== 0 && dj !== 0 && (blocked[base + di] || blocked[base + dj * nx])) continue;
        const step = (di !== 0 && dj !== 0) ? 0.70710678 : 1;
        const nd = d + CS * step * (1 + cost[nidx]);
        if (nd > maxDist || nd >= dist[nidx] - 1e-6) continue;
        dist[nidx] = nd;
        let b = (nd * SCALE) | 0;
        if (b >= NBUCK) b = NBUCK - 1;
        if (bNodeCount >= bNodeNext.length) {
          const len = bNodeNext.length * 2;
          const a = new Int32Array(len); a.set(bNodeNext); this.bNodeNext = a; bNodeNext = a;
          const c = new Int32Array(len); c.set(bNodeCell); this.bNodeCell = c; bNodeCell = c;
        }
        bNodeCell[bNodeCount] = nidx;
        bNodeNext[bNodeCount] = bHead[b];
        bHead[b] = bNodeCount;
        bNodeCount++;
        entries++;
      }
    }
  }

  dir(x, z, out) {
    const ci = this._cellAt(x, z);
    if (this.blocked[ci]) return false;
    const dist = this.field;
    if (!(dist[ci] < Infinity)) return false;
    const nx = this.nx, nz = this.nz, blocked = this.blocked;
    let cur = ci, best = ci, firstNext = -1;
    for (let step = 0; step < 4; step++) {
      const i = cur % nx, j = (cur / nx) | 0;
      const base = j * nx + i;
      let next = -1, nd = dist[cur];
      for (let k = 0; k < 8; k++) {
        const di = DIRS[k * 2], dj = DIRS[k * 2 + 1];
        const ni = i + di, nj = j + dj;
        if (ni < 0 || ni >= nx || nj < 0 || nj >= nz) continue;
        const nidx = nj * nx + ni;
        if (blocked[nidx]) continue;
        if (di !== 0 && dj !== 0 && (blocked[base + di] || blocked[base + dj * nx])) continue;
        if (dist[nidx] < nd - 1e-6) { nd = dist[nidx]; next = nidx; }
      }
      if (next < 0) break;
      if (firstNext < 0) firstNext = next;
      cur = next;
      if (this._gridLos(ci, cur)) best = cur;
    }
    if (best === ci) {
      if (firstNext < 0) return false;
      best = firstNext;
    }
    const i = best % nx, j = (best / nx) | 0;
    out.x = this.minX + (i + 0.5) * CS;
    out.z = this.minZ + (j + 0.5) * CS;
    return true;
  }

  _gridLos(a, b) {
    const nx = this.nx, blocked = this.blocked;
    let x0 = a % nx, y0 = (a / nx) | 0;
    let x1 = b % nx, y1 = (b / nx) | 0;
    const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    for (;;) {
      if (x0 === x1 && y0 === y1) return true;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x0 += sx; }
      if (e2 < dx) { err += dx; y0 += sy; }
      if (x0 === x1 && y0 === y1) return true;
      if (blocked[y0 * nx + x0]) return false;
    }
  }

  dist(x, z) {
    return this.field[this._cellAt(x, z)];
  }

  walkable(x, z) {
    return this.blocked[this._cellAt(x, z)] === 0;
  }

  nearest(x, z) {
    const ci = this._cellAt(x, z);
    if (!this.blocked[ci]) return { x, z };
    const nx = this.nx, nz = this.nz, blocked = this.blocked;
    const i0 = ci % nx, j0 = (ci / nx) | 0;
    for (let r = 1; r < 40; r++) {
      for (let dj = -r; dj <= r; dj++) {
        const nj = j0 + dj;
        if (nj < 0 || nj >= nz) continue;
        for (let di = -r; di <= r; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
          const ni = i0 + di;
          if (ni < 0 || ni >= nx) continue;
          if (!blocked[nj * nx + ni]) {
            return { x: this.minX + (ni + 0.5) * CS, z: this.minZ + (nj + 0.5) * CS };
          }
        }
      }
    }
    return { x, z };
  }

  path(ax, az, bx, bz) {
    const start = this.nearest(ax, az);
    const end = this.nearest(bx, bz);
    const s = this._cellAt(start.x, start.z);
    const e = this._cellAt(end.x, end.z);
    if (s === e) return [{ x: ax, z: az }, { x: bx, z: bz }];
    const count = this._astar(s, e);
    if (count <= 0) return null;
    const cells = this._pathCells;
    const out = [{ x: ax, z: az }];
    let cur = 0;
    while (cur < count - 1) {
      let far = cur + 1;
      for (let k = count - 1; k > cur; k--) {
        if (this._gridLos(cells[cur], cells[k])) { far = k; break; }
      }
      const c = cells[far];
      const ci = c % this.nx, cj = (c / this.nx) | 0;
      out.push({ x: this.minX + (ci + 0.5) * CS, z: this.minZ + (cj + 0.5) * CS });
      cur = far;
    }
    out.push({ x: bx, z: bz });
    return out;
  }

  _astar(s, e) {
    const nx = this.nx, nz = this.nz, blocked = this.blocked, cost = this.cost;
    const gScore = this.gScore, gGen = this.gGen, doneGen = this.doneGen, came = this.came;
    this.gen++;
    const gen = this.gen;
    this.heapSize = 0;
    gScore[s] = 0; gGen[s] = gen; came[s] = -1;
    const ei = e % nx, ej = (e / nx) | 0;
    const si = s % nx, sj = (s / nx) | 0;
    const sdx = Math.abs(si - ei), sdy = Math.abs(sj - ej);
    const h0 = CS * (Math.max(sdx, sdy) + (SQRT2 - 1) * Math.min(sdx, sdy));
    this._heapPush(s, h0);
    let found = false;
    while (this.heapSize > 0) {
      const cell = this._heapPop();
      if (doneGen[cell] === gen) continue;
      doneGen[cell] = gen;
      if (cell === e) { found = true; break; }
      const g = gScore[cell];
      const i = cell % nx, j = (cell / nx) | 0;
      const base = j * nx + i;
      for (let k = 0; k < 8; k++) {
        const di = DIRS[k * 2], dj = DIRS[k * 2 + 1];
        const ni = i + di, nj = j + dj;
        if (ni < 0 || ni >= nx || nj < 0 || nj >= nz) continue;
        const nidx = nj * nx + ni;
        if (blocked[nidx]) continue;
        if (di !== 0 && dj !== 0 && (blocked[base + di] || blocked[base + dj * nx])) continue;
        if (doneGen[nidx] === gen) continue;
        const step = (di !== 0 && dj !== 0) ? 0.70710678 : 1;
        const ng = g + CS * step * (1 + cost[nidx]);
        if (gGen[nidx] !== gen || ng < gScore[nidx] - 1e-6) {
          gGen[nidx] = gen;
          gScore[nidx] = ng;
          came[nidx] = cell;
          const ni2 = nidx % nx, nj2 = (nidx / nx) | 0;
          const ddx = Math.abs(ni2 - ei), ddy = Math.abs(nj2 - ej);
          const h = CS * (Math.max(ddx, ddy) + (SQRT2 - 1) * Math.min(ddx, ddy));
          this._heapPush(nidx, ng + h);
        }
      }
    }
    if (!found) return 0;
    let count = 0;
    let c = e;
    const path = this._pathCells;
    while (c !== -1) {
      path[count++] = c;
      if (c === s) break;
      c = came[c];
    }
    for (let a = 0, b = count - 1; a < b; a++, b--) {
      const t = path[a]; path[a] = path[b]; path[b] = t;
    }
    this._pathCount = count;
    return count;
  }

  _heapPush(cell, key) {
    let hc = this.heapCell, hk = this.heapKey;
    let i = this.heapSize;
    if (i >= hc.length) {
      const len = hc.length * 2;
      const a = new Int32Array(len); a.set(hc); this.heapCell = a;
      const b = new Float32Array(len); b.set(hk); this.heapKey = b;
      hc = a; hk = b;
    }
    this.heapSize = i + 1;
    hc[i] = cell; hk[i] = key;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hk[p] <= hk[i]) break;
      const tc = hc[p]; hc[p] = hc[i]; hc[i] = tc;
      const tk = hk[p]; hk[p] = hk[i]; hk[i] = tk;
      i = p;
    }
  }

  _heapPop() {
    const hc = this.heapCell, hk = this.heapKey;
    const top = hc[0];
    this.heapSize--;
    const last = this.heapSize;
    if (last > 0) {
      hc[0] = hc[last]; hk[0] = hk[last];
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < last && hk[l] < hk[m]) m = l;
        if (r < last && hk[r] < hk[m]) m = r;
        if (m === i) break;
        const tc = hc[m]; hc[m] = hc[i]; hc[i] = tc;
        const tk = hk[m]; hk[m] = hk[i]; hk[i] = tk;
        i = m;
      }
    }
    return top;
  }

  refresh(x, z, r) {
    const i0 = this._cellI(x - r), i1 = this._cellI(x + r);
    const j0 = this._cellJ(z - r), j1 = this._cellJ(z + r);
    for (let j = j0; j <= j1; j++) {
      const row = j * this.nx;
      for (let i = i0; i <= i1; i++) {
        const idx = row + i;
        this.blocked[idx] = 0;
        this.cost[idx] = 0;
      }
    }
    const w = this.world;
    if (w) {
      w.query(x, z, r + 0.5, (col) => {
        if (col.nav) this._markCollider(col, i0, i1, j0, j1);
      });
    }
    this._computeCost(i0 - 1, i1 + 1, j0 - 1, j1 + 1);
  }
}
