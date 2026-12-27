// Sculpt / Part: ordered SDF op lists with per-op surface attributes.
import { smin, smax, clamp, Shape } from './sdf.mjs';
import { normalizeSkeleton } from './skeleton.mjs';

export const KIND_ADD = 0, KIND_SUB = 1, KIND_AND = 2, KIND_GROOVE = 3, KIND_WRAP = 4, KIND_DISP = 5;

function bbUnion(a, b) {
  if (!a) return b; if (!b) return a;
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2]),
          Math.max(a[3], b[3]), Math.max(a[4], b[4]), Math.max(a[5], b[5])];
}
function bbGrow(a, r) {
  if (!a) return a;
  return [a[0] - r, a[1] - r, a[2] - r, a[3] + r, a[4] + r, a[5] + r];
}
function shapeBB(s) {
  if (!s) return null;
  if (s.bb) return s.bb;
  if (typeof s.computeBounds === 'function') return s.computeBounds();
  if (s.R === Infinity || !s.c) return null;
  return [s.c[0] - s.R, s.c[1] - s.R, s.c[2] - s.R, s.c[0] + s.R, s.c[1] + s.R, s.c[2] + s.R];
}
function swapLR(name) {
  if (typeof name !== 'string' || !name) return name;
  if (name.endsWith('L')) return name.slice(0, -1) + 'R';
  if (name.endsWith('R')) return name.slice(0, -1) + 'L';
  return name;
}
function mirrorBB(bb) {
  if (!bb) return bb;
  return [-bb[3], bb[1], bb[2], -bb[0], bb[4], bb[5]];
}
function mirrorShape(shape) {
  if (!shape) return shape;
  if (typeof shape.mirror === 'function') return shape.mirror();
  if (typeof shape.dist === 'function') {
    const d = shape.dist, c = shape.c || [0, 0, 0];
    return new Shape((x, y, z) => d(-x, y, z), [-c[0], c[1], c[2]], shape.R, mirrorBB(shape.bb));
  }
  return shape;
}
// A wrap's base can be another Part (which has distAt/computeBounds), or a
// Shape (which has dist/bb). Mirror both kinds without mutating the original.
function mirrorSource(src) {
  if (!src) return src;
  if (typeof src.distAt === 'function') {
    const distAt = src.distAt;
    const out = {
      distAt(x, y, z, attrs) { return distAt.call(src, -x, y, z, attrs); },
    };
    if (typeof src.computeBounds === 'function') out.computeBounds = () => mirrorBB(src.computeBounds());
    else if (src.bounds) out.bounds = mirrorBB(src.bounds);
    return out;
  }
  return mirrorShape(src);
}
function sourceDist(src, x, y, z) {
  if (typeof src.distAt === 'function') return src.distAt(x, y, z);
  return src.dist(x, y, z);
}
function sourceBounds(src) {
  if (!src) return null;
  if (typeof src.computeBounds === 'function') return src.computeBounds();
  if (src.bounds) return src.bounds;
  if (src.bb) return src.bb;
  if (src.c && Number.isFinite(src.R)) {
    return [src.c[0] - src.R, src.c[1] - src.R, src.c[2] - src.R,
            src.c[0] + src.R, src.c[1] + src.R, src.c[2] + src.R];
  }
  return null;
}
function mirrorBias(bias) {
  if (typeof bias !== 'function') return bias;
  return (x, y, z) => bias(-x, y, z);
}
function sourceCR(src) {
  if (!src) return { c: null, R: Infinity };
  if (src.c && Number.isFinite(src.R)) return { c: src.c, R: src.R };
  return { c: null, R: Infinity };
}
export function displaceDist(op, d, x, y, z) {
  // Displacement is normally last, but make a displacement-only field and
  // pruning agree instead of evaluating a callback with an infinite base.
  if (Number.isFinite(d)) return d + op.f(x, y, z, d);
  return op.f(x, y, z, 0);
}

