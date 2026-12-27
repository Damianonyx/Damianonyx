// mesher.js (PURE): sparse naive surface nets. f < 0 inside the solid, triangles wind outwards.
// Space is cut into blocks; a block is skipped when |f(centre)| proves it empty.
export function meshSDF(f, min, max, cell, opts = {}) {
  const B = opts.blockSize || 8, B1 = B + 1, lip = opts.lipschitz ?? 1.3, nf = opts.normalF || f;
  const n = [0, 1, 2].map((a) => Math.max(1, Math.ceil((max[a] - min[a]) / cell / B)));
  const slotOf = new Int32Array(n[0] * n[1] * n[2]).fill(-1), blocks = [], limit = lip * 0.8660254 * B * cell;
  const X = (i) => min[0] + i * cell, Y = (j) => min[1] + j * cell, Z = (k) => min[2] + k * cell;
  for (let k = 0, id = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++, id++) {
    if (Math.abs(f(X((i + 0.5) * B), Y((j + 0.5) * B), Z((k + 0.5) * B))) > limit) continue;
    const v = new Float32Array(B1 * B1 * B1); let neg = 0;
    for (let c = 0, q = 0; c < B1; c++) for (let b = 0; b < B1; b++) for (let a = 0; a < B1; a++, q++) if ((v[q] = f(X(i * B + a), Y(j * B + b), Z(k * B + c))) < 0) neg++;
    if (neg === 0 || neg === v.length) continue;
    slotOf[id] = blocks.length; blocks.push({ i, j, k, v, cells: new Int32Array(B * B * B).fill(-1) });
  }
  let pos = new Float32Array(3 * 4096), nv = 0, idx = new Uint32Array(6 * 4096), ni = 0;
  const DX = 1, DY = B1, DZ = B1 * B1, C = [0, DX, DY, DX + DY, DZ, DX + DZ, DY + DZ, DX + DY + DZ];
  const E = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7]; // the 12 cube edges
  for (const bl of blocks) {
    const { v } = bl;
    for (let c = 0; c < B; c++) for (let b = 0; b < B; b++) for (let a = 0; a < B; a++) {
      const o = a + B1 * (b + B1 * c); let m = 0;
      for (let q = 0; q < 8; q++) if (v[o + C[q]] < 0) m |= 1 << q;
      if (m === 0 || m === 255) continue;
      let sx = 0, sy = 0, sz = 0, cnt = 0;
      for (let e = 0; e < 24; e += 2) {
        const p = E[e], q = E[e + 1]; if (((m >> p) & 1) === ((m >> q) & 1)) continue;
        const va = v[o + C[p]], t = va / (va - v[o + C[q]]);
        sx += (p & 1) + ((q & 1) - (p & 1)) * t; sy += ((p >> 1) & 1) + (((q >> 1) & 1) - ((p >> 1) & 1)) * t; sz += (p >> 2) + ((q >> 2) - (p >> 2)) * t; cnt++;
      }
      if (nv * 3 + 3 > pos.length) { const g = new Float32Array(pos.length * 2); g.set(pos); pos = g; }
      pos[nv * 3] = X(bl.i * B + a + sx / cnt); pos[nv * 3 + 1] = Y(bl.j * B + b + sy / cnt); pos[nv * 3 + 2] = Z(bl.k * B + c + sz / cnt);
      bl.cells[a + B * (b + B * c)] = nv++;
    }
  }
  const cellAt = (bl, a, b, c) => { // vertex of a cell, also in the block before this one
    let { i, j, k } = bl; if (a < 0) { a += B; i--; } if (b < 0) { b += B; j--; } if (c < 0) { c += B; k--; }
    if (i < 0 || j < 0 || k < 0) return -1;
    const s = slotOf[i + n[0] * (j + n[1] * k)]; return s < 0 ? -1 : blocks[s].cells[a + B * (b + B * c)];
  };
  for (const bl of blocks) {
    const { v } = bl;
    for (let c = 0; c < B; c++) for (let b = 0; b < B; b++) for (let a = 0; a < B; a++) {
      const o = a + B1 * (b + B1 * c), s0 = v[o] < 0;
      for (let ax = 0; ax < 3; ax++) { // the three lattice edges that start at this corner
        if (s0 === v[o + (ax === 0 ? DX : ax === 1 ? DY : DZ)] < 0) continue;
        const p0 = cellAt(bl, a, b, c);
        const p1 = ax === 0 ? cellAt(bl, a, b - 1, c) : ax === 1 ? cellAt(bl, a, b, c - 1) : cellAt(bl, a - 1, b, c);
        const p2 = ax === 0 ? cellAt(bl, a, b - 1, c - 1) : ax === 1 ? cellAt(bl, a - 1, b, c - 1) : cellAt(bl, a - 1, b - 1, c);
        const p3 = ax === 0 ? cellAt(bl, a, b, c - 1) : ax === 1 ? cellAt(bl, a - 1, b, c) : cellAt(bl, a, b - 1, c);
        if (p0 < 0 || p1 < 0 || p2 < 0 || p3 < 0) continue;
        if (ni + 6 > idx.length) { const g = new Uint32Array(idx.length * 2); g.set(idx); idx = g; }
        if (s0) { idx[ni++] = p0; idx[ni++] = p1; idx[ni++] = p2; idx[ni++] = p0; idx[ni++] = p2; idx[ni++] = p3; }
        else { idx[ni++] = p0; idx[ni++] = p2; idx[ni++] = p1; idx[ni++] = p0; idx[ni++] = p3; idx[ni++] = p2; }
      }
    }
  }
  pos = pos.slice(0, nv * 3); const normal = new Float32Array(nv * 3), h = cell * 0.6;
  for (let i = 0; i < nv * 3; i += 3) {
    let x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (opts.project) for (let it = 0; it < 2; it++) {
      const d = f(x, y, z), gx = (f(x + h, y, z) - f(x - h, y, z)) / (2 * h), gy = (f(x, y + h, z) - f(x, y - h, z)) / (2 * h), gz = (f(x, y, z + h) - f(x, y, z - h)) / (2 * h);
      const s = Math.max(-0.5 * cell, Math.min(0.5 * cell, d / (gx * gx + gy * gy + gz * gz + 1e-9))) ; x -= gx * s; y -= gy * s; z -= gz * s;
    }
    pos[i] = x; pos[i + 1] = y; pos[i + 2] = z;
    const gx = nf(x + h, y, z) - nf(x - h, y, z), gy = nf(x, y + h, z) - nf(x, y - h, z), gz = nf(x, y, z + h) - nf(x, y, z - h), l = Math.hypot(gx, gy, gz) || 1;
    normal[i] = gx / l; normal[i + 1] = gy / l; normal[i + 2] = gz / l;
  }
  return { position: pos, normal, index: idx.slice(0, ni) };
}
