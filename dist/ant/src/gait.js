// gait.js — PURE. First-class track sampling and a stateless alternating-tripod gait.
import { V, basis, clamp, sat, smoother, smoothstep } from './core.js';

// ---------------- track sampling ----------------
const _t3 = [0, 0, 0];

// TRACK {rate,n,pos:3n,fwd:3n,up:3n,g:n}
export function sampleTrack(track, t, outPose) {
  const o = outPose || {};
  const _p = (o.p ??= [0, 0, 0]), _f = (o.f ??= [0, 0, -1]), _u = (o.u ??= [0, 1, 0]), _r = (o.r ??= [1, 0, 0]);
  const n = track.n, rate = track.rate;
  const x = clamp(t * rate, 0, n - 1);
  const i0 = Math.floor(x), i1 = Math.min(i0 + 1, n - 1), fr = x - i0;
  const p3 = i0 * 3, q3 = i1 * 3;
  // position: linear
  _p[0] = track.pos[p3] + (track.pos[q3] - track.pos[p3]) * fr;
  _p[1] = track.pos[p3 + 1] + (track.pos[q3 + 1] - track.pos[p3 + 1]) * fr;
  _p[2] = track.pos[p3 + 2] + (track.pos[q3 + 2] - track.pos[p3 + 2]) * fr;
  // fwd / up: nlerp then orthonormalise
  _f[0] = track.fwd[p3] + (track.fwd[q3] - track.fwd[p3]) * fr;
  _f[1] = track.fwd[p3 + 1] + (track.fwd[q3 + 1] - track.fwd[p3 + 1]) * fr;
  _f[2] = track.fwd[p3 + 2] + (track.fwd[q3 + 2] - track.fwd[p3 + 2]) * fr;
  _u[0] = track.up[p3] + (track.up[q3] - track.up[p3]) * fr;
  _u[1] = track.up[p3 + 1] + (track.up[q3 + 1] - track.up[p3 + 1]) * fr;
  _u[2] = track.up[p3 + 2] + (track.up[q3 + 2] - track.up[p3 + 2]) * fr;
  let l = Math.hypot(_f[0], _f[1], _f[2]);
  if (l > 1e-9) { _f[0] /= l; _f[1] /= l; _f[2] /= l; } else { _f[0] = 0; _f[1] = 0; _f[2] = -1; }
  // project up off fwd, renormalise
  const du = _u[0] * _f[0] + _u[1] * _f[1] + _u[2] * _f[2];
  _u[0] -= _f[0] * du; _u[1] -= _f[1] * du; _u[2] -= _f[2] * du;
  l = Math.hypot(_u[0], _u[1], _u[2]);
  if (l > 1e-9) { _u[0] /= l; _u[1] /= l; _u[2] /= l; } else { _u[0] = 0; _u[1] = 1; _u[2] = 0; }
  basis(_f, _u, _r, _t3); _u[0] = _t3[0]; _u[1] = _t3[1]; _u[2] = _t3[2];
  // g at t
  const gx = clamp(t * rate, 0, n - 1);
  const gi0 = Math.floor(gx), gi1 = Math.min(gi0 + 1, n - 1);
  const g = track.g[gi0] + (track.g[gi1] - track.g[gi0]) * (gx - gi0);
  o.g = g;
  return o;
}

// ---------------- Gait ----------------
// leg order: 0 L-front 1 R-front 2 L-middle 3 R-middle 4 L-hind 5 R-hind
// rest feet (x,y,z) from contract, front/middle/hind per side
const REST = [
  [-2.9, 0, -3.4], [2.9, 0, -3.4],   // front
  [-4.0, 0, -0.1], [4.0, 0, -0.1],   // middle
  [-3.4, 0, 4.4], [3.4, 0, 4.4],     // hind
];
// tripod offsets + tiny per-leg phase lead (front leads by 0.04)
const A = new Set([0, 3, 4]);
const PHASE = [0.0, 0.5, 0.0, 0.5, 0.0, 0.5];
const LEAD = [0.04, 0.0, 0.04, 0.0, 0.04, 0.0]; // front legs lead

