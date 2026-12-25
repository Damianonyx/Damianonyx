// Every picture in the film is painted here in code: noise, leaves, petals,
// butterfly wings and thatch.
import * as THREE from 'three';
import { perlin } from './noise.js';
import { rng, clamp, lerp, TAU } from './util.js';

/** Tiling noise. r: soft clouds, g: billows, b: cells, a: fine grain. */
export function noiseTexture() {
  const N = 512, n = perlin(3), out = [0, 1, 2, 3].map(() => new Float32Array(N * N)), r = rng(8);
  const cells = (C) => Array.from({ length: C * C }, () => [r(), r()]);
  const C1 = cells(8), C2 = cells(16);
  const worley = (pts, C, x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    let best = 9;
    for (let b = -1; b <= 1; b++)
      for (let a = -1; a <= 1; a++) {
        const p = pts[(((yi + b) % C) + C) % C * C + ((((xi + a) % C) + C) % C)];
        best = Math.min(best, (xi + a + p[0] - x) ** 2 + (yi + b + p[1] - y) ** 2);
      }
    return Math.sqrt(best);
  };
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const u = i / N, v = j / N, k = j * N + i;
      let s = 0, g = 0, a = 0, amp = 1;
      for (let o = 0, q = 4; o < 5; o++, q *= 2, amp *= 0.5) s += n(u * q, v * q, q) * amp;
      amp = 1;
      for (let o = 0, q = 8; o < 4; o++, q *= 2, amp *= 0.5) g += (1 - Math.abs(n(u * q + 3, v * q + 7, q)) * 2) * amp;
      amp = 1;
      for (let o = 0, q = 32; o < 3; o++, q *= 2, amp *= 0.6) a += n(u * q + 5, v * q + 1, q) * amp;
      out[0][k] = s;
      out[1][k] = g;
      out[2][k] = -Math.min(worley(C1, 8, u * 8, v * 8), 1) * 0.65 - 0.35 * Math.min(worley(C2, 16, u * 16, v * 16), 1);
      out[3][k] = a;
    }
  const data = new Uint16Array(N * N * 4), half = THREE.DataUtils.toHalfFloat;
  out.forEach((A, c) => {
    let lo = 1e9, hi = -1e9;
    for (const x of A) (lo = Math.min(lo, x)), (hi = Math.max(hi, x));
    for (let k = 0; k < A.length; k++) data[k * 4 + c] = half((A[k] - lo) / (hi - lo));
  });
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 1;
  t.needsUpdate = true;
  return t;
}

/* ---------- the leaf atlas: 4 x 4 cells ---------- */
export const CELL = {
  canopy: 0, bush: 1, fern: 2, monstera: 3,
  banana: 4, grass: 5, hibiscus: 6, plumeria: 7,
  bougain: 8, orchid: 9, morpho: 10, monarch: 11,
  sulphur: 12, thatch: 13, stripe: 14, vine: 15,
};
/** Maps 0..1 inside a cell to atlas coordinates; v runs up the picture. */
export const cellUv = (cell, u, v) => [((cell % 4) + 0.012 + clamp(u) * 0.976) / 4, 1 - (Math.floor(cell / 4) + 0.012 + (1 - clamp(v)) * 0.976) / 4];

