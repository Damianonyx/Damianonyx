import * as THREE from 'three';

function emptyVol() {
  const t = new THREE.Data3DTexture(new Uint16Array(4), 1, 1, 1);
  t.format = THREE.RGBAFormat;
  t.type = THREE.HalfFloatType;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

export const U = {
  uTime: { value: 0 },
  uCam: { value: new THREE.Vector3(0, 1.58, 28) },
  uRes: { value: new THREE.Vector2(1920, 1080) },
  tVol0: { value: emptyVol() },
  tVolX: { value: emptyVol() },
  tVolY: { value: emptyVol() },
  tVolZ: { value: emptyVol() },
  uVolMin: { value: new THREE.Vector3(-24, -4, -34) },
  uVolSize: { value: new THREE.Vector3(104, 22, 70) },
  tAlbedo: { value: null },
  tNormal: { value: null },
  tAtlas: { value: null },
  tNoise: { value: null },
  uFlick: { value: new Float32Array([1, 1, 1, 1, 1, 1, 1, 1]) },
  uKeyPos: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0)) },
  uKeyCol: { value: Array.from({ length: 8 }, () => new THREE.Vector3(0, 0, 0)) },
  uFogCol: { value: new THREE.Vector3(0.010, 0.009, 0.018) },
  uFogDen: { value: 0.018 },
  uMirror: { value: 0 },
};

export const uniforms = (extra = {}) => ({ ...U, ...extra });

// 64^3 tiling RGBA8 noise: r coarse fbm, g fine fbm, b inverted Worley, a white.
export function buildNoise() {
  const N = 64;
  const data = new Uint8Array(N * N * N * 4);

  function ihash(x, y, z, s) {
    let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) +
      Math.imul(z, 1274126177) + Math.imul(s, 1442695041)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    n = n ^ (n >>> 16);
    return (n >>> 0) / 4294967296;
  }

  function lattice(P, seed) {
    const a = new Float32Array(P * P * P);
    let i = 0;
    for (let z = 0; z < P; z++) for (let y = 0; y < P; y++) for (let x = 0; x < P; x++) {
      a[i++] = ihash(x, y, z, seed);
    }
    return a;
  }

  const rP = [4, 8, 16], rL = [lattice(4, 11), lattice(8, 23), lattice(16, 37)];
  const gP = [8, 16, 32], gL = [lattice(8, 51), lattice(16, 67), lattice(32, 83)];

  const C = 8, CS = N / C;
  const feat = new Float32Array(C * C * C * 3);
  for (let z = 0; z < C; z++) for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
    const i = ((z * C + y) * C + x) * 3;
    feat[i] = 0.15 + 0.7 * ihash(x, y, z, 101);
    feat[i + 1] = 0.15 + 0.7 * ihash(x, y, z, 103);
    feat[i + 2] = 0.15 + 0.7 * ihash(x, y, z, 107);
  }

  function sample(a, P, x, y, z) {
    let x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
    const fx = x - x0, fy = y - y0, fz = z - z0;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
    const x1 = (x0 + 1) % P, y1 = (y0 + 1) % P, z1 = (z0 + 1) % P;
    x0 %= P; y0 %= P; z0 %= P;
    const s = P * P;
    const i000 = z0 * s + y0 * P + x0, i100 = z0 * s + y0 * P + x1;
    const i010 = z0 * s + y1 * P + x0, i110 = z0 * s + y1 * P + x1;
    const i001 = z1 * s + y0 * P + x0, i101 = z1 * s + y0 * P + x1;
    const i011 = z1 * s + y1 * P + x0, i111 = z1 * s + y1 * P + x1;
    const c00 = a[i000] + (a[i100] - a[i000]) * ux;
    const c10 = a[i010] + (a[i110] - a[i010]) * ux;
    const c01 = a[i001] + (a[i101] - a[i001]) * ux;
    const c11 = a[i011] + (a[i111] - a[i011]) * ux;
    const c0 = c00 + (c10 - c00) * uy;
    const c1 = c01 + (c11 - c01) * uy;
    return c0 + (c1 - c0) * uz;
  }

  let idx = 0;
  for (let z = 0; z < N; z++) {
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        let r = 0, amp = 0.5, norm = 0;
        for (let o = 0; o < 3; o++) {
          const P = rP[o];
          r += amp * sample(rL[o], P, x * P / N, y * P / N, z * P / N);
          norm += amp; amp *= 0.5;
        }
        r /= norm;
        let g = 0; amp = 0.5; norm = 0;
        for (let o = 0; o < 3; o++) {
          const P = gP[o];
          g += amp * sample(gL[o], P, x * P / N, y * P / N, z * P / N);
          norm += amp; amp *= 0.5;
        }
        g /= norm;

        const cx = (x / CS) | 0, cy = (y / CS) | 0, cz = (z / CS) | 0;
        let best = 1e9;
        for (let dz = -1; dz <= 1; dz++) {
          const gz = cz + dz;
          const bz0 = gz * CS - z, bz1 = (gz + 1) * CS - z;
          const qz = bz0 > 0 ? bz0 : (bz1 < 0 ? -bz1 : 0);
          for (let dy = -1; dy <= 1; dy++) {
            const gy = cy + dy;
            const by0 = gy * CS - y, by1 = (gy + 1) * CS - y;
            const qy = by0 > 0 ? by0 : (by1 < 0 ? -by1 : 0);
            const qyz2 = qy * qy + qz * qz;
            for (let dx = -1; dx <= 1; dx++) {
              const gx = cx + dx;
              const bx0 = gx * CS - x, bx1 = (gx + 1) * CS - x;
              const qx = bx0 > 0 ? bx0 : (bx1 < 0 ? -bx1 : 0);
              if (qx * qx + qyz2 >= best) continue;
              const wx = ((gx % C) + C) % C, wy = ((gy % C) + C) % C, wz = ((gz % C) + C) % C;
              const fi = ((wz * C + wy) * C + wx) * 3;
              const px = (gx + feat[fi]) * CS - x;
              const py = (gy + feat[fi + 1]) * CS - y;
              const pz = (gz + feat[fi + 2]) * CS - z;
              const d2 = px * px + py * py + pz * pz;
              if (d2 < best) best = d2;
            }
          }
        }
        const b = 1 - Math.min(1, Math.sqrt(best) / CS);
        const a = ihash(x, y, z, 999);
        data[idx++] = (r * 255 + 0.5) | 0;
        data[idx++] = (g * 255 + 0.5) | 0;
        data[idx++] = (b * 255 + 0.5) | 0;
        data[idx++] = (a * 255 + 0.5) | 0;
      }
    }
  }

  const tex = new THREE.Data3DTexture(data, N, N, N);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

