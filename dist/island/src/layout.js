// Where everything on the island is. x runs east, z runs south, y is up; metres.
export const LAGOON = { x: -8, z: 24, rx: 14, rz: 11.5, y: 5 };
export const FALL = { x: -9, z: 11.6, top: 21.5, width: 5.2 };
export const HOUSE = { x: 67, z: 28, ground: 13.4, deck: 20.4 };

/** The wooden path from the beach to the lagoon. */
export const PATH = [[13, 79], [12.4, 72], [9, 65], [3.6, 59], [0.2, 52], [2, 45.5], [1.4, 40.5], [-3, 36], [-5.6, 32.6]];

export const SUN = [0.7, 0.62, 0.3];
export const MOON = [0.265, 0.2, -0.93];
/** Direction the storm blows towards (x, z). */
export const WIND = [-0.985, 0.17];

/** Catmull-Rom curve through 2-D points, sampled evenly by distance. */
export function curve(points, spacing) {
  const raw = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p = [points[Math.max(0, i - 1)], points[i], points[i + 1], points[Math.min(points.length - 1, i + 2)]];
    for (let k = 0; k < 24; k++) {
      const t = k / 24, u = [];
      for (let c = 0; c < 2; c++) {
        const [a, b, d, e] = p.map((q) => q[c]);
        u.push(0.5 * (2 * b + (d - a) * t + (2 * a - 5 * b + 4 * d - e) * t * t + (3 * b - a - 3 * d + e) * t ** 3));
      }
      raw.push(u);
    }
  }
  raw.push(points.at(-1));
  const out = [];
  let need = 0;
  for (let i = 1; i < raw.length; i++) {
    const [ax, az] = raw[i - 1], [bx, bz] = raw[i], len = Math.hypot(bx - ax, bz - az);
    while (need <= len) {
      const k = need / len;
      out.push({ x: ax + (bx - ax) * k, z: az + (bz - az) * k, dx: (bx - ax) / len, dz: (bz - az) / len });
      need += spacing;
    }
    need -= len;
  }
  return out;
}