export class Gait {
  constructor(track, opts = {}) {
    this.track = track;
    this.stride = opts.stride ?? 5.6;
    this.lift = opts.lift ?? 1.0;
    this.scale = opts.scale ?? 1;
    this.project = opts.project || ((p, out, n) => { out[0] = p[0]; out[1] = p[1]; out[2] = p[2]; if (n) { n[0] = 0; n[1] = 1; n[2] = 0; } return out; });
    this.rate = track.rate;
    this.n = track.n;
    this.rest = REST.map(r => [r[0] * this.scale, r[1] * this.scale, r[2] * this.scale]);
    // rest offsets in body frame (right/up/fwd): world = p + r*ox + u*oy + f*oz
    // body frame rest feet: right = +x for R, -x for L; fwd = -z (front), up = +y
    // We store offsets as [side, fwdOff] where side=+1 for R legs, -1 for L; and y=0.
    // Use the rest vector directly projected: ox = rest·right, oy = rest·up, oz = rest·fwd.
    // In model space right=+X, up=+Y, fwd=-Z. So ox=rest.x, oy=rest.y, oz=-rest.z.
    this.off = this.rest.map(r => [r[0], r[1], -r[2]]);
    // time of mid-stance for each (leg, cycleIndex k)
    this.plantCache = new Map();
    // precompute stop runs and gait speed window
    this._precomputeStops();
    // footfall cache
    this._ffCache = null;
  }