export const GLSL_MATH = /* glsl */`
#ifndef saturate
#define saturate(x) clamp(x, 0.0, 1.0)
#endif
#ifndef PI
const float PI = 3.141592653589793;
#endif

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}
float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
vec3 hash33(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return s;
}
float ign(vec2 px) {
  return fract(52.9829189 * fract(dot(px, vec2(0.06711056, 0.00583715))));
}
`;

export const GLSL_LIGHT = /* glsl */`
#ifndef ML_U_CAM
#define ML_U_CAM
uniform vec3 uCam;
#endif
#ifndef ML_U_VOL
#define ML_U_VOL
precision highp sampler3D;
uniform sampler3D tVol0;
uniform sampler3D tVolX;
uniform sampler3D tVolY;
uniform sampler3D tVolZ;
uniform vec3 uVolMin;
uniform vec3 uVolSize;
#endif
#ifndef ML_U_KEY
#define ML_U_KEY
uniform vec4 uKeyPos[8];
uniform vec3 uKeyCol[8];
#endif

const vec3 VOL_AMB_IRR = vec3(0.0066, 0.0071, 0.0133);
const vec3 VOL_AMB_RAD = vec3(0.0021, 0.0023, 0.0042);

void volSH(vec3 p, out vec3 l0, out vec3 lx, out vec3 ly, out vec3 lz, out float fade) {
  vec3 q = (p - uVolMin) / uVolSize;
  vec3 qc = clamp(q, vec3(0.0), vec3(1.0));
  l0 = texture(tVol0, qc).rgb;
  lx = texture(tVolX, qc).rgb;
  ly = texture(tVolY, qc).rgb;
  lz = texture(tVolZ, qc).rgb;
  vec3 outv = max(uVolMin - p, vec3(0.0)) + max(p - (uVolMin + uVolSize), vec3(0.0));
  fade = 1.0 - smoothstep(0.0, 6.0, length(outv));
}

vec3 shIrr(vec3 p, vec3 n) {
  vec3 l0, lx, ly, lz;
  float fade;
  volSH(p + n * 0.25, l0, lx, ly, lz, fade);
  vec3 c = 0.886227 * l0 + 1.023328 * (lx * n.x + ly * n.y + lz * n.z);
  c = max(c, vec3(0.0));
  return c * fade + VOL_AMB_IRR * (1.0 - fade);
}

vec3 shRad(vec3 p, vec3 d) {
  vec3 l0, lx, ly, lz;
  float fade;
  volSH(p, l0, lx, ly, lz, fade);
  vec3 c = 0.282095 * l0 + 0.610754 * (lx * d.x + ly * d.y + lz * d.z);
  c = max(c, vec3(0.0));
  return c * fade + VOL_AMB_RAD * (1.0 - fade);
}

vec3 volAvg(vec3 p) {
  vec3 l0, lx, ly, lz;
  float fade;
  volSH(p, l0, lx, ly, lz, fade);
  return 0.282095 * l0 * fade + VOL_AMB_RAD * (1.0 - fade);
}

vec3 keySpec(vec3 p, vec3 n, vec3 v, float rough, float f0) {
  vec3 sum = vec3(0.0);
  float r0 = max(rough, 0.04);
  float a2 = r0 * r0;
  a2 *= a2;
  for (int i = 0; i < 8; i++) {
    vec4 kp = uKeyPos[i];
    float rad = kp.w;
    if (rad <= 0.0) continue;
    vec3 L = kp.xyz - p;
    float d2 = dot(L, L);
    float d = sqrt(d2);
    vec3 l = L / max(d, 1e-4);
    float ndl = dot(n, l);
    if (ndl <= 0.0) continue;
    float ndv = saturate(dot(n, v));
    vec3 h = normalize(l + v);
    float ndh = saturate(dot(n, h));
    float vdh = saturate(dot(v, h));
    float r2 = rad * rad;
    float ae = a2 + r2 / (4.0 * (d2 + r2));
    float den = ndh * ndh * (ae - 1.0) + 1.0;
    float D = ae / (PI * den * den);
    float gv = ndv + sqrt(ae + (1.0 - ae) * ndv * ndv);
    float gl = ndl + sqrt(ae + (1.0 - ae) * ndl * ndl);
    float vis = 0.5 / max(gv * gl, 1e-5);
    vec3 F = vec3(f0) + (1.0 - f0) * pow(1.0 - vdh, 5.0);
    sum += uKeyCol[i] * (ndl / (d2 + r2)) * (D * vis) * F;
  }
  return sum;
}
`;

