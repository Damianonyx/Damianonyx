// A growing pile of triangles: position, normal, uv, colour and how each vertex
// gives way to the wind.
import * as THREE from 'three';

const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), N3 = new THREE.Matrix3();

export class Geo {
  constructor() {
    this.p = [];
    this.n = [];
    this.uv = [];
    this.c = [];
    this.w = [];
    this.i = [];
  }
  get count() {
    return this.p.length / 3;
  }
  /** wind: x bends with the leaf, y is its rhythm, z bends with the trunk. */
  vert(p, n, u = 0, v = 0, c = [1, 1, 1, 1], w = [0, 0, 0]) {
    this.p.push(p.x, p.y, p.z);
    this.n.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.c.push(c[0], c[1], c[2], c[3] ?? 1);
    this.w.push(w[0], w[1], w[2]);
    return this.count - 1;
  }
  tri(a, b, c) {
    this.i.push(a, b, c);
  }
  quad(a, b, c, d) {
    this.i.push(a, b, c, a, c, d);
  }
  /** Adds another pile, moved by a matrix; `tint` multiplies its colour. */
  add(g, m, tint, wind) {
    const base = this.count;
    N3.getNormalMatrix(m);
    for (let k = 0; k < g.count; k++) {
      A.fromArray(g.p, k * 3).applyMatrix4(m);
      B.fromArray(g.n, k * 3).applyMatrix3(N3).normalize();
      const c = [g.c[k * 4], g.c[k * 4 + 1], g.c[k * 4 + 2], g.c[k * 4 + 3]];
      if (tint) for (let j = 0; j < 3; j++) c[j] *= tint[j];
      const w = wind ? wind([g.w[k * 3], g.w[k * 3 + 1], g.w[k * 3 + 2]], A) : [g.w[k * 3], g.w[k * 3 + 1], g.w[k * 3 + 2]];
      this.vert(A, B, g.uv[k * 2], g.uv[k * 2 + 1], c, w);
    }
    for (const j of g.i) this.i.push(j + base);
    return this;
  }
  /** Timber: uv runs in metres, u along the longest side. */
  box(w, h, d, m, c = [1, 1, 1, 0.5]) {
    const s = [w / 2, h / 2, d / 2], len = [w, h, d], long = len.indexOf(Math.max(...len));
    const shift = this.count * 0.173;
    N3.getNormalMatrix(m);
    for (let ax = 0; ax < 3; ax++)
      for (const sg of [-1, 1]) {
        let a = (ax + 1) % 3, b = (ax + 2) % 3;
        const n = B.set(0, 0, 0).setComponent(ax, sg).applyMatrix3(N3).normalize().clone(), id = [];
        for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          A.setComponent(ax, sg * s[ax]).setComponent(a, x * s[a]).setComponent(b, y * s[b]);
          const u = a === long ? x * s[a] : y * s[b], v = a === long ? y * s[b] : x * s[a];
          id.push(this.vert(A.applyMatrix4(m), n, u + shift, v + shift * 0.37, c));
        }
        if (sg > 0) this.quad(id[0], id[1], id[2], id[3]);
        else this.quad(id[3], id[2], id[1], id[0]);
      }
    return this;
  }
  /** A tube along points with a radius at each; uv in metres. */
  tube(pts, radius, seg, c = [1, 1, 1, 0.5], wind) {
    const rows = [], up = new THREE.Vector3();
    let along = 0;
    const T = new THREE.Vector3(), X = new THREE.Vector3(), Y = new THREE.Vector3();
    pts.forEach((p, k) => {
      const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
      T.subVectors(b, a).normalize();
      if (k === 0) up.set(Math.abs(T.y) > 0.9 ? 1 : 0, Math.abs(T.y) > 0.9 ? 0 : 1, 0);
      else along += p.distanceTo(a);
      X.crossVectors(T, up).normalize();
      Y.crossVectors(X, T);
      up.copy(Y);
      const r = typeof radius === 'function' ? radius(k / (pts.length - 1)) : radius, row = [];
      for (let s = 0; s <= seg; s++) {
        const q = (s / seg) * Math.PI * 2;
        C.copy(X).multiplyScalar(Math.cos(q)).addScaledVector(Y, Math.sin(q));
        A.copy(p).addScaledVector(C, r);
        row.push(this.vert(A, C, along, (s / seg) * Math.PI * 2 * r, c, wind ? wind(k / (pts.length - 1), p) : undefined));
      }
      rows.push(row);
    });
    for (let k = 1; k < rows.length; k++) for (let s = 0; s < seg; s++) this.quad(rows[k - 1][s], rows[k - 1][s + 1], rows[k][s + 1], rows[k][s]);
    return this;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.p), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.n), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.c), 4));
    g.setAttribute('aWind', new THREE.BufferAttribute(new Float32Array(this.w), 3));
    g.setIndex(this.count > 65535 ? new THREE.BufferAttribute(new Uint32Array(this.i), 1) : new THREE.BufferAttribute(new Uint16Array(this.i), 1));
    g.computeBoundingSphere();
    return g;
  }
}