  // invert non-decreasing g: first time g is reached
  _timeAtG(gq) {
    const g = this.track.g, n = this.n, rate = this.rate;
    if (gq <= g[0]) return 0;
    if (gq >= g[n - 1]) return (n - 1) / rate;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (g[mid] < gq) lo = mid; else hi = mid; }
    // first index with g >= gq
    const d = g[hi] - g[lo];
    return (lo + (d > 1e-9 ? (gq - g[lo]) / d : 0)) / rate;
  }

  _precomputeStops() {
    const tr = this.track, n = this.n, rate = tr.rate, g = tr.g;
    const dt = 1 / rate;
    // dg/dt per sample
    const vel = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
      vel[i] = (g[b] - g[a]) / ((b - a) * dt);
    }
    // window-averaged gait speed +-0.06 s
    this.gvel = vel;
    const win = Math.max(1, Math.round(0.06 * rate));
    this.gvelWin = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - win), b = Math.min(n - 1, i + win);
      let s = 0; for (let j = a; j <= b; j++) s += vel[j];
      this.gvelWin[i] = s / (b - a + 1);
    }
    // stop runs: vel < 0.4 mm/s for > 0.12 s
    this.stops = [];
    let start = -1;
    for (let i = 0; i < n; i++) {
      const slow = vel[i] < 0.4;
      if (slow && start < 0) start = i;
      if ((!slow || i === n - 1) && start >= 0) {
        const end = slow ? i : i - 1;
        if ((end - start) * dt > 0.12) this.stops.push([start, end]);
        start = -1;
      }
    }
  }

  // gait speed factor for lift: 0 when slow, 1 when fast (0.4 -> 3 mm/s)
  _speedFactor(t) {
    const tr = this.track, n = this.n, rate = tr.rate;
    const i = clamp(Math.round(t * rate), 0, n - 1);
    const v = this.gvelWin[i];
    return smoothstep(0.4, 3.0, v);
  }

  // planted world point for leg at cycle k
  _plant(leg, k) {
    const key = leg * 100000 + k;
    let c = this.plantCache.get(key);
    if (c) return c;
    const stride = this.stride;
    // mid-stance of cycle k: frac = 0.55/2 = 0.275
    const gMid = (k + 0.275 - PHASE[leg] - LEAD[leg]) * stride;
    const G = this.track.g, n = this.n, last = G[n - 1];
    const tm = gMid <= G[0] ? 0 : gMid >= last ? (n - 1) / this.rate : this._timeAtG(gMid);
    const pose = sampleTrack(this.track, tm, this._scratch || (this._scratch = {}));
    // beyond the ends of the track the animal is assumed to walk straight on
    const ext = gMid < G[0] ? gMid - G[0] : gMid > last ? gMid - last : 0;
    for (let a = 0; a < 3; a++) pose.p[a] += pose.f[a] * ext;
    // rest offset in body frame
    const off = this.off[leg];
    // world = p + r*off.x + u*off.y + f*off.z
    const px = pose.p[0] + pose.r[0] * off[0] + pose.u[0] * off[1] + pose.f[0] * off[2];
    const py = pose.p[1] + pose.r[1] * off[0] + pose.u[1] * off[1] + pose.f[1] * off[2];
    const pz = pose.p[2] + pose.r[2] * off[0] + pose.u[2] * off[1] + pose.f[2] * off[2];
    const pt = [px, py, pz];
    const out = [0, 0, 0], nrm = [0, 0, 0];
    this.project(pt, out, nrm);
    c = { x: out[0], y: out[1], z: out[2], nx: nrm[0], ny: nrm[1], nz: nrm[2], tm };
    this.plantCache.set(key, c);
    return c;
  }

  // feet(t, out18, swing6)
  feet(t, out18, swing6) {
    const stride = this.stride, lift = this.lift;
    const pose = sampleTrack(this.track, t, this._ps || (this._ps = {}));
    const g = pose.g;
    const sf = this._speedFactor(t);
    const p = pose.p, f = pose.f, u = pose.u, r = pose.r;
    for (let leg = 0; leg < 6; leg++) {
      const c = g / stride + PHASE[leg] + LEAD[leg];
      const fl = Math.floor(c);
      const frac = c - fl;
      const o3 = leg * 3;
      if (frac < 0.55) {
        // stance: planted at cycle fl
        const pl = this._plant(leg, fl);
        out18[o3] = pl.x; out18[o3 + 1] = pl.y; out18[o3 + 2] = pl.z;
        if (swing6) swing6[leg] = 0;
      } else {
        // swing from fl to fl+1
        const a = this._plant(leg, fl), b = this._plant(leg, fl + 1);
        const u01 = (frac - 0.55) / 0.45;
        const su = smoother(0, 1, u01);
        let x = a.x + (b.x - a.x) * su;
        let y = a.y + (b.y - a.y) * su;
        let z = a.z + (b.z - a.z) * su;
        // lift scaled by gait speed so a mid-swing foot settles when stopped
        const arc = Math.pow(Math.sin(Math.PI * u01), 0.8);
        const h = lift * sf * arc;
        // slight outward bow
        const bow = 0.25 * Math.sin(Math.PI * u01) * sf;
        const sgn = (leg % 2 === 0) ? -1 : 1; // L negative x
        x += r[0] * bow * sgn; y += r[1] * bow * sgn; z += r[2] * bow * sgn;
        x += (a.nx + b.nx) * 0.5 * h; y += (a.ny + b.ny) * 0.5 * h; z += (a.nz + b.nz) * 0.5 * h;
        out18[o3] = x; out18[o3 + 1] = y; out18[o3 + 2] = z;
        if (swing6) swing6[leg] = u01;
      }
    }
    // when stopped, project all stance feet down onto ground (they are already planted)
    // and settle a mid-swing foot that hung: project it to ground below.
    if (sf < 0.98) {
      // project each foot onto walk surface using project() at its xz
      const pt = [0, 0, 0], out = [0, 0, 0], nrm = [0, 0, 0];
      for (let leg = 0; leg < 6; leg++) {
        const o3 = leg * 3;
        pt[0] = out18[o3]; pt[1] = out18[o3 + 1]; pt[2] = out18[o3 + 2];
        this.project(pt, out, nrm);
        const k = 1 - sf; // how much to settle
        out18[o3] = out18[o3] + (out[0] - out18[o3]) * k;
        out18[o3 + 1] = out18[o3 + 1] + (out[1] - out18[o3 + 1]) * k;
        out18[o3 + 2] = out18[o3 + 2] + (out[2] - out18[o3 + 2]) * k;
      }
    }
    return out18;
  }

  // times when each leg lands (swing -> stance). g crosses (k+0.55+phase)*stride... landing at frac=0
  footfalls(t0, t1) {
    const tr = this.track, g = tr.g, n = this.n, rate = tr.rate, stride = this.stride;
    const res = [];
    // landing of leg at cycle k+1 happens when c = k+1 => g = (k+1 - PHASE - LEAD)*stride
    // find all such g crossings in [t0,t1]
    const g0 = this._gAtTime(t0), g1 = this._gAtTime(t1);
    for (let leg = 0; leg < 6; leg++) {
      const ph = PHASE[leg] + LEAD[leg];
      // g at landing k: (k - ph)*stride  (since c = g/stride + ph, landing when c integer)
      const kMin = Math.floor(g0 / stride + ph) - 1;
      const kMax = Math.ceil(g1 / stride + ph) + 1;
      for (let k = kMin; k <= kMax; k++) {
        const gLand = (k - ph) * stride;
        if (gLand < g0 || gLand > g1) continue;
        const tl = this._timeAtG(gLand);
        if (tl < t0 - 1e-6 || tl > t1 + 1e-6) continue;
        res.push({ t: tl, leg });
      }
    }
    res.sort((a, b) => a.t - b.t || a.leg - b.leg);
    return res;
  }

  _gAtTime(t) {
    const tr = this.track, n = this.n, rate = tr.rate;
    const x = clamp(t * rate, 0, n - 1);
    const i0 = Math.floor(x), i1 = Math.min(i0 + 1, n - 1);
    return tr.g[i0] + (tr.g[i1] - tr.g[i0]) * (x - i0);
  }
}