export const GLSL_RIPPLE = /* glsl */`
vec2 rainRings(vec2 p, float t, float amount) {
  vec2 slope = vec2(0.0);
  if (amount <= 0.001) return slope;
  for (int layer = 0; layer < 3; layer++) {
    float fl = float(layer);
    float cell = 0.18 + 0.085 * fl;
    float inv = 1.0 / cell;
    vec2 g = p * inv;
    vec2 base = floor(g);
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 c = base + vec2(float(i), float(j));
        vec2 h = hash22(c + fl * 31.17);
        if (h.x > amount) continue;
        vec2 h2 = hash22(c * 1.37 + fl * 5.1);
        float period = 0.7 + 0.6 * h2.x;
        float tt = t + h2.y * period;
        float pid = floor(tt / period);
        float age = tt - pid * period;
        vec2 hp = hash22(c + pid * 7.13 + fl * 17.0);
        vec2 wp = (c + 0.12 + 0.76 * hp) * cell;
        float speed = 0.22 + 0.08 * hp.y;
        float rad = speed * age;
        if (rad > 0.145) continue;
        vec2 dv = p - wp;
        float dist = length(dv);
        float x = dist - rad;
        if (x > 0.05 || x < -0.05) continue;
        float life = 0.145 / speed;
        float af = 1.0 - age / life;
        float env = exp(-x * x * 4200.0);
        float amp = 0.35 * amount * af * af * env;
        slope += (dv / max(dist, 1e-4)) * (amp * cos(x * 420.0));
      }
    }
  }
  return slope;
}
`;

export const GLSL_FOG = /* glsl */`
#ifndef ML_U_CAM
#define ML_U_CAM
uniform vec3 uCam;
#endif
#ifndef ML_U_FOG
#define ML_U_FOG
uniform vec3 uFogCol;
uniform float uFogDen;
#endif

vec3 applyFog(vec3 col, vec3 worldPos) {
  vec3 d = worldPos - uCam;
  float dist = length(d);
  float hy = exp(-max(worldPos.y, 0.0) * 0.05);
  float f = 1.0 - exp(-uFogDen * dist * (0.75 + 0.5 * hy));
  f = clamp(f, 0.0, 1.0);
  vec3 fc = uFogCol;
  float far = clamp(dist / 110.0, 0.0, 1.0);
  float h = clamp((worldPos.y + 1.0) / 26.0, 0.0, 1.0);
  fc += vec3(0.012, 0.0025, 0.016) * (1.0 - h) * far;
  fc += vec3(0.0015, 0.009, 0.014) * h * far;
  return mix(col, fc, f);
}
`;
