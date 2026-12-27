import * as THREE from '../../vendor/three.module.js';
import * as PIPE from '../gfx/pipeline.js';
import { Rng } from '../core/rng.js';
import { clamp, lerp, smoothstep, TAU } from '../core/math.js';

/* Fallback so a missing chunk never hard-crashes the module graph. */
const FX_DEPTH_GLSL = (PIPE && PIPE.FX_DEPTH_GLSL)
  ? PIPE.FX_DEPTH_GLSL
  : 'float softFade(float viewZ, float range){ return 1.0; }';

/* ================================================================== */
/*  Sprite atlas — 1024x1024, 4x4 cells (256px), sub-frames allowed.   */
/*  Smoke cells: rgb = lambert from left / top / right, a = density.   */
/*  Glow cells : rgb = emissive colour, a = coverage.                  */
/* ================================================================== */
const ATLAS_SIZE = 1024;
const GRID = 4;
const CELL = ATLAS_SIZE / GRID;

function hash2(x, y, s) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) * 2.3283064365386963e-10;
}
function vnoise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s);
  const c = hash2(xi, yi + 1, s), d = hash2(xi + 1, yi + 1, s);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}
function fbm(x, y, s, oct = 4) {
  let sum = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise(x * f, y * f, s + i * 131);
    norm += amp; amp *= 0.5; f *= 2.03;
  }
  return sum / norm;
}
function rect(col, row, sx = 0, sy = 0, sw = 1, sh = 1) {
  return [
    (col + sx) / GRID,
    1 - (row + sy + sh) / GRID,
    (col + sx + sw) / GRID,
    1 - (row + sy) / GRID
  ];
}
export const FR = {
  smoke0: rect(0, 0), smoke1: rect(1, 0), smoke2: rect(2, 0), smoke3: rect(3, 0),
  flame0: rect(0, 1), flame1: rect(1, 1), flame2: rect(2, 1), flame3: rect(3, 1),
  star: rect(0, 2), plume: rect(1, 2),
  spark: rect(2, 2, 0, 0, 0.5, 1), streak: rect(2, 2, 0.5, 0, 0.5, 1),
  bloodA: rect(3, 2, 0, 0, 0.5, 1), bloodB: rect(3, 2, 0.5, 0, 0.5, 1),
  bloodC: rect(0, 3, 0, 0, 0.5, 1), drop: rect(0, 3, 0.5, 0, 0.5, 1),
  dust: rect(1, 3, 0, 0, 0.5, 1), shard: rect(1, 3, 0.5, 0, 0.5, 1),
  crown: rect(2, 3, 0, 0, 0.5, 1), ember: rect(2, 3, 0.5, 0, 0.5, 1),
  glow: rect(3, 3)
};
const SMOKE_FRAMES = [FR.smoke0, FR.smoke1, FR.smoke2, FR.smoke3];
const FLAME_FRAMES = [FR.flame0, FR.flame1, FR.flame2, FR.flame3];
const BLOOD_FRAMES = [FR.bloodA, FR.bloodB, FR.bloodC];

/* three-directional lambert baked into rgb, used by every lit sprite */
function sphereLight(u, v, gain) {
  const nx = (u - 0.5) * 2, ny = (v - 0.5) * 2;
  const q = nx * nx + ny * ny;
  const nz = Math.sqrt(Math.max(0, 1 - q));
  const L = [[-0.62, 0.30, 0.72], [0.0, 0.88, 0.48], [0.62, 0.30, 0.72]];
  const out = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    let d = nx * L[k][0] + ny * L[k][1] + nz * L[k][2];
    if (d < 0) d = 0;
    out[k] = d * gain + 0.05;
  }
  return out;
}

