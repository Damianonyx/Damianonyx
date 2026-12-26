export const TIP_Z = 17.05;
export const ROOT_Z = 1.95;
export const KINK_Z = 6.40;
export const ENGINE_Z = 5.75;

const STATIONS = [
  { z: 0.0, le: 5.20, chord: 7.90, y: -1.34, tc: 0.15, twist: 0.035 },
  { z: 1.95, le: 4.18, chord: 6.90, y: -1.15, tc: 0.15, twist: 0.035 },
  { z: 6.40, le: 1.86, chord: 4.10, y: -0.76, tc: 0.125, twist: 0.015 },
  { z: 16.30, le: -3.30, chord: 1.70, y: 0.12, tc: 0.108, twist: -0.012 },
  { z: 17.05, le: -3.90, chord: 1.35, y: 0.19, tc: 0.105, twist: -0.012 },
];

export function station(z, out = {}) {
  const az = Math.abs(z);
  let i = 0;
  while (i < STATIONS.length - 1 && az > STATIONS[i + 1].z) i++;
  const a = STATIONS[i];
  const b = STATIONS[Math.min(i + 1, STATIONS.length - 1)];
  let t = 0;
  if (b.z > a.z) t = Math.max(0, Math.min(1, (az - a.z) / (b.z - a.z)));
  out.le = a.le + (b.le - a.le) * t;
  out.chord = a.chord + (b.chord - a.chord) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.tc = a.tc + (b.tc - a.tc) * t;
  out.twist = a.twist + (b.twist - a.twist) * t;
  return out;
}

export function profile(n) {
  const x = new Array(n);
  const yu = new Array(n);
  const yl = new Array(n);
  const t = 0.12;
  for (let i = 0; i < n; i++) {
    const beta = (i / (n - 1)) * Math.PI;
    const xc = 0.5 * (1 - Math.cos(beta));
    x[i] = xc;
    const yt = 5 * t * (0.2969 * Math.sqrt(xc) - 0.1260 * xc - 0.3516 * xc * xc + 0.2843 * xc * xc * xc - 0.1036 * xc * xc * xc * xc);
    const yc = 0.022 * 4 * xc * (1 - xc) * (1 + 0.6 * (xc - 0.4));
    yu[i] = yc + yt;
    yl[i] = yc - yt;
  }
  return { x, yu, yl };
}

const _st = {};
export function surf(z, c, side, out = [0, 0, 0]) {
  station(z, _st);
  const le = _st.le, chord = _st.chord, y0 = _st.y, tc = _st.tc, twist = _st.twist;
  const xc = c;
  const t = 0.12;
  const yt = 5 * t * (0.2969 * Math.sqrt(xc) - 0.1260 * xc - 0.3516 * xc * xc + 0.2843 * xc * xc * xc - 0.1036 * xc * xc * xc * xc);
  const yc = 0.022 * 4 * xc * (1 - xc) * (1 + 0.6 * (xc - 0.4));
  const y = yc + side * yt * (tc / 0.12);
  const dx = (0.25 - c) * chord;
  const dy = y * chord;
  const ct = Math.cos(twist), st = Math.sin(twist);
  const rx = dx * ct - dy * st;
  const ry = dx * st + dy * ct;
  const xq = le - 0.25 * chord;
  out[0] = xq + rx;
  out[1] = y0 + ry;
  out[2] = z;
  return out;
}

const _p0 = [0, 0, 0], _p1 = [0, 0, 0], _p2 = [0, 0, 0], _p3 = [0, 0, 0];
export function surfNormal(z, c, side, out = [0, 0, 0]) {
  const eps = 1e-4;
  surf(z, Math.max(0, c - eps), side, _p0);
  surf(z, Math.min(1, c + eps), side, _p1);
  surf(z - eps, c, side, _p2);
  surf(z + eps, c, side, _p3);
  const dx1 = _p1[0] - _p0[0], dy1 = _p1[1] - _p0[1], dz1 = _p1[2] - _p0[2];
  const dx2 = _p3[0] - _p2[0], dy2 = _p3[1] - _p2[1], dz2 = _p3[2] - _p2[2];
  let nx = dy1 * dz2 - dz1 * dy2;
  let ny = dz1 * dx2 - dx1 * dz2;
  let nz = dx1 * dy2 - dy1 * dx2;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len; ny /= len; nz /= len;
  if (side > 0 && ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
  if (side < 0 && ny > 0) { nx = -nx; ny = -ny; nz = -nz; }
  out[0] = nx; out[1] = ny; out[2] = nz;
  return out;
}

export const PARTS = {
  slats: [
    { z0: 2.6, z1: 5.0, c0: 0, c1: 0.13 },
    { z0: 6.5, z1: 8.9, c0: 0, c1: 0.13 },
    { z0: 9.1, z1: 11.4, c0: 0, c1: 0.13 },
    { z0: 11.6, z1: 13.9, c0: 0, c1: 0.13 },
    { z0: 14.1, z1: 16.2, c0: 0, c1: 0.13 },
  ],
  flaps: [
    { z0: 2.05, z1: 6.30, c0: 0.70, c1: 1.0, kind: 'inboard' },
    { z0: 6.50, z1: 12.30, c0: 0.70, c1: 1.0, kind: 'outboard' },
  ],
  aileron: { z0: 12.50, z1: 16.10, c0: 0.74, c1: 1.0, hinge: 0.745 },
  spoilers: [
    { z0: 3.0, z1: 5.9, c0: 0.56, c1: 0.70, panel: 1 },
    { z0: 6.7, z1: 8.075, c0: 0.58, c1: 0.71, panel: 2 },
    { z0: 8.075, z1: 9.45, c0: 0.58, c1: 0.71, panel: 3 },
    { z0: 9.45, z1: 10.825, c0: 0.58, c1: 0.71, panel: 4 },
    { z0: 10.825, z1: 12.2, c0: 0.58, c1: 0.71, panel: 5 },
  ],
};