// wrap distance: w = max(|b - off - thick/2| - thick/2, region.dist), edges rounded slightly
function wrapDist(op, x, y, z, baseD) {
  let b = baseD;
  if (op.of) b = sourceDist(op.of, x, y, z);
  if (op.bias) b += op.bias(x, y, z);
  // solid down to the body unless op.shell: a hidden inner wall thinner than a cell would tear the mesh
  const shell = op.shell ? Math.abs(b - op.off - op.thick * 0.5) - op.thick * 0.5 : b - op.off - op.thick;
  const reg = sourceDist(op.region, x, y, z);
  return smax(shell, reg, op.edgeK);
}

export class Sculpt {
  constructor(name, opts = {}) {
    this.name = name;
    this.skeleton = normalizeSkeleton(opts.skeleton, opts.boneRadius);
    this.boneRadius = opts.boneRadius || {};
    this.sockets = opts.sockets || {};
    this.extra = opts.extra || {};
    this.aoScale = opts.aoScale === undefined ? 1 : opts.aoScale;
    this.parts = [];
  }
  part(name, opts = {}) {
    const p = new Part(this, name, opts);
    this.parts.push(p);
    return p;
  }
  // min over all parts (used for AO / curvature)
  distAll(x, y, z) {
    let d = Infinity;
    for (let i = 0; i < this.parts.length; i++) {
      const v = this.parts[i].distAt(x, y, z);
      if (v < d) d = v;
    }
    return d;
  }
}