const q = new THREE.Quaternion(), e = new THREE.Euler();
/** Position, rotation (radians, YXZ) and scale as a matrix. */
export const at = (x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, sx = 1, sy = sx, sz = sx) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q.setFromEuler(e.set(rx, ry, rz, 'YXZ')), new THREE.Vector3(sx, sy, sz));
/** A bar from a to b: a matrix for a box of length 1 along x. */
export function between(a, b) {
  const d = new THREE.Vector3().subVectors(b, a), len = d.length();
  const m = new THREE.Matrix4(), X = d.clone().normalize(), Y = new THREE.Vector3(0, 1, 0);
  if (Math.abs(X.y) > 0.95) Y.set(0, 0, 1);
  const Z = new THREE.Vector3().crossVectors(X, Y).normalize();
  Y.crossVectors(Z, X);
  m.makeBasis(X, Y, Z).setPosition(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5));
  return { m, len };
}
export const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** Many copies of one geometry. items: { m: Matrix4, seed: [4] } */
export function instances(geometry, material, items) {
  const g = geometry instanceof Geo ? geometry.build() : geometry.clone();
  const mesh = new THREE.InstancedMesh(g, material, Math.max(1, items.length)), seed = new Float32Array(Math.max(1, items.length) * 4);
  items.forEach((it, k) => {
    mesh.setMatrixAt(k, it.m);
    seed.set(it.seed ?? [0.5, 0.5, 0.5, 0.5], k * 4);
  });
  mesh.count = items.length;
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  if (items.length) mesh.computeBoundingSphere();
  return mesh;
}

/**
 * Keeps only the copies a camera can see, nearest first, so the graphics card
 * neither transforms what is out of view nor paints what will be covered.
 */
export class Culler {
  constructor(meshes, sway = 1.12) {
    const c = new THREE.Vector3();
    this.sets = meshes.map((mesh) => {
      const n = mesh.count, s = mesh.geometry.boundingSphere, ball = new Float32Array(n * 4), m = new THREE.Matrix4();
      for (let i = 0; i < n; i++) {
        mesh.getMatrixAt(i, m);
        c.copy(s.center).applyMatrix4(m).toArray(ball, i * 4);
        ball[i * 4 + 3] = s.radius * m.getMaxScaleOnAxis() * sway;
      }
      const seed = mesh.geometry.attributes.aSeed;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      seed.setUsage(THREE.DynamicDrawUsage);
      return { mesh, n, ball, seed, m0: mesh.instanceMatrix.array.slice(), s0: seed.array.slice(), near: new Float32Array(n), order: [], was: '' };
    });
    this.frustum = new THREE.Frustum();
    this.pv = new THREE.Matrix4();
  }
  /** `tiny` skips copies whose radius is a smaller share of the picture's height than this. */
  see(camera, tiny = 0) {
    const planes = this.frustum.setFromProjectionMatrix(this.pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)).planes, e = camera.matrixWorld.elements;
    const px = e[12], py = e[13], pz = e[14], fx = -e[8], fy = -e[9], fz = -e[10], zoom = camera.projectionMatrix.elements[5] * 0.5;
    for (const set of this.sets) {
      if (!set.mesh.parent.visible) continue;
      const { ball, near, order } = set;
      order.length = 0;
      next: for (let i = 0, k = 0; i < set.n; i++, k += 4) {
        const x = ball[k], y = ball[k + 1], z = ball[k + 2], r = ball[k + 3];
        for (let j = 0; j < 6; j++) {
          const { normal: n, constant } = planes[j];
          if (n.x * x + n.y * y + n.z * z + constant < -r) continue next;
        }
        const d = (x - px) * fx + (y - py) * fy + (z - pz) * fz;
        if (tiny && r * zoom < tiny * d) continue;
        near[i] = d;
        order.push(i);
      }
      order.sort((a, b) => near[a] - near[b]);
      this.put(set, order);
    }
  }
  /** Every copy again. */
  all() {
    for (const set of this.sets) this.put(set, Array.from({ length: set.n }, (_, i) => i));
  }
  put({ mesh, seed, m0, s0 }, order) {
    const M = mesh.instanceMatrix, m = M.array, s = seed.array, n = order.length;
    for (let i = 0; i < n; i++) {
      const a = order[i] * 16, b = i * 16, c = order[i] * 4, d = i * 4;
      for (let k = 0; k < 16; k++) m[b + k] = m0[a + k];
      for (let k = 0; k < 4; k++) s[d + k] = s0[c + k];
    }
    mesh.count = n;
    M.clearUpdateRanges();
    seed.clearUpdateRanges();
    M.addUpdateRange(0, n * 16);
    seed.addUpdateRange(0, n * 4);
    M.needsUpdate = seed.needsUpdate = n > 0;
  }
}
