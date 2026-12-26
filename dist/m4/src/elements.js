import * as THREE from 'three';
import { seg, lathe, plate, cyl, mergeGeos, at } from './geo.js';

const TAU = Math.PI * 2;

// ---------------------------------------------------------------------------
// Gear
// ---------------------------------------------------------------------------

function toothProfile(teeth, m, phase, internal) {
  const pitch = (teeth * m) / 2;
  const tip = internal ? pitch - m : pitch + m;
  const root = internal ? pitch + 1.25 * m : pitch - 1.25 * m;
  const near = internal ? tip + 0.18 * m : tip - 0.18 * m;
  const step = TAU / teeth;

  // Circular tooth thickness at the pitch circle, including 4 % backlash.
  const pitchHalf = (0.48 * Math.PI) / teeth;

  // A 20 degree involute-like taper. The same angular layout is used for an
  // internal gear, whose radii are mirrored towards the centre.
  const alpha = (20 * Math.PI) / 180;
  const base = pitch * Math.cos(alpha);
  const invPitch = Math.tan(alpha) - alpha;
  const halfAt = (r) => {
    const a = Math.acos(Math.max(-1, Math.min(1, base / r)));
    return pitchHalf + invPitch - (Math.tan(a) - a);
  };

  let tipHalf = halfAt(pitch + m);
  let nearHalf = halfAt(pitch + 0.82 * m);
  let rootHalf = pitchHalf + invPitch;
  const referenceRoot = pitch - 1.25 * m;
  if (referenceRoot < base) rootHalf += ((base - referenceRoot) / pitch) * 0.35;

  tipHalf = Math.max(pitchHalf * 0.10, Math.min(pitchHalf * 0.82, tipHalf));
  nearHalf = Math.max(
    tipHalf * 1.04,
    Math.min(pitchHalf * 0.98, nearHalf)
  );
  rootHalf = Math.max(
    pitchHalf * 1.04,
    Math.min(step * 0.46, rootHalf)
  );

  const angles = [
    -rootHalf,
    -pitchHalf,
    -nearHalf,
    -tipHalf,
    tipHalf,
    nearHalf,
    pitchHalf,
    rootHalf,
  ];
  const radii = [root, pitch, near, tip, tip, near, pitch, root];
  const points = [];

  for (let tooth = 0; tooth < teeth; tooth++) {
    const centre = phase + tooth * step;
    for (let i = 0; i < 8; i++) {
      points.push({ r: radii[i], a: centre + angles[i] });
    }
  }
  return points;
}

function circleProfile(radius, count) {
  const points = [];
  for (let i = 0; i < count; i++) {
    points.push({ r: radius, a: (i / count) * TAU });
  }
  return points;
}

function profilePoints(profile, radialOffset, twist) {
  const points = new Array(profile.length);
  for (let i = 0; i < profile.length; i++) {
    const p = profile[i];
    const r = Math.max(0, p.r + radialOffset);
    const a = p.a + twist;
    points[i] = { y: r * Math.cos(a), z: r * Math.sin(a) };
  }
  return points;
}

function makeRows(width, slices, chamfer) {
  const rows = [];
  const span = width - 2 * chamfer;
  for (let j = 0; j <= slices; j++) {
    rows.push({
      x: -width / 2 + chamfer + (span * j) / slices,
      inset: 0,
    });
  }
  if (chamfer > 1e-9) {
    rows.unshift({ x: -width / 2, inset: chamfer });
    rows.push({ x: width / 2, inset: chamfer });
  }
  return rows;
}