export class Part {
  constructor(sculpt, name, opts = {}) {
    this.sculpt = sculpt;
    this.name = name;
    this.opts = opts;
    this.res = opts.res === undefined ? 0.01 : opts.res;
    this.tris = opts.tris === undefined ? 2000 : opts.tris;
    this.bone = opts.bone || null;
    this.weightSoft = opts.weightSoft === undefined ? 0.022 : opts.weightSoft;
    this.simplifyError = opts.simplifyError === undefined ? 0.004 : opts.simplifyError;
    this.ops = [];
    this.paints = [];
    this.maxAmp = 0;
    this.bounds = null;
    const sk = sculpt.skeleton;
    this.boneIndex = -1;
    if (sk && this.bone !== undefined && this.bone !== null) {
      this.boneIndex = typeof this.bone === 'number' ? this.bone :
        (sk.boneIndex[this.bone] === undefined ? -1 : sk.boneIndex[this.bone]);
    }
  }
  _boneIndex(name) {
    if (name === undefined || name === null) return this.boneIndex;
    if (typeof name === 'number') return name;
    const sk = this.sculpt.skeleton;
    if (!sk) return -1;
    const i = sk.boneIndex[name];
    return i === undefined ? -1 : i;
  }
  _push(op, mirror) {
    this.ops.push(op);
    if (mirror) {
      const m = Object.assign({}, op);
      if (op.shape) {
        m.shape = mirrorShape(op.shape);
        m.dist = m.shape.dist;
        m.c = m.shape.c; m.R = m.shape.R;
      }
      if (op.region) {
        m.region = mirrorSource(op.region);
        const cr = sourceCR(m.region);
        m.c = cr.c; m.R = cr.R;
      }
      if (op.of) m.of = mirrorSource(op.of);
      if (op.bias) m.bias = mirrorBias(op.bias);
      if (op.boneName) m.boneName = swapLR(op.boneName);
      m.boneIndex = this._boneIndex(m.boneName);
      this.ops.push(m);
    }
  }
  add(shape, o = {}) {
    const op = {
      kind: KIND_ADD, shape, dist: shape.dist, k: o.k || 0,
      mat: o.mat === undefined ? 21 : o.mat,
      r: o.color ? o.color[0] : 0.5, g: o.color ? o.color[1] : 0.5, b: o.color ? o.color[2] : 0.5,
      rough: o.rough === undefined ? 0.7 : o.rough, metal: o.metal === undefined ? 0 : o.metal,
      emit: o.emit === undefined ? 0 : o.emit, tag: o.tag || '',
      boneName: o.bone || null, hasAttr: true,
    };
    op.c = shape.c; op.R = shape.R;
    op.boneIndex = this._boneIndex(op.boneName);
    this._push(op, !!o.mirror);
    return this;
  }
  sub(shape, o = {}) {
    const op = {
      kind: KIND_SUB, shape, dist: shape.dist, k: o.k || 0,
      mat: o.mat, r: o.color ? o.color[0] : 0.5, g: o.color ? o.color[1] : 0.5, b: o.color ? o.color[2] : 0.5,
      rough: o.rough === undefined ? 0.7 : o.rough, metal: o.metal === undefined ? 0 : o.metal,
      emit: o.emit === undefined ? 0 : o.emit, tag: o.tag || '',
      boneName: o.bone || null, hasAttr: o.mat !== undefined,
    };
    op.c = shape.c; op.R = shape.R;
    op.boneIndex = this._boneIndex(op.boneName);
    this._push(op, !!o.mirror);
    return this;
  }
  and(shape, o = {}) {
    const op = { kind: KIND_AND, shape, dist: shape.dist, k: o.k || 0, boneName: null };
    op.c = shape.c; op.R = shape.R;
    this._push(op, !!o.mirror);
    return this;
  }
  groove(shape, o = {}) {
    const op = {
      kind: KIND_GROOVE, shape, dist: shape.dist,
      k: o.k === undefined ? 0.002 : o.k,
      width: o.width === undefined ? 0.01 : o.width,
      depth: o.depth === undefined ? 0.004 : o.depth,
      mat: o.mat, r: o.color ? o.color[0] : 0.5, g: o.color ? o.color[1] : 0.5, b: o.color ? o.color[2] : 0.5,
      rough: o.rough === undefined ? 0.7 : o.rough, metal: o.metal === undefined ? 0 : o.metal,
      emit: o.emit === undefined ? 0 : o.emit, tag: o.tag || '',
      boneName: o.bone || null, hasAttr: o.mat !== undefined,
    };
    op.c = shape.c; op.R = shape.R;
    op.boneIndex = this._boneIndex(op.boneName);
    this._push(op, !!o.mirror);
    return this;
  }
  wrap(region, o = {}) {
    const thick = o.thick === undefined ? 0.006 : o.thick;
    const op = {
      kind: KIND_WRAP, region,
      off: o.off === undefined ? 0.002 : o.off, thick,
      k: o.k === undefined ? 0.003 : o.k,
      edgeK: Math.min(0.002, thick * 0.3),
      of: o.of || null, bias: o.bias || null, shell: !!o.shell,
      mat: o.mat === undefined ? 21 : o.mat,
      r: o.color ? o.color[0] : 0.5, g: o.color ? o.color[1] : 0.5, b: o.color ? o.color[2] : 0.5,
      rough: o.rough === undefined ? 0.7 : o.rough, metal: o.metal === undefined ? 0 : o.metal,
      emit: o.emit === undefined ? 0 : o.emit, tag: o.tag || '',
      boneName: o.bone || null, hasAttr: true,
    };
    const cr = sourceCR(region);
    op.c = cr.c; op.R = cr.R;
    op.boneIndex = this._boneIndex(op.boneName);
    this._push(op, !!o.mirror);
    return this;
  }
  displace(f, maxAmp) {
    const a = maxAmp || 0;
    this.ops.push({ kind: KIND_DISP, f, maxAmp: a, c: null, R: Infinity });
    this.maxAmp += a;
    return this;
  }
  paint(f) { this.paints.push(f); return this; }

