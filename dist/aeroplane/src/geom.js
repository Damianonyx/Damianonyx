import * as THREE from 'three';

export function loft(rings, opts = {}) {
  const closed = opts.closed !== false;
  const capStart = !!opts.capStart;
  const capEnd = !!opts.capEnd;
  const smooth = opts.smooth !== false;
  const crease = opts.crease === undefined ? 0.7 : opts.crease;
  const flipOpt = !!opts.flip;

  const R = rings.length;
  if (R < 2) throw new Error('loft needs at least two rings');
  const N = rings[0].length;
  if (N < 3) throw new Error('loft needs at least three points per ring');

  const pos = new Float32Array(R * N * 3);
  for (let i = 0; i < R; i++) {
    for (let j = 0; j < N; j++) {
      const p = rings[i][j];
      const k = (i * N + j) * 3;
      pos[k] = p[0];
      pos[k + 1] = p[1];
      pos[k + 2] = p[2];
    }
  }

  function quadNormal(a, b, c, d) {
    const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
    const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
    const cx = pos[c * 3], cy = pos[c * 3 + 1], cz = pos[c * 3 + 2];
    const dx = pos[d * 3], dy = pos[d * 3 + 1], dz = pos[d * 3 + 2];
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const n1x = aby * acz - abz * acy;
    const n1y = abz * acx - abx * acz;
    const n1z = abx * acy - aby * acx;
    const adx = dx - ax, ady = dy - ay, adz = dz - az;
    const n2x = acx * adz - acz * ady;
    const n2y = acz * adx - acx * adz;
    const n2z = acx * ady - acy * adx;
    let nx = n1x + n2x, ny = n1y + n2y, nz = n1z + n2z;
    let len = Math.hypot(nx, ny, nz);
    if (len < 1e-12) return [0, 0, 0];
    return [nx / len, ny / len, nz / len];
  }

  function avgNormal(quads) {
    if (!quads.length) return null;
    let nx = 0, ny = 0, nz = 0;
    for (const q of quads) {
      nx += q.n[0];
      ny += q.n[1];
      nz += q.n[2];
    }
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-12) return null;
    return [nx / len, ny / len, nz / len];
  }

  const jMax = closed ? N : N - 1;
  const quads = [];
  const quadAt = [];
  for (let i = 0; i < R - 1; i++) {
    quadAt.push(new Array(jMax).fill(-1));
    for (let j = 0; j < jMax; j++) {
      const j2 = (j + 1) % N;
      const a = i * N + j;
      const b = i * N + j2;
      const c = (i + 1) * N + j2;
      const d = (i + 1) * N + j;
      const n = quadNormal(a, b, c, d);
      const qi = quads.length;
      quads.push({ a, b, c, d, i, j, n });
      quadAt[i][j] = qi;
    }
  }

  const finalPos = [];
  const finalNorm = [];
  const indices = [];

  function addCap(ringIndex, neighbourIndex) {
    const ring = rings[ringIndex];
    const neighbour = rings[neighbourIndex];
    let cx = 0, cy = 0, cz = 0;
    for (let j = 0; j < N; j++) {
      cx += ring[j][0];
      cy += ring[j][1];
      cz += ring[j][2];
    }
    cx /= N; cy /= N; cz /= N;
    let nx = 0, ny = 0, nz = 0;
    for (let j = 0; j < N; j++) {
      nx += neighbour[j][0];
      ny += neighbour[j][1];
      nz += neighbour[j][2];
    }
    nx /= N; ny /= N; nz /= N;
    let dx = cx - nx, dy = cy - ny, dz = cz - nz;
    let len = Math.hypot(dx, dy, dz);
    if (len < 1e-12) { dx = 0; dy = 1; dz = 0; len = 1; }
    dx /= len; dy /= len; dz /= len;

    const centerIdx = finalPos.length / 3;
    finalPos.push(cx, cy, cz);
    finalNorm.push(dx, dy, dz);
    const ringIdx = [];
    for (let j = 0; j < N; j++) {
      ringIdx.push(finalPos.length / 3);
      finalPos.push(ring[j][0], ring[j][1], ring[j][2]);
      finalNorm.push(dx, dy, dz);
    }
    const v0x = ring[0][0] - cx, v0y = ring[0][1] - cy, v0z = ring[0][2] - cz;
    const v1x = ring[1][0] - cx, v1y = ring[1][1] - cy, v1z = ring[1][2] - cz;
    const fx = v0y * v1z - v0z * v1y;
    const fy = v0z * v1x - v0x * v1z;
    const fz = v0x * v1y - v0y * v1x;
    const dot = fx * dx + fy * dy + fz * dz;
    const reverse = dot < 0;
    for (let j = 0; j < N; j++) {
      const j2 = (j + 1) % N;
      if (reverse) {
        indices.push(centerIdx, ringIdx[j2], ringIdx[j]);
      } else {
        indices.push(centerIdx, ringIdx[j], ringIdx[j2]);
      }
    }
  }

  if (smooth) {
    const idxLeft = Array.from({ length: R }, () => new Array(N).fill(-1));
    const idxRight = Array.from({ length: R }, () => new Array(N).fill(-1));

    for (let i = 0; i < R; i++) {
      for (let j = 0; j < N; j++) {
        const leftQuads = [];
        const rightQuads = [];
        if (j > 0 || closed) {
          const lj = (j - 1 + N) % N;
          if (lj < jMax) {
            if (i > 0) leftQuads.push(quads[quadAt[i - 1][lj]]);
            if (i < R - 1) leftQuads.push(quads[quadAt[i][lj]]);
          }
        }
        {
          const rj = j;
          if (rj < jMax) {
            if (i > 0) rightQuads.push(quads[quadAt[i - 1][rj]]);
            if (i < R - 1) rightQuads.push(quads[quadAt[i][rj]]);
          }
        }
        const leftN = avgNormal(leftQuads);
        const rightN = avgNormal(rightQuads);
        let split = false;
        if (leftN && rightN) {
          const dot = leftN[0] * rightN[0] + leftN[1] * rightN[1] + leftN[2] * rightN[2];
          const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
          if (angle > crease) split = true;
        }
        const p = rings[i][j];
        if (split) {
          idxLeft[i][j] = finalPos.length / 3;
          finalPos.push(p[0], p[1], p[2]);
          finalNorm.push(leftN[0], leftN[1], leftN[2]);
          idxRight[i][j] = finalPos.length / 3;
          finalPos.push(p[0], p[1], p[2]);
          finalNorm.push(rightN[0], rightN[1], rightN[2]);
        } else {
          let n = leftN || rightN;
          if (!n) {
            n = [0, 1, 0];
          } else if (leftN && rightN) {
            n = avgNormal(leftQuads.concat(rightQuads));
          }
          const idx = finalPos.length / 3;
          finalPos.push(p[0], p[1], p[2]);
          finalNorm.push(n[0], n[1], n[2]);
          idxLeft[i][j] = idx;
          idxRight[i][j] = idx;
        }
      }
    }

    for (const q of quads) {
      const j2 = (q.j + 1) % N;
      const a = idxRight[q.i][q.j];
      const b = idxLeft[q.i][j2];
      const c = idxLeft[q.i + 1][j2];
      const d = idxRight[q.i + 1][q.j];
      indices.push(a, b, c, a, c, d);
    }
  } else {
    for (const q of quads) {
      let nx = q.n[0], ny = q.n[1], nz = q.n[2];
      if (nx * nx + ny * ny + nz * nz < 1e-12) { nx = 0; ny = 1; nz = 0; }
      const base = finalPos.length / 3;
      for (const idx of [q.a, q.b, q.c, q.d]) {
        finalPos.push(pos[idx * 3], pos[idx * 3 + 1], pos[idx * 3 + 2]);
        finalNorm.push(nx, ny, nz);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  if (capStart) addCap(0, 1);
  if (capEnd) addCap(R - 1, R - 2);

  let flip = false;
  if (closed) {
    let volume = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const i0 = indices[i] * 3;
      const i1 = indices[i + 1] * 3;
      const i2 = indices[i + 2] * 3;
      const ax = finalPos[i0], ay = finalPos[i0 + 1], az = finalPos[i0 + 2];
      const bx = finalPos[i1], by = finalPos[i1 + 1], bz = finalPos[i1 + 2];
      const cx = finalPos[i2], cy = finalPos[i2 + 1], cz = finalPos[i2 + 2];
      const cx1 = by * cz - bz * cy;
      const cy1 = bz * cx - bx * cz;
      const cz1 = bx * cy - by * cx;
      volume += ax * cx1 + ay * cy1 + az * cz1;
    }
    volume /= 6;
    if (volume < 0) flip = true;
  } else {
    flip = flipOpt;
  }

  if (flip) {
    for (let i = 0; i < indices.length; i += 3) {
      const tmp = indices[i + 1];
      indices[i + 1] = indices[i + 2];
      indices[i + 2] = tmp;
    }
    for (let i = 0; i < finalNorm.length; i++) finalNorm[i] = -finalNorm[i];
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(new Float32Array(finalPos), 3));
  out.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(finalNorm), 3));
  out.setIndex(new THREE.BufferAttribute(new Uint32Array(indices), 1));
  return out;
}