function addSide(
  profile,
  rows,
  width,
  helix,
  insetSign,
  flip,
  positions,
  normals,
  uvs,
  indices
) {
  const cols = profile.length;
  const rowCount = rows.length;
  const start = positions.length / 3;

  for (let j = 0; j < rowCount; j++) {
    const row = rows[j];
    const twist = helix * (row.x / width + 0.5);
    for (let i = 0; i < cols; i++) {
      const p = profile[i];
      const r = Math.max(0, p.r + insetSign * row.inset);
      const a = p.a + twist;
      positions.push(row.x, r * Math.cos(a), r * Math.sin(a));
      normals.push(0, 1, 0);
      uvs.push(i / cols, j / (rowCount - 1));
    }
  }

  // Differentiate the actual surface, so helical and chamfered rows receive
  // correct smooth normals without smoothing the separate end faces.
  for (let j = 0; j < rowCount; j++) {
    const j0 = Math.max(0, j - 1);
    const j1 = Math.min(rowCount - 1, j + 1);
    for (let i = 0; i < cols; i++) {
      const im = (i + cols - 1) % cols;
      const ip = (i + 1) % cols;
      const prev = start + j * cols + im;
      const next = start + j * cols + ip;
      const before = start + j0 * cols + i;
      const after = start + j1 * cols + i;
      const p0 = prev * 3;
      const p1 = next * 3;
      const p2 = before * 3;
      const p3 = after * 3;

      const dvx = positions[p1] - positions[p0];
      const dvy = positions[p1 + 1] - positions[p0 + 1];
      const dvz = positions[p1 + 2] - positions[p0 + 2];
      const dxx = positions[p3] - positions[p2];
      const dxy = positions[p3 + 1] - positions[p2 + 1];
      const dxz = positions[p3 + 2] - positions[p2 + 2];

      let nx = dvy * dxz - dvz * dxy;
      let ny = dvz * dxx - dvx * dxz;
      let nz = dvx * dxy - dvy * dxx;
      if (flip) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }

      let length = Math.hypot(nx, ny, nz);
      if (length > 1e-12) {
        nx /= length;
        ny /= length;
        nz /= length;
      } else {
        const v = (start + j * cols + i) * 3;
        nx = 0;
        ny = positions[v + 1];
        nz = positions[v + 2];
        if (flip) {
          ny = -ny;
          nz = -nz;
        }
        length = Math.hypot(nx, ny, nz);
        if (length > 1e-12) {
          nx /= length;
          ny /= length;
          nz /= length;
        } else {
          nx = 0;
          ny = flip ? -1 : 1;
          nz = 0;
        }
      }

      const v = (start + j * cols + i) * 3;
      normals[v] = nx;
      normals[v + 1] = ny;
      normals[v + 2] = nz;
    }
  }

  for (let j = 0; j < rowCount - 1; j++) {
    for (let i = 0; i < cols; i++) {
      const ip = (i + 1) % cols;
      const a = start + j * cols + i;
      const b = start + j * cols + ip;
      const c = start + (j + 1) * cols + ip;
      const d = start + (j + 1) * cols + i;
      if (!flip) indices.push(a, b, c, a, c, d);
      else indices.push(a, c, b, a, d, c);
    }
  }
}

function addCaps(
  outer,
  inner,
  chamfer,
  helix,
  width,
  positions,
  normals,
  uvs,
  indices
) {
  for (const sign of [-1, 1]) {
    const twist = sign < 0 ? 0 : helix;
    const out = profilePoints(outer, -chamfer, twist);
    const hole = inner
      ? profilePoints(inner, chamfer, twist).reverse()
      : null;

    const contour = out.map((p) => new THREE.Vector2(p.y, p.z));
    const holes = hole
      ? [hole.map((p) => new THREE.Vector2(p.y, p.z))]
      : [];
    const triangles = THREE.ShapeUtils.triangulateShape(contour, holes);
    const all = hole ? out.concat(hole) : out;
    const base = positions.length / 3;

    for (const p of all) {
      positions.push((sign * width) / 2, p.y, p.z);
      normals.push(sign, 0, 0);
      uvs.push(p.y, p.z);
    }

    for (const tri of triangles) {
      const p0 = all[tri[0]];
      const p1 = all[tri[1]];
      const p2 = all[tri[2]];
      const cross =
        (p1.y - p0.y) * (p2.z - p0.z) -
        (p1.z - p0.z) * (p2.y - p0.y);
      let i0 = base + tri[0];
      let i1 = base + tri[1];
      let i2 = base + tri[2];
      if (cross * sign < 0) {
        const tmp = i1;
        i1 = i2;
        i2 = tmp;
      }
      indices.push(i0, i1, i2);
    }
  }
}