export function bakeAtlas() {
  const S = ATLAS_SIZE;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(S, S);
  const D = img.data;
  const rng = new Rng(0x51ed270b);

  const put = (col, row, sx, sy, sw, sh, fn) => {
    const x0 = Math.round((col + sx) * CELL);
    const y0 = Math.round((row + sy) * CELL);
    const w = Math.max(1, Math.round(sw * CELL));
    const h = Math.max(1, Math.round(sh * CELL));
    for (let y = 0; y < h; y++) {
      const v = (y + 0.5) / h;
      for (let x = 0; x < w; x++) {
        const u = (x + 0.5) / w;
        const c = fn(u, v);
        const o = (((y0 + y) * S) + (x0 + x)) << 2;
        D[o] = c[0] * 255; D[o + 1] = c[1] * 255; D[o + 2] = c[2] * 255; D[o + 3] = c[3] * 255;
      }
    }
  };

  /* ---- 4 smoke puffs: real billow structure + baked directional light ---- */
  for (let i = 0; i < 4; i++) {
    const seed = 11 + i * 23;
    const N = CELL;
    const dens = new Float32Array(N * N);
    const nb = 11 + i * 2;
    const bs = [];
    for (let k = 0; k < nb; k++) {
      const a = rng.range(0, TAU);
      const rr = Math.pow(rng.next(), 0.55) * 0.26;
      bs.push({
        x: 0.5 + Math.cos(a) * rr,
        y: 0.5 + Math.sin(a) * rr,
        rad: 0.085 + rng.next() * 0.16,
        amp: 0.45 + rng.next() * 0.85
      });
    }
    for (let y = 0; y < N; y++) {
      const v = (y + 0.5) / N;
      for (let x = 0; x < N; x++) {
        const u = (x + 0.5) / N;
        let d = 0;
        for (let k = 0; k < nb; k++) {
          const b = bs[k];
          const dx = u - b.x, dy = v - b.y;
          const q = Math.sqrt(dx * dx + dy * dy) / b.rad;
          if (q < 1) { const t = 1 - q; d += b.amp * t * t; }
        }
        const n = fbm(u * 5.5, v * 5.5, seed, 4);
        d *= 0.40 + 1.15 * n;
        const rr = Math.sqrt((u - 0.5) * (u - 0.5) + (v - 0.5) * (v - 0.5)) * 2.0;
        d *= smoothstep(1.0, 0.42, rr);
        dens[y * N + x] = Math.min(1, d * 1.7);
      }
    }
    const L = [[-0.62, 0.30, 0.72], [0.0, 0.88, 0.48], [0.62, 0.30, 0.72]];
    const strength = 2.6;
    put(i, 0, 0, 0, 1, 1, (u, v) => {
      const x = Math.min(N - 1, (u * N) | 0);
      const y = Math.min(N - 1, (v * N) | 0);
      const idx = y * N + x;
      const xm = x > 0 ? idx - 1 : idx, xp = x < N - 1 ? idx + 1 : idx;
      const ym = y > 0 ? idx - N : idx, yp = y < N - 1 ? idx + N : idx;
      const gx = (dens[xp] - dens[xm]) * strength;
      const gy = (dens[yp] - dens[ym]) * strength;
      let nx = -gx, ny = -gy, nz = 1;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      nx *= inv; ny *= inv; nz *= inv;
      const d = dens[idx];
      const sh = 0.18 + 0.82 * Math.exp(-d * 1.35);
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < 3; k++) {
        const l = L[k];
        let lam = nx * l[0] + ny * l[1] + nz * l[2];
        if (lam < 0) lam = 0;
        const val = lam * sh + 0.045;
        if (k === 0) r = val; else if (k === 1) g = val; else b = val;
      }
      return [r, g, b, d];
    });
  }

  /* ---- 4 flame tongues ---- */
  for (let i = 0; i < 4; i++) {
    const seed = 101 + i * 37;
    const ph = rng.range(0, TAU);
    put(i, 1, 0, 0, 1, 1, (u, v) => {
      const wob = Math.sin(v * 8.0 + ph) * 0.05 + Math.sin(v * 17.0 + ph * 2.0) * 0.025;
      const cx = 0.5 + wob;
      const halfW = 0.40 * Math.pow(v, 0.62) * (0.72 + 0.28 * Math.sin(v * 11.0 + ph * 3.0));
      const d = Math.abs(u - cx);
      let a = smoothstep(halfW, halfW * 0.35, d);
      a *= smoothstep(0.0, 0.16, v);
      const n = fbm(u * 7.0, v * 7.0, seed, 3);
      a *= 0.55 + 0.85 * n;
      a = clamp(a, 0, 1);
      const t = smoothstep(0.0, 1.0, v);
      return [1.0, lerp(0.30, 0.92, t), lerp(0.05, 0.62, t), a];
    });
  }

  /* ---- muzzle flash star ---- */
  put(0, 2, 0, 0, 1, 1, (u, v) => {
    const dx = u - 0.5, dy = v - 0.5;
    const r = Math.sqrt(dx * dx + dy * dy) * 2;
    const ang = Math.atan2(dy, dx);
    const ray = Math.pow(Math.abs(Math.cos(ang * 3.5 + 0.3)), 22.0);
    const core = Math.exp(-r * r * 26.0);
    const halo = Math.exp(-r * r * 5.0) * 0.35;
    const spike = ray * Math.exp(-r * 2.2) * 0.9;
    let a = clamp(core + halo + spike, 0, 1);
    a *= smoothstep(1.0, 0.85, r);
    return [1.0, lerp(0.72, 1.0, core), lerp(0.35, 0.95, core), a];
  });

  /* ---- muzzle side plume ---- */
  put(1, 2, 0, 0, 1, 1, (u, v) => {
    const t = u;
    const cy = 0.5 + Math.sin(t * 9.0) * 0.03;
    const halfW = 0.34 * Math.pow(1.0 - t, 0.7) * (0.6 + 0.4 * Math.sin(t * 13.0));
    const d = Math.abs(v - cy);
    let a = smoothstep(halfW, halfW * 0.3, d);
    a *= smoothstep(0.0, 0.08, t) * smoothstep(1.0, 0.75, t);
    const n = fbm(u * 8, v * 8, 55, 3);
    a *= 0.5 + 0.9 * n;
    a = clamp(a, 0, 1);
    return [1.0, lerp(0.55, 0.95, 1 - t), lerp(0.18, 0.7, 1 - t), a];
  });

  /* ---- spark dot / streak ---- */
  put(2, 2, 0, 0, 0.5, 1, (u, v) => {
    const dx = (u - 0.5) * 2, dy = (v - 0.5) * 2;
    const r = Math.sqrt(dx * dx + dy * dy);
    const a = Math.exp(-r * r * 9.0) * smoothstep(1.0, 0.7, r);
    return [1, 0.92, 0.72, a];
  });
  put(2, 2, 0.5, 0, 0.5, 1, (u, v) => {
    const dx = (u - 0.5) * 2, dy = (v - 0.5) * 2;
    const a = Math.exp(-(dx * dx * 2.0 + dy * dy * 26.0)) * smoothstep(1.0, 0.6, Math.abs(dx));
    return [1, 0.9, 0.65, a];
  });

  /* ---- blood splats / droplet cluster (lit) ---- */
  const bloodSplat = (seed, drops) => (u, v) => {
    const dx = u - 0.5, dy = v - 0.5;
    const r = Math.sqrt(dx * dx + dy * dy) * 2;
    const ang = Math.atan2(dy, dx);
    const n = fbm(u * 6, v * 6, seed, 4);
    const edge = 0.42 + 0.30 * n + 0.10 * Math.sin(ang * 5 + seed);
    let a = smoothstep(edge, edge * 0.55, r);
    for (let k = 0; k < drops; k++) {
      const a2 = hash2(k, seed, 7) * TAU;
      const rr = 0.45 + hash2(k, seed, 13) * 0.5;
      const cx = 0.5 + Math.cos(a2) * rr * 0.5;
      const cy = 0.5 + Math.sin(a2) * rr * 0.5;
      const rad = 0.02 + hash2(k, seed, 29) * 0.05;
      const d2 = Math.sqrt((u - cx) * (u - cx) + (v - cy) * (v - cy));
      a = Math.max(a, smoothstep(rad, rad * 0.4, d2));
    }
    a *= 0.75 + 0.35 * n;
    a = clamp(a, 0, 1);
    const l = sphereLight(u, v, 0.85);
    return [l[0], l[1], l[2], a];
  };
  put(3, 2, 0, 0, 0.5, 1, bloodSplat(201, 7));
  put(3, 2, 0.5, 0, 0.5, 1, bloodSplat(263, 10));
  put(0, 3, 0, 0, 0.5, 1, bloodSplat(307, 5));
  put(0, 3, 0.5, 0, 0.5, 1, (u, v) => {
    let a = 0;
    for (let k = 0; k < 9; k++) {
      const cx = 0.18 + hash2(k, 91, 3) * 0.64;
      const cy = 0.18 + hash2(k, 91, 5) * 0.64;
      const rad = 0.035 + hash2(k, 91, 7) * 0.075;
      const d = Math.sqrt((u - cx) * (u - cx) + (v - cy) * (v - cy));
      a = Math.max(a, smoothstep(rad, rad * 0.35, d));
    }
    const l = sphereLight(u, v, 0.9);
    return [l[0], l[1], l[2], a];
  });

  /* ---- dust (lit) ---- */
  put(1, 3, 0, 0, 0.5, 1, (u, v) => {
    const dx = u - 0.5, dy = v - 0.5;
    const r = Math.sqrt(dx * dx + dy * dy) * 2;
    const n = fbm(u * 7, v * 7, 401, 4);
    let a = smoothstep(1.0, 0.15, r) * (0.35 + 0.9 * n);
    a = clamp(a, 0, 1);
    const l = sphereLight(u, v, 0.8);
    return [l[0], l[1], l[2], a];
  });

  /* ---- shard (lit) ---- */
  put(1, 3, 0.5, 0, 0.5, 1, (u, v) => {
    const dx = u - 0.5, dy = v - 0.5;
    const ang = Math.atan2(dy, dx);
    const r = Math.sqrt(dx * dx + dy * dy) * 2;
    const edge = 0.55 + 0.35 * Math.sin(ang * 3.0 + 1.2) + 0.15 * Math.sin(ang * 7.0);
    let a = smoothstep(edge, edge * 0.82, r);
    a *= 0.7 + 0.5 * fbm(u * 9, v * 9, 433, 2);
    a = clamp(a, 0, 1);
    const l = sphereLight(u, v, 1.0);
    return [l[0], l[1], l[2], a];
  });

  /* ---- water splash crown (lit) ---- */
  put(2, 3, 0, 0, 0.5, 1, (u, v) => {
    const dx = (u - 0.5) * 2, dy = (v - 0.5) * 2;
    const r = Math.sqrt(dx * dx + dy * dy);
    const ang = Math.atan2(dy, dx);
    const spikes = 0.5 + 0.5 * Math.sin(ang * 9.0 + 0.7);
    const ring = Math.exp(-Math.pow((r - 0.55) * 5.5, 2));
    const jets = Math.pow(Math.max(0, Math.sin(ang * 9.0 + 0.7)), 6.0) * smoothstep(0.95, 0.2, r) * 0.8;
    let a = clamp(ring * (0.5 + 0.7 * spikes) + jets, 0, 1);
    a *= smoothstep(1.0, 0.85, r);
    const l = sphereLight(u, v, 0.9);
    return [l[0], l[1], l[2], a];
  });

  /* ---- ember (glow) ---- */
  put(2, 3, 0.5, 0, 0.5, 1, (u, v) => {
    const dx = (u - 0.5) * 2, dy = (v - 0.5) * 2;
    const r = Math.sqrt(dx * dx + dy * dy);
    const core = Math.exp(-r * r * 40.0);
    const halo = Math.exp(-r * r * 7.0) * 0.45;
    const a = clamp(core + halo, 0, 1) * smoothstep(1.0, 0.8, r);
    return [1.0, lerp(0.35, 0.95, core), lerp(0.06, 0.55, core), a];
  });

  /* ---- soft round glow (glow) ---- */
  put(3, 3, 0, 0, 1, 1, (u, v) => {
    const dx = (u - 0.5) * 2, dy = (v - 0.5) * 2;
    const r = Math.sqrt(dx * dx + dy * dy);
    const a = Math.exp(-r * r * 4.5) * smoothstep(1.0, 0.75, r);
    return [1, 1, 1, a];
  });

  ctx.putImageData(img, 0, 0);
  const texture = new THREE.CanvasTexture(cv);
  texture.colorSpace = THREE.NoColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return { texture, frames: FR, canvas: cv };
}