export function merge(geometries) {
  let vertexCount = 0;
  let indexCount = 0;
  for (const g of geometries) {
    vertexCount += g.attributes.position.count;
    if (g.index) indexCount += g.index.count;
    else indexCount += g.attributes.position.count;
  }
  const pos = new Float32Array(vertexCount * 3);
  const norm = new Float32Array(vertexCount * 3);
  const idx = new Uint32Array(indexCount);
  let vOffset = 0;
  let iOffset = 0;
  for (const g of geometries) {
    const p = g.attributes.position.array;
    const n = g.attributes.normal.array;
    pos.set(p, vOffset * 3);
    norm.set(n, vOffset * 3);
    if (g.index) {
      const gi = g.index.array;
      for (let i = 0; i < gi.length; i++) idx[iOffset + i] = gi[i] + vOffset;
      iOffset += gi.length;
    } else {
      const count = g.attributes.position.count;
      for (let i = 0; i < count; i++) idx[iOffset + i] = i + vOffset;
      iOffset += count;
    }
    vOffset += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

export function tube(points, radius, radialSegments = 10) {
  const n = points.length;
  if (n < 2) throw new Error('tube needs at least two points');
  const rings = [];
  const up = new THREE.Vector3(0, 1, 0);
  const alt = new THREE.Vector3(1, 0, 0);
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up2 = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    if (i === 0) tangent.subVectors(points[1], points[0]);
    else if (i === n - 1) tangent.subVectors(points[n - 1], points[n - 2]);
    else tangent.subVectors(points[i + 1], points[i - 1]);
    tangent.normalize();
    const ref = Math.abs(tangent.y) > 0.9 ? alt : up;
    side.crossVectors(tangent, ref).normalize();
    up2.crossVectors(side, tangent).normalize();
    const ring = [];
    for (let j = 0; j < radialSegments; j++) {
      const a = (j / radialSegments) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      ring.push([
        points[i].x + radius * (ca * side.x + sa * up2.x),
        points[i].y + radius * (ca * side.y + sa * up2.y),
        points[i].z + radius * (ca * side.z + sa * up2.z),
      ]);
    }
    rings.push(ring);
  }
  return loft(rings, { closed: true, capStart: true, capEnd: true, smooth: true });
}

export function cyl(p0, p1, r0, r1, seg = 16) {
  const axis = new THREE.Vector3().subVectors(p1, p0);
  const len = axis.length();
  if (len < 1e-9) throw new Error('cyl needs distinct points');
  axis.normalize();
  const ref = Math.abs(axis.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const side = new THREE.Vector3().crossVectors(axis, ref).normalize();
  const up2 = new THREE.Vector3().crossVectors(side, axis).normalize();
  const ring0 = [];
  const ring1 = [];
  for (let j = 0; j < seg; j++) {
    const a = (j / seg) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const ox = ca * side.x + sa * up2.x;
    const oy = ca * side.y + sa * up2.y;
    const oz = ca * side.z + sa * up2.z;
    ring0.push([p0.x + r0 * ox, p0.y + r0 * oy, p0.z + r0 * oz]);
    ring1.push([p1.x + r1 * ox, p1.y + r1 * oy, p1.z + r1 * oz]);
  }
  return loft([ring0, ring1], { closed: true, capStart: true, capEnd: true, smooth: true });
}

export function box(sx, sy, sz) {
  return new THREE.BoxGeometry(sx, sy, sz);
}

export function lathe(profile, seg) {
  const rings = [];
  for (let i = 0; i < profile.length; i++) {
    const x = profile[i][0];
    const r = profile[i][1];
    const ring = [];
    for (let j = 0; j < seg; j++) {
      const a = (j / seg) * Math.PI * 2;
      ring.push([x, r * Math.cos(a), r * Math.sin(a)]);
    }
    rings.push(ring);
  }
  return loft(rings, { closed: true, capStart: false, capEnd: false, smooth: true });
}

export function xform(geometry, matrix4) {
  const pos = geometry.attributes.position;
  const norm = geometry.attributes.normal;
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const nm = new THREE.Matrix3().getNormalMatrix(matrix4);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(matrix4);
    pos.setXYZ(i, v.x, v.y, v.z);
    if (norm) {
      n.fromBufferAttribute(norm, i).applyMatrix3(nm).normalize();
      norm.setXYZ(i, n.x, n.y, n.z);
    }
  }
  pos.needsUpdate = true;
  if (norm) norm.needsUpdate = true;
  return geometry;
}

export function mirrorZ(geometry) {
  const out = new THREE.BufferGeometry();
  const pos = geometry.attributes.position;
  const norm = geometry.attributes.normal;
  const newPos = new Float32Array(pos.array.length);
  newPos.set(pos.array);
  for (let i = 0; i < pos.count; i++) {
    newPos[i * 3 + 2] = -newPos[i * 3 + 2];
  }
  let newNorm = null;
  if (norm) {
    newNorm = new Float32Array(norm.array.length);
    newNorm.set(norm.array);
    for (let i = 0; i < norm.count; i++) {
      newNorm[i * 3 + 2] = -newNorm[i * 3 + 2];
    }
  }
  if (geometry.index) {
    const idx = geometry.index.array;
    const newIdx = new Uint32Array(idx.length);
    for (let i = 0; i < idx.length; i += 3) {
      newIdx[i] = idx[i];
      newIdx[i + 1] = idx[i + 2];
      newIdx[i + 2] = idx[i + 1];
    }
    out.setIndex(new THREE.BufferAttribute(newIdx, 1));
  } else {
    for (let i = 0; i < pos.count; i += 3) {
      for (let c = 0; c < 3; c++) {
        let tmp = newPos[(i + 1) * 3 + c];
        newPos[(i + 1) * 3 + c] = newPos[(i + 2) * 3 + c];
        newPos[(i + 2) * 3 + c] = tmp;
      }
      if (newNorm) {
        for (let c = 0; c < 3; c++) {
          let tmp = newNorm[(i + 1) * 3 + c];
          newNorm[(i + 1) * 3 + c] = newNorm[(i + 2) * 3 + c];
          newNorm[(i + 2) * 3 + c] = tmp;
        }
      }
    }
  }
  out.setAttribute('position', new THREE.BufferAttribute(newPos, 3));
  if (newNorm) out.setAttribute('normal', new THREE.BufferAttribute(newNorm, 3));
  return out;
}