export function gear({
  teeth,
  module: m,
  width,
  bore = 0,
  helix = 0,
  internal = false,
  rimOuter,
  chamfer = 0.0006,
  phase = 0,
} = {}) {
  if (
    !Number.isInteger(teeth) ||
    teeth < 4
  ) {
    throw new RangeError('gear: teeth must be an integer of at least 4');
  }
  if (!Number.isFinite(m) || m <= 0) throw new RangeError('gear: invalid module');
  if (!Number.isFinite(width) || width <= 0) throw new RangeError('gear: invalid width');
  if (!Number.isFinite(bore) || bore < 0) throw new RangeError('gear: invalid bore');
  if (!Number.isFinite(helix)) throw new RangeError('gear: invalid helix');
  if (!Number.isFinite(chamfer) || chamfer < 0) throw new RangeError('gear: invalid chamfer');
  if (!Number.isFinite(phase)) throw new RangeError('gear: invalid phase');

  const pitch = (teeth * m) / 2;
  const root = internal ? pitch + 1.25 * m : pitch - 1.25 * m;
  if (!internal && bore >= root) throw new RangeError('gear: bore reaches the tooth roots');
  if (
    internal &&
    !(Number.isFinite(rimOuter) && rimOuter > root)
  ) {
    throw new RangeError('gear: rimOuter must lie outside the internal roots');
  }

  const teethProfile = toothProfile(teeth, m, phase, internal);
  let outerProfile;
  let innerProfile = null;
  if (internal) {
    outerProfile = circleProfile(rimOuter, seg(64, 24));
    innerProfile = teethProfile;
  } else {
    outerProfile = teethProfile;
    if (bore > 0) innerProfile = circleProfile(bore, seg(48, 16));
  }

  const radialRoom = internal
    ? rimOuter - root
    : bore > 0
      ? root - bore
      : root;
  let edge = Math.min(chamfer, width * 0.2, m * 0.45);
  edge = Math.min(edge, Math.max(0, radialRoom) * 0.2);
  if (edge < 1e-9) edge = 0;

  const slices =
    helix === 0
      ? 1
      : Math.max(
          6,
          Math.min(32, seg(Math.ceil(Math.abs(helix) * 12), 6))
        );
  const rows = makeRows(width, slices, edge);
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  addSide(
    outerProfile,
    rows,
    width,
    helix,
    -1,
    false,
    positions,
    normals,
    uvs,
    indices
  );
  if (innerProfile) {
    addSide(
      innerProfile,
      rows,
      width,
      helix,
      1,
      true,
      positions,
      normals,
      uvs,
      indices
    );
  }
  addCaps(
    outerProfile,
    innerProfile,
    edge,
    helix,
    width,
    positions,
    normals,
    uvs,
    indices
  );

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(positions, 3)
  );
  geometry.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute(normals, 3)
  );
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

// ---------------------------------------------------------------------------
// Bolt and bolt ring
// ---------------------------------------------------------------------------

export function bolt(r, h, { washer = true } = {}) {
  if (!Number.isFinite(r) || r <= 0) throw new RangeError('bolt: invalid radius');
  if (!Number.isFinite(h) || h <= 0) throw new RangeError('bolt: invalid height');

  const washerH = washer ? Math.min(h * 0.16, r * 0.22) : 0;
  const headBottom = washer ? washerH * 0.5 : 0;
  const headH = h - headBottom;
  const outline = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU;
    outline.push([r * Math.cos(a), r * Math.sin(a)]);
  }

  const head = plate(outline, headH, {
    axis: 'y',
    bevel: Math.min(r * 0.07, headH * 0.12),
  });
  at(head, { y: headBottom + headH / 2 });
  const pieces = [head];

  if (washer) {
    const flange = cyl(r * 1.25, washerH, {
      axis: 'y',
      segs: 32,
      bevel: Math.min(washerH * 0.18, r * 0.03),
    });
    at(flange, { y: washerH / 2 });
    pieces.push(flange);
  }
  return mergeGeos(pieces);
}