const hsl = (h, s, l, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;

function leaf(g, len, wid, hue, sat, light, { veins = 7, tip = 1, split = 0 } = {}) {
  // drawn along +y from the origin
  const shape = () => {
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(wid * 0.9, len * 0.18, wid * 0.85, len * 0.62, 0, len * tip);
    g.bezierCurveTo(-wid * 0.85, len * 0.62, -wid * 0.9, len * 0.18, 0, 0);
  };
  const f = g.createLinearGradient(-wid, 0, wid, len * 0.3);
  f.addColorStop(0, hsl(hue + 8, sat, light * 1.18));
  f.addColorStop(0.49, hsl(hue + 2, sat, light * 1.02));
  f.addColorStop(0.51, hsl(hue, sat, light * 0.8));
  f.addColorStop(1, hsl(hue - 4, sat, light * 0.92));
  shape();
  g.fillStyle = f;
  g.fill();
  g.save();
  shape();
  g.clip();
  g.lineWidth = Math.max(0.7, wid * 0.03);
  g.strokeStyle = hsl(hue + 14, sat * 0.8, light * 1.45, 0.45);
  for (let i = 1; i < veins; i++) {
    const y = (len * i) / (veins + 0.6);
    for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(0, y);
      g.quadraticCurveTo(s * wid * 0.4, y + len * 0.05, s * wid * 0.8, y + len * 0.17);
      g.stroke();
    }
  }
  g.restore();
  g.strokeStyle = hsl(hue + 18, sat * 0.75, light * 1.6, 0.8);
  g.lineWidth = Math.max(1, wid * 0.07);
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(0, len * tip * 0.96);
  g.stroke();
}

