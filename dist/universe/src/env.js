// Image-based lighting. Gold is almost entirely reflection, so the studio here
// matters more than any lamp: softboxes, strips and a window for the catchlight.
import * as THREE from '../vendor/three.module.min.js';

const W = 512, H = 256;

function equirect(radiance) {
  const data = new Float32Array(W * H * 4);
  const d = new THREE.Vector3();
  for (let y = 0; y < H; y++) {
    // matches three's equirect convention: v=1 is up
    const phi = ((y + 0.5) / H - 0.5) * Math.PI;
    for (let x = 0; x < W; x++) {
      const th = ((x + 0.5) / W - 0.5) * Math.PI * 2;
      d.set(Math.cos(phi) * Math.cos(th), Math.sin(phi), Math.cos(phi) * Math.sin(th));
      const c = radiance(d);
      const k = (y * W + x) * 4;
      data[k] = c[0];
      data[k + 1] = c[1];
      data[k + 2] = c[2];
      data[k + 3] = 1;
    }
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

const s01 = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Soft-edged rectangular light seen from the origin. */
function box(dir, up, w, h, color, soft = 0.12) {
  const n = new THREE.Vector3(...dir).normalize();
  const r = new THREE.Vector3(...up).cross(n).normalize();
  const u = n.clone().cross(r);
  return (d, out) => {
    const c = d.dot(n);
    if (c <= 0.05) return;
    const x = Math.abs(d.dot(r) / c), y = Math.abs(d.dot(u) / c);
    const k = (1 - s01(w - soft, w + soft, x)) * (1 - s01(h - soft, h + soft, y));
    if (k > 0) for (let i = 0; i < 3; i++) out[i] += color[i] * k;
  };
}

function rig(ambient, lights) {
  return equirect((d) => {
    const out = ambient(d);
    for (const l of lights) l(d, out);
    return out;
  });
}

export function buildEnvironments(renderer) {
  const pm = new THREE.PMREMGenerator(renderer);
  const studio = rig(
    (d) => {
      const up = d.y * 0.5 + 0.5;
      const warm = Math.pow(1 - up, 2.5) * 0.35;
      return [0.012 + 0.03 * up + warm * 0.5, 0.012 + 0.034 * up + warm * 0.26, 0.02 + 0.06 * up + warm * 0.08];
    },
    [
      box([-0.55, 0.75, 0.75], [0, 1, 0], 0.42, 0.3, [15, 13.2, 11]), // key window
      box([0.95, 0.25, 0.35], [0, 1, 0], 0.1, 0.9, [6.5, 5.0, 3.2], 0.06), // warm strip
      box([-1, -0.05, 0.1], [0, 1, 0], 0.09, 1.0, [1.7, 3.0, 6.2], 0.06), // cool strip
      box([0.35, 0.95, -0.45], [0, 0, 1], 0.7, 0.12, [6, 6.4, 7.5], 0.08), // top bar
      box([0.1, -0.9, 0.7], [0, 0, 1], 0.7, 0.16, [2.2, 1.15, 0.45], 0.2), // floor bounce
      box([0.85, -0.35, 0.7], [0, 1, 0], 0.05, 0.7, [2.2, 2.0, 1.8], 0.05), // front sliver
      box([-0.6, 0.2, -1], [0, 1, 0], 0.25, 0.8, [2.0, 3.0, 5.2], 0.2), // rim, behind
      box([0.8, 0.1, -1], [0, 1, 0], 0.2, 0.9, [5.0, 3.2, 1.5], 0.2),
    ],
  );
  const vortex = rig(
    (d) => {
      // near-black, with light only in long streaks: metal needs contrast
      const a = Math.atan2(d.y, d.x);
      const band = Math.pow(0.5 + 0.5 * Math.sin(a * 3 + d.z * 5), 4);
      const ahead = Math.pow(Math.max(0, -d.z), 8) * 0.9;
      return [0.008 + band * 0.05 + ahead * 0.9, 0.012 + band * 0.045 + ahead * 0.95, 0.035 + band * 0.1 + ahead * 1.2];
    },
    [
      box([0.9, 0.55, 0.55], [0, 0, 1], 0.07, 0.8, [9, 5.4, 2.2], 0.05),
      box([-0.95, 0.3, 0.5], [0, 0, 1], 0.06, 0.9, [1.0, 2.8, 8.5], 0.05),
      box([-0.35, -0.9, 0.65], [0, 0, 1], 0.1, 0.5, [5.5, 2.6, 0.8], 0.08),
      box([0.3, 0.9, 0.55], [1, 0, 0], 0.05, 0.5, [8, 6.0, 3.6], 0.04),
      box([0.6, -0.5, 0.9], [0, 1, 0], 0.03, 0.5, [1.0, 1.8, 3.6], 0.03),
      box([0.0, 0.2, -1], [0, 1, 0], 0.5, 0.5, [2.2, 2.4, 3.2], 0.4),
    ],
  );
  const out = {
    studio: pm.fromEquirectangular(studio).texture,
    vortex: pm.fromEquirectangular(vortex).texture,
  };
  studio.dispose();
  vortex.dispose();
  pm.dispose();
  return out;
}