export function boltRing(
  n,
  R,
  geo,
  { axis = 'x', phase = 0, offset = 0 } = {}
) {
  if (!Number.isInteger(n) || n < 1) throw new RangeError('boltRing: invalid count');
  if (!Number.isFinite(R) || R < 0) throw new RangeError('boltRing: invalid radius');
  if (!Number.isFinite(offset)) throw new RangeError('boltRing: invalid offset');
  if (!Number.isFinite(phase)) throw new RangeError('boltRing: invalid phase');

  const axisVector = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  if (axis === 'x') {
    axisVector.set(1, 0, 0);
    e1.set(0, 1, 0);
    e2.set(0, 0, 1);
  } else if (axis === 'y') {
    axisVector.set(0, 1, 0);
    e1.set(0, 0, 1);
    e2.set(1, 0, 0);
  } else if (axis === 'z') {
    axisVector.set(0, 0, 1);
    e1.set(1, 0, 0);
    e2.set(0, 1, 0);
  } else {
    throw new RangeError('boltRing: axis must be x, y or z');
  }

  const quaternion = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    axisVector
  );
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const pieces = [];

  for (let i = 0; i < n; i++) {
    const a = phase + (i / n) * TAU;
    const c = Math.cos(a);
    const s = Math.sin(a);
    position.set(
      axisVector.x * offset + R * (e1.x * c + e2.x * s),
      axisVector.y * offset + R * (e1.y * c + e2.y * s),
      axisVector.z * offset + R * (e1.z * c + e2.z * s)
    );
    matrix.compose(position, quaternion, one);
    const copy = geo.clone();
    copy.applyMatrix4(matrix);
    pieces.push(copy);
  }
  return mergeGeos(pieces);
}

// ---------------------------------------------------------------------------
// Coil spring with a non-allocating height update
// ---------------------------------------------------------------------------