function painters(S) {
  const r = rng(77), R = r.range;
  const mid = (g, x, y, a, fn) => {
    g.save();
    g.translate(x, y);
    g.rotate(a);
    fn();
    g.restore();
  };
  const cluster = (g, count, len, wid, hue, sat, light, spread) => {
    // dark leaves behind, bright ones in front
    for (let i = 0; i < count; i++) {
      const k = i / count, a = r() * TAU, d = Math.sqrt(r()) * S * spread * (1 - 0.35 * k);
      const l = len * R(0.75, 1.2);
      mid(g, S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d, Math.atan2(Math.sin(a), Math.cos(a)) - Math.PI / 2 + R(-0.9, 0.9), () => {
        g.translate(0, -l * 0.35);
        leaf(g, l, wid * R(0.8, 1.15), hue + R(-9, 9), sat * R(0.8, 1.1), light * lerp(0.5, 1.12, k) * R(0.88, 1.1), { veins: 5 });
      });
    }
  };
  const flower = (g, petals, draw, heart) => {
    for (let i = 0; i < petals; i++) mid(g, S / 2, S / 2, (i / petals) * TAU + 0.2, () => draw(i));
    heart();
  };
  const petal = (g, len, wid, stops, veins, frill = 0) => {
    const f = g.createRadialGradient(0, 0, 0, 0, 0, len);
    stops.forEach(([k, c]) => f.addColorStop(k, c));
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(wid * 0.55, len * 0.12, wid * 1.25, len * 0.62, wid * 0.55, len * 0.96);
    g.quadraticCurveTo(wid * 0.2, len * (1.02 - frill), 0, len * (0.97 + frill));
    g.quadraticCurveTo(-wid * 0.3, len * (1.03 - frill), -wid * 0.6, len * 0.93);
    g.bezierCurveTo(-wid * 1.2, len * 0.58, -wid * 0.5, len * 0.12, 0, 0);
    g.fillStyle = f;
    g.fill();
    g.strokeStyle = veins;
    g.lineWidth = 1.2;
    for (let k = -3; k <= 3; k++) {
      g.beginPath();
      g.moveTo(0, len * 0.08);
      g.quadraticCurveTo(k * wid * 0.16, len * 0.5, k * wid * 0.24, len * (0.9 - Math.abs(k) * 0.03));
      g.stroke();
    }
    g.strokeStyle = 'rgba(0,0,0,.13)';
    g.stroke();
  };
  const wing = (g, base, edge, spots, body) => {
    // one side of a butterfly: root at the left edge, forewing up
    const draw = (path, light) => {
      g.save();
      path();
      const f = g.createRadialGradient(S * 0.05, S * 0.5, S * 0.04, S * 0.05, S * 0.5, S * 0.95);
      base.forEach(([k, c]) => f.addColorStop(k, c));
      g.fillStyle = f;
      g.fill();
      g.clip();
      g.lineWidth = S * 0.075;
      g.strokeStyle = edge;
      path();
      g.stroke();
      g.lineWidth = S * 0.008;
      for (let k = 0; k < 9; k++) {
        g.beginPath();
        g.moveTo(S * 0.04, S * 0.5);
        const a = lerp(-1.25, 1.3, k / 8);
        g.lineTo(S * 0.05 + Math.cos(a) * S, S * 0.5 + Math.sin(a) * S);
        g.stroke();
      }
      g.fillStyle = spots;
      for (let k = 0; k < 13; k++) {
        const a = lerp(-1.1, 1.25, k / 12), d = S * (a < 0.15 ? 0.84 + 0.06 * Math.sin(k) : 0.6);
        g.beginPath();
        g.arc(S * 0.05 + Math.cos(a) * d, S * 0.5 + Math.sin(a) * d, S * 0.013 * light, 0, TAU);
        g.fill();
      }
      g.restore();
    };
    draw(() => {
      g.beginPath();
      g.moveTo(S * 0.03, S * 0.52);
      g.bezierCurveTo(S * 0.2, S * 0.5, S * 0.72, S * 0.62, S * 0.7, S * 0.78);
      g.bezierCurveTo(S * 0.66, S * 0.97, S * 0.36, S * 1.0, S * 0.24, S * 0.86);
      g.bezierCurveTo(S * 0.13, S * 0.76, S * 0.06, S * 0.64, S * 0.03, S * 0.52);
    }, 1);
    draw(() => {
      g.beginPath();
      g.moveTo(S * 0.03, S * 0.5);
      g.bezierCurveTo(S * 0.2, S * 0.2, S * 0.62, S * 0.03, S * 0.94, S * 0.07);
      g.bezierCurveTo(S * 1.0, S * 0.2, S * 0.84, S * 0.42, S * 0.74, S * 0.56);
      g.bezierCurveTo(S * 0.5, S * 0.64, S * 0.2, S * 0.58, S * 0.03, S * 0.5);
    }, 1.3);
    g.fillStyle = body;
    g.beginPath();
    g.ellipse(S * 0.02, S * 0.52, S * 0.025, S * 0.2, 0, 0, TAU);
    g.fill();
  };
  return {
    canopy: (g) => cluster(g, 74, S * 0.23, S * 0.062, 96, 52, 27, 0.4),
    bush: (g) => cluster(g, 110, S * 0.15, S * 0.052, 104, 48, 25, 0.42),
    fern(g) {
      g.translate(S / 2, S);
      g.scale(1, -1);
      const H = S * 0.98;
      for (let i = 0; i < 46; i++) {
        const k = i / 45, y = H * (0.03 + 0.95 * k), len = S * 0.46 * Math.pow(Math.sin(Math.PI * (0.13 + 0.87 * k)), 0.8) * (1 - k * 0.25) + 4;
        for (const s of [-1, 1])
          mid(g, 0, y, s * (-1.32 + 0.45 * k), () => {
            // each pinna carries its own small teeth
            for (let q = 0; q < 15; q++)
              for (const w of [-1, 1])
                mid(g, 0, (len * q) / 15, w * -0.9, () => leaf(g, H * 0.02 * (1 - (q / 15) * 0.6) + 2, 4.6, 92 + 10 * k, 52, 25 + 9 * k + R(-2, 2), { veins: 1 }));
          });
      }
      g.strokeStyle = hsl(70, 35, 24);
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(0, H);
      g.stroke();
    },
    monstera(g) {
      g.translate(S / 2, S * 0.97);
      g.scale(1, -1);
      const L = S * 0.93, W = S * 0.47;
      const heart = () => {
        g.beginPath();
        g.moveTo(0, L * 0.14);
        g.bezierCurveTo(W * 0.3, -L * 0.04, W * 1.08, L * 0.1, W * 0.98, L * 0.42);
        g.bezierCurveTo(W * 0.86, L * 0.75, W * 0.3, L * 0.9, 0, L);
        g.bezierCurveTo(-W * 0.3, L * 0.9, -W * 0.86, L * 0.75, -W * 0.98, L * 0.42);
        g.bezierCurveTo(-W * 1.08, L * 0.1, -W * 0.3, -L * 0.04, 0, L * 0.14);
      };
      heart();
      const f = g.createLinearGradient(-W, 0, W, 0);
      f.addColorStop(0, hsl(112, 50, 23));
      f.addColorStop(0.5, hsl(106, 52, 30));
      f.addColorStop(0.505, hsl(112, 54, 21));
      f.addColorStop(1, hsl(116, 52, 19));
      g.fillStyle = f;
      g.fill();
      g.save();
      heart();
      g.clip();
      for (let i = 0; i < 8; i++) {
        const y = L * (0.16 + 0.1 * i);
        for (const s of [-1, 1]) {
          g.strokeStyle = hsl(98, 42, 42, 0.8);
          g.lineWidth = 4;
          g.beginPath();
          g.moveTo(0, y);
          g.quadraticCurveTo(s * W * 0.45, y + L * 0.05, s * W, y + L * 0.05 + i * 4);
          g.stroke();
        }
      }
      g.restore();
      g.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 6; i++) {
        const y = L * (0.23 + 0.105 * i);
        for (const s of [-1, 1]) {
          g.beginPath();
          g.moveTo(s * W * 0.42, y + L * 0.038);
          g.quadraticCurveTo(s * W * 0.8, y + L * 0.045, s * W * 1.2, y + L * 0.028);
          g.lineTo(s * W * 1.2, y + L * 0.085);
          g.quadraticCurveTo(s * W * 0.8, y + L * 0.075, s * W * 0.42, y + L * 0.038);
          g.fill();
          g.beginPath();
          g.ellipse(s * W * 0.2, y + L * 0.03, W * 0.07, L * 0.013, s * 0.3, 0, TAU);
          g.fill();
        }
      }
      g.globalCompositeOperation = 'source-over';
      g.strokeStyle = hsl(92, 44, 48);
      g.lineWidth = 6;
      g.beginPath();
      g.moveTo(0, -L * 0.03);
      g.lineTo(0, L * 0.98);
      g.stroke();
    },
    banana(g) {
      g.translate(S / 2, S);
      g.scale(1, -1);
      const L = S * 0.985, W = S * 0.49;
      const edge = (k) => W * Math.pow(Math.sin(Math.PI * Math.min(1, 0.1 + 0.9 * k)), 0.55);
      for (let i = 0; i < 230; i++) {
        const k = i / 230, w = edge(k);
        if (i % 23 === 7 || i % 37 === 19) continue; // the wind has torn it
        for (const s of [-1, 1]) {
          g.fillStyle = hsl(94 + 5 * Math.sin(i * 0.7), 50 + 6 * Math.sin(i), (s > 0 ? 31 : 25) + 2.6 * Math.sin(i * 2.1) + 5 * k);
          g.beginPath();
          g.moveTo(0, L * k);
          g.lineTo(s * w, L * k + w * 0.13);
          g.lineTo(s * w * (0.985), L * k + w * 0.13 + 5.5);
          g.lineTo(0, L * k + 5.5);
          g.fill();
        }
      }
      g.strokeStyle = hsl(76, 45, 52);
      g.lineWidth = 13;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(0, L * 0.97);
      g.stroke();
    },
    grass(g) {
      g.translate(0, S);
      g.scale(1, -1);
      for (let i = 0; i < 90; i++) {
        const x = S * R(0.24, 0.76), h = S * R(0.45, 0.97), lean = (x - S / 2) * R(0.4, 1.3) + S * R(-0.1, 0.1), w = R(5, 10), l = lerp(17, 38, i / 90);
        const f = g.createLinearGradient(0, 0, 0, h);
        f.addColorStop(0, hsl(88, 40, l * 0.55));
        f.addColorStop(1, hsl(80 + R(-8, 8), 52, l * 1.15));
        g.fillStyle = f;
        g.beginPath();
        g.moveTo(x - w / 2, 0);
        g.quadraticCurveTo(x - w / 2, h * 0.6, clamp(x + lean, 6, S - 6), h);
        g.quadraticCurveTo(x + w / 2, h * 0.55, x + w / 2, 0);
        g.fill();
      }
    },
    hibiscus(g) {
      flower(g, 5, () => petal(g, S * 0.47, S * 0.3, [[0, '#5b0418'], [0.2, '#c40f33'], [0.6, '#f0344c'], [1, '#ff7f78']], 'rgba(120,0,30,.35)', 0.03), () => {
        g.strokeStyle = '#ffd9a0';
        g.lineWidth = 9;
        g.beginPath();
        g.moveTo(S / 2, S / 2);
        g.lineTo(S * 0.64, S * 0.3);
        g.stroke();
        g.fillStyle = '#ffd23c';
        for (let i = 0; i < 26; i++) {
          g.beginPath();
          g.arc(S * lerp(0.57, 0.655, i / 26) + R(-9, 9), S * lerp(0.4, 0.28, i / 26) + R(-9, 9), 4.4, 0, TAU);
          g.fill();
        }
      });
    },
    plumeria(g) {
      flower(g, 5, () => petal(g, S * 0.46, S * 0.24, [[0, '#ff9d00'], [0.24, '#ffc62e'], [0.5, '#fff3c4'], [1, '#ffffff']], 'rgba(220,170,90,.18)'), () => {});
    },
    bougain(g) {
      cluster(g, 34, S * 0.17, S * 0.05, 104, 44, 22, 0.42);
      for (let i = 0; i < 64; i++) {
        const a = r() * TAU, d = Math.sqrt(r()) * S * 0.38, l = lerp(0.62, 1.1, i / 64);
        mid(g, S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d, r() * TAU, () => {
          for (let q = 0; q < 3; q++) mid(g, 0, 0, (q / 3) * TAU, () => leaf(g, S * 0.075, S * 0.044, 318 + R(-10, 14), 74, 46 * l, { veins: 3 }));
          g.fillStyle = '#fff6d8';
          g.beginPath();
          g.arc(0, 0, 3.5, 0, TAU);
          g.fill();
        });
      }
    },
    orchid(g) {
      flower(g, 5, (i) => petal(g, S * (i % 2 ? 0.46 : 0.42), S * (i % 2 ? 0.27 : 0.17), [[0, '#fff2a8'], [0.16, '#f6e9ff'], [0.5, '#b36be6'], [1, '#7a35c9']], 'rgba(90,20,140,.4)'), () => {
        g.fillStyle = '#5a1799';
        g.beginPath();
        g.ellipse(S / 2, S * 0.55, S * 0.06, S * 0.085, 0, 0, TAU);
        g.fill();
        g.fillStyle = '#ffd84a';
        g.beginPath();
        g.arc(S / 2, S * 0.5, S * 0.026, 0, TAU);
        g.fill();
      });
    },
    morpho: (g) => wing(g, [[0, '#0a2a66'], [0.25, '#1187e0'], [0.62, '#36c2ff'], [0.85, '#1560c8'], [1, '#06183f']], '#050b1c', '#e8f6ff', '#10131c'),
    monarch: (g) => wing(g, [[0, '#8a2b00'], [0.3, '#f07a10'], [0.7, '#ffa52e'], [1, '#d65a00']], '#150a05', '#fff7e8', '#120c08'),
    sulphur: (g) => wing(g, [[0, '#d99a00'], [0.35, '#ffe14d'], [0.8, '#fff48f'], [1, '#ffd21f']], '#7a4a08', '#c0661a', '#4a3512'),
    thatch(g) {
      for (let i = 0; i < 620; i++) {
        const x = r() * S, l = R(0.72, 0.99) * S, k = R(24, 58), y = 0;
        g.strokeStyle = hsl(R(34, 46), R(28, 46), k * lerp(0.65, 1.1, i / 620));
        g.lineWidth = R(2, 5);
        g.beginPath();
        g.moveTo(x, y);
        g.quadraticCurveTo(x + R(-6, 6), l * 0.6, x + R(-16, 16), l);
        g.stroke();
      }
    },
    stripe(g) {
      const f = g.createLinearGradient(0, 0, S, 0);
      f.addColorStop(0, hsl(92, 46, 25));
      f.addColorStop(0.46, hsl(94, 50, 33));
      f.addColorStop(0.5, hsl(86, 46, 41));
      f.addColorStop(0.54, hsl(96, 50, 27));
      f.addColorStop(1, hsl(98, 48, 21));
      g.fillStyle = f;
      g.fillRect(0, 0, S, S);
      g.globalAlpha = 0.16;
      for (let i = 0; i < 90; i++) {
        g.fillStyle = i % 2 ? '#eaf59a' : '#0c2406';
        g.fillRect(r() * S, 0, R(1, 4), S);
      }
    },
    vine(g) {
      for (const x of [0.22, 0.5, 0.78]) {
        g.strokeStyle = hsl(60, 25, 16);
        g.lineWidth = 6;
        g.beginPath();
        g.moveTo(S * x, 0);
        g.bezierCurveTo(S * (x + 0.05), S * 0.3, S * (x - 0.05), S * 0.6, S * x, S * 0.94);
        g.stroke();
        for (let i = 0; i < 24; i++) {
          const y = (i / 24) * S * 0.92 + 8;
          mid(g, S * x + R(-8, 8), y, (i % 2 ? 1 : -1) * R(0.5, 1.2), () => leaf(g, S * R(0.08, 0.13), S * 0.045, 102 + R(-8, 8), 50, R(18, 33), { veins: 4 }));
        }
      }
    },
  };
}