  // Full evaluation. out may be null (distance only) or an object receiving
  // {mat,r,g,b,rough,metal,emit,bone,tag}. The winning primitive supplies the
  // attributes; colour is blended across the smooth-union k zone.
  distAt(x, y, z, out) {
    const ops = this.ops;
    let d = Infinity;
    let bestMat = 21, bestR = 0.5, bestG = 0.5, bestB = 0.5, bestRough = 0.7;
    let bestMetal = 0, bestEmit = 0, bestBone = -1, bestTag = '';
    let have = false;
    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      const kind = op.kind;
      // bounding sphere skip. KIND_AND is an intersection (d = max(d, s)): far
      // outside its sphere s is LARGE and the op must cut, so a sphere test can
      // never prove it inactive -- only s <= d - k would, and a sphere cannot
      // tell that. Never skip an AND by sphere.
      const R = op.R;
      if (R !== Infinity) {
        const c = op.c;
        const dx = x - c[0], dy = y - c[1], dz = z - c[2];
        const d2 = dx * dx + dy * dy + dz * dz;
        let t;
        if (kind === KIND_ADD || kind === KIND_WRAP) {
          t = d + op.k + R;
          if (t <= 0 || d2 >= t * t) continue;
        } else if (kind === KIND_SUB) {
          t = op.k - d + R;
          if (t <= 0 || d2 >= t * t) continue;
        } else if (kind === KIND_GROOVE) {
          t = op.width * 0.5 + op.k + R;
          if (t <= 0 || d2 >= t * t) continue;
        }
      }
      if (kind === KIND_ADD || kind === KIND_WRAP) {
        const s = kind === KIND_WRAP ? wrapDist(op, x, y, z, d) : op.dist(x, y, z);
        const k = op.k;
        if (out) {
          if (!have) {
            bestMat = op.mat; bestR = op.r; bestG = op.g; bestB = op.b; bestRough = op.rough;
            bestMetal = op.metal; bestEmit = op.emit; bestBone = op.boneIndex; bestTag = op.tag; have = true;
          } else if (s < d) {
            if (k > 0 && d - s < k) {
              const t = clamp(0.5 + 0.5 * (d - s) / k, 0, 1);
              bestR = op.r * t + bestR * (1 - t); bestG = op.g * t + bestG * (1 - t); bestB = op.b * t + bestB * (1 - t);
            } else { bestR = op.r; bestG = op.g; bestB = op.b; }
            bestMat = op.mat; bestRough = op.rough; bestMetal = op.metal; bestEmit = op.emit; bestBone = op.boneIndex; bestTag = op.tag;
          } else if (k > 0 && s - d < k) {
            const t = clamp(0.5 + 0.5 * (s - d) / k, 0, 1);
            bestR = bestR * t + op.r * (1 - t); bestG = bestG * t + op.g * (1 - t); bestB = bestB * t + op.b * (1 - t);
          }
        }
        d = k > 0 ? smin(d, s, k) : (s < d ? s : d);
      } else if (kind === KIND_SUB) {
        const s = -op.dist(x, y, z);
        const k = op.k;
        if (out && op.hasAttr) {
          if (!have) {
            bestMat = op.mat; bestR = op.r; bestG = op.g; bestB = op.b; bestRough = op.rough;
            bestMetal = op.metal; bestEmit = op.emit; bestBone = op.boneIndex; bestTag = op.tag; have = true;
          } else if (s > d) {
            bestMat = op.mat; bestR = op.r; bestG = op.g; bestB = op.b; bestRough = op.rough;
            bestMetal = op.metal; bestEmit = op.emit; bestBone = op.boneIndex; bestTag = op.tag;
          } else if (k > 0 && d - s < k) {
            const t = clamp(0.5 + 0.5 * (d - s) / k, 0, 1);
            bestR = op.r * t + bestR * (1 - t); bestG = op.g * t + bestG * (1 - t); bestB = op.b * t + bestB * (1 - t);
          }
        }
        d = k > 0 ? smax(d, s, k) : (s > d ? s : d);
      } else if (kind === KIND_AND) {
        const s = op.dist(x, y, z);
        const k = op.k;
        d = k > 0 ? smax(d, s, k) : (s > d ? s : d);
      } else if (kind === KIND_GROOVE) {
        const s = op.dist(x, y, z);
        const inner = Math.max(Math.abs(s) - op.width * 0.5, -(d + op.depth));
        const ns = -inner;
        const k = op.k;
        if (out && op.hasAttr) {
          if (!have) {
            bestMat = op.mat; bestR = op.r; bestG = op.g; bestB = op.b; bestRough = op.rough;
            bestMetal = op.metal; bestEmit = op.emit; bestBone = op.boneIndex; bestTag = op.tag; have = true;
          } else if (ns > d) {
            bestMat = op.mat; bestR = op.r; bestG = op.g; bestB = op.b; bestRough = op.rough;
            bestMetal = op.metal; bestEmit = op.emit; bestBone = op.boneIndex; bestTag = op.tag;
          } else if (k > 0 && d - ns < k) {
            const t = clamp(0.5 + 0.5 * (d - ns) / k, 0, 1);
            bestR = op.r * t + bestR * (1 - t); bestG = op.g * t + bestG * (1 - t); bestB = op.b * t + bestB * (1 - t);
          }
        }
        d = k > 0 ? smax(d, ns, k) : (ns > d ? ns : d);
      } else if (kind === KIND_DISP) {
        d = displaceDist(op, d, x, y, z);
      }
    }
    if (out) {
      out.mat = bestMat; out.r = bestR; out.g = bestG; out.b = bestB; out.rough = bestRough;
      out.metal = bestMetal; out.emit = bestEmit; out.bone = bestBone; out.tag = bestTag;
    }
    return d;
  }

  computeBounds() {
    let bb = null;
    for (let i = 0; i < this.ops.length; i++) {
      const op = this.ops[i];
      if (op.kind === KIND_ADD) {
        bb = bbUnion(bb, shapeBB(op.shape));
      } else if (op.kind === KIND_WRAP) {
        const rb = shapeBB(op.region);
        const base = op.of ? (op.of === this ? bb : sourceBounds(op.of)) : bb;
        let wbb = bbUnion(rb, base);
        if (wbb) wbb = bbGrow(wbb, op.off + op.thick + (op.edgeK || 0) + 0.01);
        bb = bbUnion(bb, wbb);
      } else if (op.kind === KIND_DISP) {
        bb = bbGrow(bb, op.maxAmp);
      }
    }
    if (!bb) throw new Error(`sculpt part '${this.name}' has no add/wrap ops: bounds are empty`);
    this.bounds = bb;
    return bb;
  }
}