export function spring(
  R,
  wire,
  turns,
  { segs, radial = 8, flat = 0.75 } = {}
) {
  if (!Number.isFinite(R) || R <= 0) throw new RangeError('spring: invalid radius');
  if (!Number.isFinite(wire) || wire <= 0) throw new RangeError('spring: invalid wire');
  if (!Number.isFinite(turns) || turns <= 0) throw new RangeError('spring: invalid turns');
  if (wire * 2 >= 1) throw new RangeError('spring: wire is too large for the initial height');
  if (segs !== undefined && (!Number.isFinite(segs) || segs <= 0)) {
    throw new RangeError('spring: invalid segs');
  }
  if (!Number.isFinite(radial) || radial <= 0) throw new RangeError('spring: invalid radial');
  if (!Number.isFinite(flat) || flat < 0) throw new RangeError('spring: invalid flat');

  const flatTurns = Math.min(Math.max(0, flat), turns * 0.45);
  const lengthSegs =
    segs === undefined ? Math.max(32, Math.round(turns * 36)) : Math.round(segs);
  const lengthCount = seg(lengthSegs, 12);
  const radialCount = seg(radial, 3);

  const axialProfile = (t) => {
    if (flatTurns === 0) {
      const u = t / turns;
      return [u, 1 / turns];
    }
    if (t <= flatTurns) return [0, 0];
    if (t >= turns - flatTurns) return [1, 0];
    const active = turns - 2 * flatTurns;
    const u = (t - flatTurns) / active;
    return [u * u * (3 - 2 * u), (6 * u * (1 - u)) / active];
  };

  const samples = [];
  for (let i = 0; i <= lengthCount; i++) {
    samples.push((turns * i) / lengthCount);
  }
  if (flatTurns > 0) samples.push(flatTurns, turns - flatTurns);
  samples.sort((a, b) => a - b);
  const rowT = [];
  for (const t of samples) {
    if (rowT.length === 0 || t - rowT[rowT.length - 1] > 1e-9) rowT.push(t);
  }
  if (rowT[rowT.length - 1] < turns) rowT.push(turns);

  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const cosT = [];
  const sinT = [];
  const cosP = [];
  const sinP = [];
  const axial = [];
  const slope = [];
  const kinds = [];

  function addVertex(t, phi, kind, u, v) {
    const theta = TAU * t;
    const profile = axialProfile(t);
    cosT.push(Math.cos(theta));
    sinT.push(Math.sin(theta));
    cosP.push(Math.cos(phi));
    sinP.push(Math.sin(phi));
    axial.push(profile[0]);
    slope.push(profile[1]);
    kinds.push(kind);
    positions.push(0, 0, 0);
    normals.push(0, 1, 0);
    uvs.push(u, v);
    return positions.length / 3 - 1;
  }

  const rowCount = rowT.length;
  const cols = radialCount + 1;
  const side = [];
  for (let i = 0; i < rowCount; i++) {
    for (let j = 0; j <= radialCount; j++) {
      const phi = (j / radialCount) * TAU;
      side.push(addVertex(rowT[i], phi, 0, rowT[i] / turns, j / radialCount));
    }
  }
  for (let i = 0; i < rowCount - 1; i++) {
    for (let j = 0; j < radialCount; j++) {
      const a = side[i * cols + j];
      const b = side[(i + 1) * cols + j];
      const c = side[(i + 1) * cols + j + 1];
      const d = side[i * cols + j + 1];
      indices.push(a, d, c, a, c, b);
    }
  }

  const startCentre = addVertex(0, 0, -2, 0.5, 0.5);
  const endCentre = addVertex(turns, 0, 2, 0.5, 0.5);
  const startRing = [];
  const endRing = [];
  for (let j = 0; j <= radialCount; j++) {
    const phi = (j / radialCount) * TAU;
    const u = 0.5 + 0.5 * Math.cos(phi);
    const v = 0.5 + 0.5 * Math.sin(phi);
    startRing.push(addVertex(0, phi, -1, u, v));
    endRing.push(addVertex(turns, phi, 1, u, v));
  }
  for (let j = 0; j < radialCount; j++) {
    indices.push(startCentre, startRing[j + 1], startRing[j]);
    indices.push(endCentre, endRing[j], endRing[j + 1]);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(positions, 3).setUsage(
      THREE.DynamicDrawUsage
    )
  );
  geometry.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute(normals, 3).setUsage(
      THREE.DynamicDrawUsage
    )
  );
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);

  function setHeight(h) {
    if (!Number.isFinite(h)) throw new TypeError('spring: height must be finite');
    const height = Math.max(h, wire * 2 + 1e-6);
    const travel = Math.max(0, height - 2 * wire);
    const A = TAU * R;
    const pos = geometry.attributes.position.array;
    const nor = geometry.attributes.normal.array;

    for (let i = 0; i < kinds.length; i++) {
      const cT = cosT[i];
      const sT = sinT[i];
      const cp = cosP[i];
      const sp = sinP[i];
      const dy = travel * slope[i];
      const len = Math.sqrt(A * A + dy * dy);
      const bx = (dy * sT) / len;
      const by = A / len;
      const bz = (-dy * cT) / len;
      const baseY = wire + travel * axial[i];

      let nx = cp * cT + sp * bx;
      let ny = sp * by;
      let nz = cp * sT + sp * bz;
      let px = R * cT + wire * nx;
      let py = baseY + wire * ny;
      let pz = R * sT + wire * nz;
      const kind = kinds[i];

      if (Math.abs(kind) === 2) {
        px = R * cT;
        py = baseY;
        pz = R * sT;
      }
      if (kind !== 0) {
        if (kind < 0) {
          nx = (A * sT) / len;
          ny = -dy / len;
          nz = (-A * cT) / len;
        } else {
          nx = (-A * sT) / len;
          ny = dy / len;
          nz = (A * cT) / len;
        }
      }

      const q = i * 3;
      pos[q] = px;
      pos[q + 1] = py;
      pos[q + 2] = pz;
      nor[q] = nx;
      nor[q + 1] = ny;
      nor[q + 2] = nz;
    }

    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.normal.needsUpdate = true;
    if (geometry.boundingSphere) {
      geometry.boundingSphere.center.set(0, height / 2, 0);
      geometry.boundingSphere.radius = Math.sqrt(
        (R + wire) * (R + wire) + (height / 2) * (height / 2)
      );
    }
    if (geometry.boundingBox) {
      geometry.boundingBox.min.set(-R - wire, 0, -R - wire);
      geometry.boundingBox.max.set(R + wire, height, R + wire);
    }
  }

  geometry.userData = {};
  geometry.userData.setHeight = setHeight;
  setHeight(1);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