export function leafAtlas() {
  const S = 512, c = document.createElement('canvas');
  c.width = c.height = S * 4;
  const g = c.getContext('2d', { willReadFrequently: true }), paint = painters(S);
  for (const [name, k] of Object.entries(CELL)) {
    g.save();
    g.beginPath();
    g.rect((k % 4) * S, Math.floor(k / 4) * S, S, S);
    g.clip();
    g.translate((k % 4) * S, Math.floor(k / 4) * S);
    paint[name](g);
    g.restore();
  }
  // Give the empty parts each cell's own average colour, so edges stay clean when small.
  const img = g.getImageData(0, 0, S * 4, S * 4), d = img.data;
  for (let k = 0; k < 16; k++) {
    const x0 = (k % 4) * S, y0 = Math.floor(k / 4) * S, sum = [0, 0, 0, 0];
    for (let y = 0; y < S; y += 2)
      for (let x = 0; x < S; x += 2) {
        const p = ((y0 + y) * S * 4 + x0 + x) * 4;
        if (d[p + 3] > 200) for (let j = 0; j < 3; j++) sum[j] += d[p + j];
        if (d[p + 3] > 200) sum[3]++;
      }
    const avg = sum.slice(0, 3).map((s) => s / Math.max(1, sum[3]));
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const p = ((y0 + y) * S * 4 + x0 + x) * 4, a = d[p + 3] / 255;
        if (a < 0.98) for (let j = 0; j < 3; j++) d[p + j] = lerp(avg[j], d[p + j], a > 0.35 ? a : 0);
      }
  }
  const t = new THREE.DataTexture(new Uint8Array(d.buffer), S * 4, S * 4, THREE.RGBAFormat);
  // rows were drawn from the top; cellUv expects v to run up
  const row = S * 16, buf = new Uint8Array(d.length);
  for (let y = 0; y < S * 4; y++) buf.set(d.subarray(y * row, (y + 1) * row), (S * 4 - 1 - y) * row);
  t.image.data = buf;
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 1;
  t.needsUpdate = true;
  return t;
}