// Distance-only evaluation using a pre-pruned active op list (mesher hot path).
export function partEvalActive(part, active, x, y, z) {
  const ops = part.ops;
  let d = Infinity;
  for (let i = 0; i < active.length; i++) {
    const op = ops[active[i]];
    const kind = op.kind;
    // bounding sphere skip. KIND_AND is an intersection (d = max(d, s)): far
    // outside its sphere s is LARGE and the op must cut, so a sphere test can
    // never prove it inactive -- only s <= d - k would, and a sphere cannot
    // tell that. Never skip an AND by sphere.
    const R = op.R;
    if (R !== Infinity) {
      const c = op.c;
      const dx = x - c[0], dy = y - c[1], dz = z - c[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      let t;
      if (kind === KIND_ADD || kind === KIND_WRAP) {
        t = d + op.k + R;
        if (t <= 0 || d2 >= t * t) continue;
      } else if (kind === KIND_SUB) {
        t = op.k - d + R;
        if (t <= 0 || d2 >= t * t) continue;
      } else if (kind === KIND_GROOVE) {
        t = op.width * 0.5 + op.k + R;
        if (t <= 0 || d2 >= t * t) continue;
      }
    }
    if (kind === KIND_ADD) {
      const s = op.dist(x, y, z); d = op.k > 0 ? smin(d, s, op.k) : (s < d ? s : d);
    } else if (kind === KIND_SUB) {
      const s = -op.dist(x, y, z); d = op.k > 0 ? smax(d, s, op.k) : (s > d ? s : d);
    } else if (kind === KIND_AND) {
      const s = op.dist(x, y, z); d = op.k > 0 ? smax(d, s, op.k) : (s > d ? s : d);
    } else if (kind === KIND_GROOVE) {
      const s = op.dist(x, y, z);
      const inner = Math.max(Math.abs(s) - op.width * 0.5, -(d + op.depth));
      const ns = -inner; d = op.k > 0 ? smax(d, ns, op.k) : (ns > d ? ns : d);
    } else if (kind === KIND_WRAP) {
      const s = wrapDist(op, x, y, z, d); d = op.k > 0 ? smin(d, s, op.k) : (s < d ? s : d);
    } else if (kind === KIND_DISP) {
      d = displaceDist(op, d, x, y, z);
    }
  }
  return d;
}

export function partEvalActiveAttr(part, active, x, y, z, out) {
  const ops = part.ops;
  let d = Infinity;
  let bestMat = 21, bestR = 0.5, bestG = 0.5, bestB = 0.5, bestRough = 0.7;
  let bestMetal = 0, bestEmit = 0, bestBone = -1, bestTag = '';
  let have = false;
  for (let i = 0; i < active.length; i++) {
    const op = ops[active[i]];
    const kind = op.kind;
    // bounding sphere skip
    const R = op.R;
    if (R !== Infinity) {
      const c = op.c;
      const dx = x - c[0], dy = y - c[1], dz = z - c[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      let t;
      if (kind === KIND_ADD || kind === KIND_WRAP) {
        t = d + op.k + R;
        if (t <= 0 || d2 >= t * t) continue;
      } else if (kind === KIND_SUB) {
        t = op.k - d + R;
        if (t <= 0 || d2 >= t * t) continue;
      } else if (kind === KIND_GROOVE) {
        t = op.width * 0.5 + op.k + R;
        if (t <= 0 || d2 >= t * t) continue;
      } else if (kind === KIND_AND) {
        t = d + R;
        if (t <= 0 || d2 >= t * t) continue;
      }
    }
    if (kind === KIND_ADD || kind === KIND_WRAP) {
      const s = kind === KIND_WRAP ? wrapDist(op, x, y, z, d) : op.dist(x, y, z);
      const k = op.k;
      if (out) {
        if (!have) {
          bestMat = op.mat; bestR = op.r; bestG = op.g; bestB = op.b; bestRough = op.rough;
          bestMetal = op.metal; bestEmit = op.emit; bestBone = op.boneIndex; bestTag = op.tag; have = true;
        } else if (s < d) {
          if (k > 0 && d - s < k) {
            const t = clamp(0.5 + 0.5 * (d - s) / k, 0, 1);
            bestR = op.r * t + bestR * (1 - t); bestG = op.g * t + bestG * (1 - t); bestB = op.b * t + bestB * (1 - t);
          } else { bestR = op.r; bestG = op.g; bestB = op.b; }
          bestMat = op.mat; bestRough = op.rough; bestMetal = op.metal; bestEmit = op.emit; bestBone = op.boneIndex; bestTag = op.tag;
        } else if (k > 0 && s - d < k) {
          const t = clamp(0.5 + 0.5 * (s - d) / k, 0, 1);
          bestR = bestR * t + op.r * (1 - t); bestG = bestG * t + op.g * (1 - t); bestB = bestB * t + op.b * (1 - t);
        }
      }
      d = k > 0 ? smin(d, s, k) : (s < d ? s : d);
    } else if (kind === KIND_SUB) {
      const s = -op.dist(x, y, z);
      const k = op.k;
      if (out && op.hasAttr) {
        if (!have) {
          bestMat = op.mat; bestR = op.r; bestG = op.g; bestB = op.b; bestRough = op.rough;
          bestMetal = op.metal; bestEmit = op.emit; bestBone = op.boneIndex; bestTag = op.tag; have = true;
        } else if (s > d) {
          bestMat = op.mat; bestR = op.r; bestG = op.g; bestB = op.b; bestRough = op.rough;
          bestMetal = op.metal; bestEmit = op.emit; bestBone = op.boneIndex; bestTag = op.tag;
        } else if (k > 0 && d - s < k) {
          const t = clamp(0.5 + 0.5 * (d - s) / k, 0, 1);
          bestR = op.r * t + bestR * (1 - t); bestG = op.g * t + bestG * (1 - t); bestB = op.b * t + bestB * (1 - t);
        }
      }
      d = k > 0 ? smax(d, s, k) : (s > d ? s : d);
    } else if (kind === KIND_AND) {
      const s = op.dist(x, y, z);
      const k = op.k;
      d = k > 0 ? smax(d, s, k) : (s > d ? s : d);
    } else if (kind === KIND_GROOVE) {
      const s = op.dist(x, y, z);
      const inner = Math.max(Math.abs(s) - op.width * 0.5, -(d + op.depth));
      const ns = -inner;
      const k = op.k;
      if (out && op.hasAttr) {
        if (!have) {
          bestMat = op.mat; bestR = op.r; bestG = op.g; bestB = op.b; bestRough = op.rough;
          bestMetal = op.metal; bestEmit = op.emit; bestBone = op.boneIndex; bestTag = op.tag; have = true;
        } else if (ns > d) {
          bestMat = op.mat; bestR = op.r; bestG = op.g; bestB = op.b; bestRough = op.rough;
          bestMetal = op.metal; bestEmit = op.emit; bestBone = op.boneIndex; bestTag = op.tag;
        } else if (k > 0 && d - ns < k) {
          const t = clamp(0.5 + 0.5 * (d - ns) / k, 0, 1);
          bestR = op.r * t + bestR * (1 - t); bestG = op.g * t + bestG * (1 - t); bestB = op.b * t + bestB * (1 - t);
        }
      }
      d = k > 0 ? smax(d, ns, k) : (ns > d ? ns : d);
    } else if (kind === KIND_DISP) {
      d = displaceDist(op, d, x, y, z);
    }
  }
  if (out) {
    out.mat = bestMat; out.r = bestR; out.g = bestG; out.b = bestB; out.rough = bestRough;
    out.metal = bestMetal; out.emit = bestEmit; out.bone = bestBone; out.tag = bestTag;
  }
  return d;
}

// Lipschitz pruning at a block centre. Returns {active,d} or null when the block
// can be skipped entirely (|d| > h). h = half block diagonal * 1.25 + maxAmp.
export function partPrune(part, x, y, z, h) {
  const ops = part.ops;
  const active = [];
  let d = Infinity;
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    const kind = op.kind;
    if (kind === KIND_DISP) { active.push(i); d = displaceDist(op, d, x, y, z); continue; }
    if (kind === KIND_GROOVE) {
      active.push(i);
      const s = op.dist(x, y, z);
      const inner = Math.max(Math.abs(s) - op.width * 0.5, -(d + op.depth));
      const ns = -inner; d = op.k > 0 ? smax(d, ns, op.k) : (ns > d ? ns : d);
      continue;
    }
    const s = kind === KIND_WRAP ? wrapDist(op, x, y, z, d) : op.dist(x, y, z);
    let keep;
    if (kind === KIND_ADD || kind === KIND_WRAP) keep = !(s - h >= d + h + op.k);
    else if (kind === KIND_SUB) keep = !(s >= op.k - d + 2 * h);
    else keep = !(s + h <= d - h - op.k);
    if (keep) {
      active.push(i);
      if (kind === KIND_ADD || kind === KIND_WRAP) d = op.k > 0 ? smin(d, s, op.k) : (s < d ? s : d);
      else if (kind === KIND_SUB) d = op.k > 0 ? smax(d, -s, op.k) : (s > d ? s : d);
      else d = op.k > 0 ? smax(d, s, op.k) : (s > d ? s : d);
    }
  }
  if (!(Math.abs(d) <= h)) return null;
  return { active, d };
}