/* ================================================================== */
/*  Shaders                                                           */
/* ================================================================== */
export const FX_VERT = /* glsl */`
in vec3 iPos;
in vec3 iVel;
in vec2 iSize;
in float iRot;
in vec3 iColor;
in float iAlpha;
in vec4 iFrame;
in float iSoft;
in float iFire;
uniform float uTime;
out vec2 vUv;
out vec3 vColor;
out float vAlpha;
out float vFxViewZ;
out float vSoft;
out float vFire;
out vec3 vWorld;
void main() {
  vUv = mix(iFrame.xy, iFrame.zw, uv);
  vColor = iColor;
  vAlpha = iAlpha;
  vSoft = iSoft;
  vFire = iFire;
  vec3 toCam = cameraPosition - iPos;
  float dist = length(toCam);
  toCam /= max(dist, 1e-4);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float sp = length(iVel);
  vec3 dir = iVel / max(sp, 1e-4);
  vec3 side = cross(dir, toCam);
  float sl = length(side);
  side = sl > 1e-4 ? side / sl : right;
  vec3 up2 = cross(side, dir);
  float st = iSize.y * clamp(sp * 0.035, 0.0, 1.0);
  vec3 bx = mix(right, side, st);
  vec3 by = mix(up, up2, st);
  float c = cos(iRot), s = sin(iRot);
  vec2 q = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
  float sy = 1.0 + st * 3.0;
  vec3 wp = iPos + bx * (q.x * iSize.x) + by * (q.y * iSize.x * sy);
  vWorld = wp;
  vec4 mv = viewMatrix * vec4(wp, 1.0);
  vFxViewZ = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

export const FX_FRAG_SMOKE = /* glsl */`
in vec2 vUv;
in vec3 vColor;
in float vAlpha;
in float vFxViewZ;
in float vSoft;
in float vFire;
in vec3 vWorld;
uniform sampler2D uAtlas;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform vec3 uFireColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uTime;
` + FX_DEPTH_GLSL + /* glsl */`
out vec4 outColor;
void main() {
  vec4 t = texture(uAtlas, vUv);
  float dens = t.a;
  if (dens < 0.004) discard;
  vec3 w = vec3(
    clamp(-uSunDir.x, 0.0, 1.0),
    clamp(uSunDir.y, 0.0, 1.0),
    clamp(uSunDir.x, 0.0, 1.0));
  w = normalize(w + vec3(1e-3));
  float lam = dot(t.rgb, w) * 0.9 + 0.12;
  vec3 lit = uAmbient + uSunColor * lam;
  float under = vFire * (0.22 + 0.78 * pow(1.0 - vUv.y, 1.7));
  lit += uFireColor * under;
  vec3 col = lit * vColor;
  float a = dens * vAlpha;
  vec3 pre = col * a;
  float fog = 1.0 - exp(-uFogDensity * vFxViewZ);
  pre = mix(pre, uFogColor * a, fog);
  float sf = softFade(vFxViewZ, vSoft);
  pre *= sf;
  a *= sf;
  outColor = vec4(pre, a);
}
`;

export const FX_FRAG_GLOW = /* glsl */`
in vec2 vUv;
in vec3 vColor;
in float vAlpha;
in float vFxViewZ;
in float vSoft;
in float vFire;
in vec3 vWorld;
uniform sampler2D uAtlas;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uTime;
` + FX_DEPTH_GLSL + /* glsl */`
out vec4 outColor;
void main() {
  vec4 t = texture(uAtlas, vUv);
  float a = t.a * vAlpha;
  if (a < 0.003) discard;
  vec3 col = t.rgb * vColor * a;
  col *= exp(-uFogDensity * vFxViewZ);
  float sf = softFade(vFxViewZ, vSoft);
  col *= sf;
  outColor = vec4(col, 0.0);
}
`;

export function makeFXMaterial(G, atlas, mode, shared) {
  const src = shared || (G.gfx && G.gfx.fxUniforms) || {};
  const uniforms = Object.assign({}, src);
  if (!uniforms.uAtlas) uniforms.uAtlas = { value: atlas.texture };
  if (!uniforms.uTime) uniforms.uTime = { value: 0 };
  if (!uniforms.uFogColor) uniforms.uFogColor = { value: new THREE.Color(0.055, 0.066, 0.088) };
  if (!uniforms.uFogDensity) uniforms.uFogDensity = { value: 0.014 };
  if (!uniforms.uSunDir) uniforms.uSunDir = { value: new THREE.Vector3(0.16, 0.20, -0.97).normalize() };
  if (!uniforms.uSunColor) uniforms.uSunColor = { value: new THREE.Color(1.55, 0.82, 0.42) };
  if (!uniforms.uAmbient) uniforms.uAmbient = { value: new THREE.Color(0.085, 0.105, 0.155) };
  if (!uniforms.uFireColor) uniforms.uFireColor = { value: new THREE.Color(1.0, 0.40, 0.11) };
  const glow = mode === 'glow';
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: FX_VERT,
    fragmentShader: glow ? FX_FRAG_GLOW : FX_FRAG_SMOKE,
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: glow ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: glow ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor
  });
  mat.name = 'fx-' + mode;
  return mat;
}

/* ================================================================== */
/*  Particle kinds                                                    */
/* ================================================================== */
export const KIND = {
  SMOKE: 0, DUST: 1, GLOW: 2, SPARK: 3, BLOOD: 4,
  EMBER: 5, ACID: 6, TRACER: 7, FLAME: 8, MIST: 9
};

const WHITE = [1, 1, 1];

/* ================================================================== */
/*  One instanced-quad draw call per blend mode.                      */
/* ================================================================== */
export class ParticleSystem {
  constructor(G, opts) {
    const cap = opts.capacity;
    this.G = G;
    this.cap = cap;
    this.mode = opts.mode;
    this.count = 0;
    this.time = 0;
    this.seedCounter = 1;
    const F = (n) => new Float32Array(n);
    this.px = F(cap); this.py = F(cap); this.pz = F(cap);
    this.vx = F(cap); this.vy = F(cap); this.vz = F(cap);
    this.size0 = F(cap); this.size1 = F(cap); this.size = F(cap);
    this.rot = F(cap); this.rotV = F(cap);
    this.col0 = F(cap * 3); this.col1 = F(cap * 3); this.col = F(cap * 3);
    this.alpha0 = F(cap); this.alpha = F(cap);
    this.frame = F(cap * 4);
    this.soft = F(cap); this.fire = F(cap); this.stretch = F(cap);
    this.life = F(cap); this.maxLife = F(cap);
    this.drag = F(cap); this.grav = F(cap * 3);
    this.kind = F(cap); this.seed = F(cap);
    this.aIn = F(cap); this.aOut = F(cap);
    this.bounces = F(cap); this.turb = F(cap);
    this.order = new Uint32Array(cap);
    this.inv = new Int32Array(cap).fill(-1);
    this.key = F(cap);
    this._land = { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, vx: 0, vy: 0, vz: 0, kind: 0, size: 0, r: 0, g: 0, b: 0 };

    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    geo.setAttribute('uv', base.attributes.uv);
    geo.instanceCount = 0;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const mk = (name, itemSize) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * itemSize), itemSize);
      a.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(name, a);
      return a;
    };
    this.aPos = mk('iPos', 3);
    this.aVel = mk('iVel', 3);
    this.aSize = mk('iSize', 2);
    this.aRot = mk('iRot', 1);
    this.aColor = mk('iColor', 3);
    this.aAlpha = mk('iAlpha', 1);
    this.aFrame = mk('iFrame', 4);
    this.aSoft = mk('iSoft', 1);
    this.aFire = mk('iFire', 1);

    this.material = makeFXMaterial(G, opts.atlas, opts.mode, opts.shared);
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.layers.set(1);
    this.mesh.renderOrder = opts.renderOrder || 20;
    this.mesh.name = 'fx-' + opts.mode;
    this.geo = geo;
    this._fwd = new THREE.Vector3();
    this._cam = new THREE.Vector3();
  }

  spawn(o) {
    const i = this.count;
    if (i >= this.cap) return -1;
    this.order[i] = i; this.inv[i] = i;
    this.count = i + 1;
    const i3 = i * 3, i4 = i * 4;
    this.px[i] = o.x || 0; this.py[i] = o.y || 0; this.pz[i] = o.z || 0;
    this.vx[i] = o.vx || 0; this.vy[i] = o.vy || 0; this.vz[i] = o.vz || 0;
    const s = o.size !== undefined ? o.size : 0.5;
    this.size0[i] = s;
    this.size1[i] = o.size1 !== undefined ? o.size1 : s;
    this.size[i] = s;
    this.rot[i] = o.rot || 0;
    this.rotV[i] = o.rotV || 0;
    const c = o.color || WHITE;
    this.col0[i3] = c[0]; this.col0[i3 + 1] = c[1]; this.col0[i3 + 2] = c[2];
    const c1 = o.color1 || c;
    this.col1[i3] = c1[0]; this.col1[i3 + 1] = c1[1]; this.col1[i3 + 2] = c1[2];
    this.col[i3] = c[0]; this.col[i3 + 1] = c[1]; this.col[i3 + 2] = c[2];
    this.alpha0[i] = o.alpha !== undefined ? o.alpha : 1;
    this.alpha[i] = this.alpha0[i];
    const fr = o.frame || FR.glow;
    this.frame[i4] = fr[0]; this.frame[i4 + 1] = fr[1]; this.frame[i4 + 2] = fr[2]; this.frame[i4 + 3] = fr[3];
    this.soft[i] = o.soft !== undefined ? o.soft : 0.6;
    this.fire[i] = o.fire || 0;
    this.stretch[i] = o.stretch || 0;
    this.life[i] = 0;
    this.maxLife[i] = o.life !== undefined ? o.life : 1;
    this.drag[i] = o.drag !== undefined ? o.drag : 0;
    this.grav[i3] = o.gx || 0;
    this.grav[i3 + 1] = o.gy !== undefined ? o.gy : 0;
    this.grav[i3 + 2] = o.gz || 0;
    this.kind[i] = o.kind !== undefined ? o.kind : KIND.SMOKE;
    this.seed[i] = (this.seedCounter++ * 0.6180339887498949) % 1;
    this.aIn[i] = o.aIn !== undefined ? o.aIn : 0.08;
    this.aOut[i] = o.aOut !== undefined ? o.aOut : 0.6;
    this.bounces[i] = 0;
    this.turb[i] = o.turb || 0;
    return i;
  }

  _kill(i, n) {
    const s = n - 1;
    const ord = this.order, inv = this.inv;
    const ol = inv[i];
    const other = ord[s];
    ord[ol] = other; inv[other] = ol;
    if (i !== s) {
      const i3 = i * 3, s3 = s * 3, i4 = i * 4, s4 = s * 4;
      this.px[i] = this.px[s]; this.py[i] = this.py[s]; this.pz[i] = this.pz[s];
      this.vx[i] = this.vx[s]; this.vy[i] = this.vy[s]; this.vz[i] = this.vz[s];
      this.size0[i] = this.size0[s]; this.size1[i] = this.size1[s]; this.size[i] = this.size[s];
      this.rot[i] = this.rot[s]; this.rotV[i] = this.rotV[s];
      this.col0[i3] = this.col0[s3]; this.col0[i3 + 1] = this.col0[s3 + 1]; this.col0[i3 + 2] = this.col0[s3 + 2];
      this.col1[i3] = this.col1[s3]; this.col1[i3 + 1] = this.col1[s3 + 1]; this.col1[i3 + 2] = this.col1[s3 + 2];
      this.col[i3] = this.col[s3]; this.col[i3 + 1] = this.col[s3 + 1]; this.col[i3 + 2] = this.col[s3 + 2];
      this.alpha0[i] = this.alpha0[s]; this.alpha[i] = this.alpha[s];
      this.frame[i4] = this.frame[s4]; this.frame[i4 + 1] = this.frame[s4 + 1];
      this.frame[i4 + 2] = this.frame[s4 + 2]; this.frame[i4 + 3] = this.frame[s4 + 3];
      this.soft[i] = this.soft[s]; this.fire[i] = this.fire[s]; this.stretch[i] = this.stretch[s];
      this.life[i] = this.life[s]; this.maxLife[i] = this.maxLife[s];
      this.drag[i] = this.drag[s];
      this.grav[i3] = this.grav[s3]; this.grav[i3 + 1] = this.grav[s3 + 1]; this.grav[i3 + 2] = this.grav[s3 + 2];
      this.kind[i] = this.kind[s]; this.seed[i] = this.seed[s];
      this.aIn[i] = this.aIn[s]; this.aOut[i] = this.aOut[s];
      this.bounces[i] = this.bounces[s]; this.turb[i] = this.turb[s];
      const ps = inv[s];
      ord[ps] = i; inv[i] = ps;
    }
    inv[s] = -1;
    this.count = s;
  }

  update(dt, hooks) {
    this.time += dt;
    const time = this.time;
    const phys = hooks && hooks.physics;
    const onLand = hooks && hooks.onLand;
    const L = this._land;
    let n = this.count;
    for (let i = 0; i < n; i++) {
      let l = this.life[i] + dt;
      const ml = this.maxLife[i];
      if (l >= ml) { this._kill(i, n); i--; n--; continue; }
      this.life[i] = l;
      const t = l / ml;
      const k = this.kind[i];
      const i3 = i * 3;
      let vx = this.vx[i], vy = this.vy[i], vz = this.vz[i];
      let ax = this.grav[i3], ay = this.grav[i3 + 1], az = this.grav[i3 + 2];
      const tb = this.turb[i];
      if (tb !== 0) {
        const s = this.seed[i];
        ax += Math.sin(time * 3.1 + s * 12.9 + this.py[i] * 0.8) * tb;
        ay += Math.sin(time * 2.3 + s * 7.7 + this.px[i] * 0.6) * tb * 0.55;
        az += Math.cos(time * 2.7 + s * 5.3 + this.pz[i] * 0.7) * tb;
      }
      const dr = Math.exp(-this.drag[i] * dt);
      vx = vx * dr + ax * dt;
      vy = vy * dr + ay * dt;
      vz = vz * dr + az * dt;
      let px = this.px[i] + vx * dt;
      let py = this.py[i] + vy * dt;
      let pz = this.pz[i] + vz * dt;
      let dead = false;

      if (k === KIND.SPARK) {
        if (vy < 0 && phys) {
          const gy = phys.supportY(px, pz, py + 0.03, 0.04);
          if (py <= gy) {
            py = gy + 0.004;
            vy = -vy * 0.42;
            vx *= 0.62; vz *= 0.62;
            this.bounces[i]++;
            if (this.bounces[i] > 2 || Math.abs(vy) < 0.9) {
              if (onLand) {
                L.x = px; L.y = py; L.z = pz; L.nx = 0; L.ny = 1; L.nz = 0;
                L.vx = vx; L.vy = vy; L.vz = vz; L.kind = k; L.size = this.size[i];
                L.r = this.col[i3]; L.g = this.col[i3 + 1]; L.b = this.col[i3 + 2];
                onLand(L);
              }
              dead = true;
            }
          }
        }
        if (!dead && phys) {
          const sx = vx * dt, sy = vy * dt, sz = vz * dt;
          const len = Math.sqrt(sx * sx + sy * sy + sz * sz);
          if (len > 1e-5) {
            const inv = 1 / len;
            const hit = phys.raycast(this.px[i], this.py[i], this.pz[i], sx * inv, sy * inv, sz * inv, len);
            if (hit) {
              const d = vx * hit.nx + vy * hit.ny + vz * hit.nz;
              vx -= 2 * d * hit.nx; vy -= 2 * d * hit.ny; vz -= 2 * d * hit.nz;
              vx *= 0.45; vy *= 0.45; vz *= 0.45;
              px = hit.x + hit.nx * 0.012; py = hit.y + hit.ny * 0.012; pz = hit.z + hit.nz * 0.012;
              this.bounces[i]++;
              if (this.bounces[i] > 3) dead = true;
            }
          }
        }
      } else if (k === KIND.BLOOD || k === KIND.ACID) {
        if (vy < 0 && phys) {
          const gy = phys.supportY(px, pz, py + 0.02, 0.03);
          if (py <= gy) {
            py = gy;
            if (onLand) {
              L.x = px; L.y = py; L.z = pz; L.nx = 0; L.ny = 1; L.nz = 0;
              L.vx = vx; L.vy = vy; L.vz = vz; L.kind = k; L.size = this.size[i];
              L.r = this.col[i3]; L.g = this.col[i3 + 1]; L.b = this.col[i3 + 2];
              onLand(L);
            }
            dead = true;
          }
        }
      }

      if (dead) { this._kill(i, n); i--; n--; continue; }

      this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;
      this.px[i] = px; this.py[i] = py; this.pz[i] = pz;
      this.rot[i] += this.rotV[i] * dt;

      const st = t * t * (3 - 2 * t);
      this.size[i] = lerp(this.size0[i], this.size1[i], st);
      const c3 = i3;
      this.col[c3] = lerp(this.col0[c3], this.col1[c3], t);
      this.col[c3 + 1] = lerp(this.col0[c3 + 1], this.col1[c3 + 1], t);
      this.col[c3 + 2] = lerp(this.col0[c3 + 2], this.col1[c3 + 2], t);
      const aIn = this.aIn[i], aOut = this.aOut[i];
      let a = this.alpha0[i];
      if (aIn > 0) a *= smoothstep(0, aIn, t);
      if (aOut > 0) a *= 1 - smoothstep(1 - aOut, 1, t);
      this.alpha[i] = a;
    }
    this._upload();
  }

  _upload() {
    const n = this.count;
    const geo = this.geo;
    geo.instanceCount = n;
    if (n === 0) return;
    const G = this.G;
    const cam = G.camera.position;
    const q = G.camera.quaternion;
    const fwd = this._fwd.set(0, 0, -1).applyQuaternion(q);
    const ord = this.order, key = this.key;
    if (this.mode === 'smoke') {
      for (let i = 0; i < n; i++) {
        key[i] = (this.px[i] - cam.x) * fwd.x + (this.py[i] - cam.y) * fwd.y + (this.pz[i] - cam.z) * fwd.z;
      }
      for (let i = 1; i < n; i++) {
        const o = ord[i];
        const k = key[o];
        let j = i - 1;
        while (j >= 0 && key[ord[j]] < k) { ord[j + 1] = ord[j]; j--; }
        ord[j + 1] = o;
      }
    }
    const pA = this.aPos.array, vA = this.aVel.array, sA = this.aSize.array;
    const rA = this.aRot.array, cA = this.aColor.array, aA = this.aAlpha.array;
    const fA = this.aFrame.array, soA = this.aSoft.array, fiA = this.aFire.array;
    for (let j = 0; j < n; j++) {
      const i = ord[j];
      const j3 = j * 3, j4 = j * 4, j2 = j * 2, i3 = i * 3, i4 = i * 4;
      pA[j3] = this.px[i]; pA[j3 + 1] = this.py[i]; pA[j3 + 2] = this.pz[i];
      vA[j3] = this.vx[i]; vA[j3 + 1] = this.vy[i]; vA[j3 + 2] = this.vz[i];
      sA[j2] = this.size[i]; sA[j2 + 1] = this.stretch[i];
      rA[j] = this.rot[i];
      cA[j3] = this.col[i3]; cA[j3 + 1] = this.col[i3 + 1]; cA[j3 + 2] = this.col[i3 + 2];
      aA[j] = this.alpha[i];
      fA[j4] = this.frame[i4]; fA[j4 + 1] = this.frame[i4 + 1];
      fA[j4 + 2] = this.frame[i4 + 2]; fA[j4 + 3] = this.frame[i4 + 3];
      soA[j] = this.soft[i];
      fiA[j] = this.fire[i];
    }
    const up = (attr) => {
      if (attr.clearUpdateRanges) { attr.clearUpdateRanges(); attr.addUpdateRange(0, n * attr.itemSize); }
      attr.needsUpdate = true;
    };
    up(this.aPos); up(this.aVel); up(this.aSize); up(this.aRot);
    up(this.aColor); up(this.aAlpha); up(this.aFrame); up(this.aSoft); up(this.aFire);
  }

  dispose() {
    this.geo.dispose();
    this.material.dispose();
  }
}

export { SMOKE_FRAMES, FLAME_FRAMES, BLOOD_FRAMES };
