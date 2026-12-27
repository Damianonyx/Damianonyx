// loads.js: small brood shapes that are carried around, 1 unit = 1 mm
import * as THREE from 'three';
// a body of revolution along Y, bent into a gentle C
function bent(rAt, half, bend, rings = 40, seg = 20) {
  const p = [], uv = [], I = []; for (let i = 0; i <= rings; i++) { const v = i / rings, y = (v * 2 - 1) * half, r = rAt(v), a = y / half * bend, R = half / Math.max(bend, 1e-3); for (let j = 0; j <= seg; j++) { const q = j / seg * Math.PI * 2, x = Math.cos(q) * r, z = Math.sin(q) * r; p.push(R - Math.cos(a) * (R - x), Math.sin(a) * (R - x), z); uv.push(j / seg, v); } }
  for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) { const a = i * (seg + 1) + j, b = a + 1, c = a + seg + 1, d = c + 1; I.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(I); g.computeVertexNormals(); return g;
}
export const larvaGeometry = (rings = 78, seg = 20) => bent((v) => { const e = Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(v * 2 - 1), 2.6))), w = 0.44 + 0.38 * v; return Math.max(0.01, e * w * (1 + 0.055 * Math.sin(v * 82))); }, 1.9, 0.75, rings, seg);
export const cocoonGeometry = () => bent((v) => Math.max(0.01, 0.86 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(v * 2 - 1), 2.5)), 0.5)), 2.0, 0.12);
