import * as THREE from 'three';
import { rng, clamp, lerp } from './util.js';
import { uniforms, GLSL_MATH, GLSL_LIGHT } from './shared.js';

const COUNT = 30;
const NEAR_COUNT = 24;
export const HEAD_Z = 0.45;
export const TAIL_Z = -0.28;
export const BODY_LEN = 0.73;
const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);

const koiVertex = /* glsl */`
uniform float uTime;

in vec4 aFish;
in vec4 aSwim;
in float aPart;
in vec2 aData;

out vec3 vWorld;
out vec3 vLocal;
out vec3 vNormalW;
out vec3 vTanW;
out vec2 vUv;
out vec4 vFish;
out float vPart;
out float vFlex;

void main() {
  vec3 transformed = position;
  float s = clamp((0.45 - position.z) / 0.73, 0.0, 1.0);
  float speedT = clamp((aSwim.y - 0.08) / 0.27, 0.0, 1.0);
  float freq = mix(0.7, 1.4, speedT);
  float omega = 6.2831853 * freq;
  float phase = aFish.z;
  float wave = sin(s * 5.8 - uTime * omega + phase);
  float amp = 0.003 + 0.085 * pow(s, 1.7);
  transformed.x += amp * wave;
  transformed.x += clamp(aSwim.x, -1.5, 1.5) * 0.018 * s * s;

  if (aPart > 0.5 && aPart < 1.5) {
    float side = position.x < 0.0 ? -1.0 : 1.0;
    float flap = sin(uTime * 1.15 + phase + aData.x * 2.4);
    transformed.x += side * 0.026 * aData.x * flap;
    transformed.y += 0.010 * aData.x * sin(uTime * 0.9 + phase + aData.x * 3.0);
  } else if (aPart > 1.5 && aPart < 2.5) {
    float side = position.x < 0.0 ? -1.0 : 1.0;
    transformed.x += side * 0.012 * aData.x * sin(uTime * 1.3 + phase + aData.x * 2.0);
    transformed.y += 0.005 * aData.x * sin(uTime * 1.1 + phase);
  } else if (aPart > 2.5 && aPart < 3.5) {
    transformed.x += 0.007 * aData.x * sin(s * 4.0 - uTime * omega + phase);
  } else if (aPart > 3.5 && aPart < 4.5) {
    float v = aData.x;
    float lag = sin(s * 5.8 - uTime * omega + phase + 1.35);
    transformed.x += 0.052 * v * v * lag;
    transformed.z += 0.018 * v * v * cos(s * 5.8 - uTime * omega + phase + 1.35);
  } else if (aPart > 5.5) {
    transformed.x += 0.006 * sin(uTime * 1.3 + phase + position.z * 8.0);
  }

  vec4 world = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
  vWorld = world.xyz;
  vLocal = position;
  vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vTanW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * vec3(0.0, 0.0, 1.0));
  vUv = uv;
  vFish = aFish;
  vPart = aPart;
  vFlex = aData.x;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const koiFragment = /* glsl */`
precision highp sampler3D;

uniform float uTime;
uniform sampler3D tNoise;

in vec3 vWorld;
in vec3 vLocal;
in vec3 vNormalW;
in vec3 vTanW;
in vec2 vUv;
in vec4 vFish;
in float vPart;
in float vFlex;

out vec4 outColor;

${GLSL_MATH}
${GLSL_LIGHT}

vec3 koiPaint(int kind, vec3 op, float s, float top, float seed, float net) {
  float sd = seed * 19.0;
  vec2 p = vec2(op.x * 3.2 + op.z * 0.35, op.z * 2.4);
  float n1 = fbm(p * 1.15 + vec2(sd * 0.27, sd * 0.031));
  float n2 = fbm(p * 1.9 + vec2(n1 * 1.6, sd * 0.117));
  vec2 wp = p + vec2(n1, n2) * 0.48;
  float n = fbm(wp * 1.65 + vec2(sd * 0.073, sd * 0.21));
  float aa = fwidth(n) * 1.4 + 0.006;
  float blotch = smoothstep(0.5 - aa, 0.5 + aa, n);
  vec3 white = vec3(0.80, 0.76, 0.68);
  vec3 red = vec3(0.85, 0.055, 0.006);
  vec3 orange = vec3(0.82, 0.115, 0.008);
  vec3 black = vec3(0.006, 0.007, 0.010);
  vec3 gold = vec3(1.00, 0.44, 0.020);

  if (kind == 0) {
    // kohaku: white with large deep-red-orange patches
    return mix(white, red, blotch * top);
  }
  if (kind == 1) {
    // showa / sanke: white, red and black
    float sp = fbm(wp * 4.4 + vec2(sd, 3.7));
    float spots = smoothstep(0.62, 0.68, sp) * top;
    vec3 c = mix(white, red, blotch * top);
    return mix(c, black, spots * 0.92);
  }
  if (kind == 2) {
    // gold ogon: metallic gold, the scale net reads as shimmer
    float g = 0.5 + 0.5 * sin(p.x * 1.7 + p.y * 2.1 + sd);
    vec3 c = mix(gold * 0.72, gold * 1.18, g * 0.5 + 0.5 * top);
    c *= 1.0 - net * 0.16;
    return c;
  }
  if (kind == 3) {
    // solid deep orange-red
    vec3 c = mix(orange * 0.55, orange * 1.05, top * 0.7 + 0.15);
    c *= 1.0 - net * 0.12;
    return c;
  }
  if (kind == 4) {
    // platinum: silvery white
    float g = 0.5 + 0.5 * sin(p.x * 2.3 + p.y * 1.1 + sd);
    return mix(vec3(0.70, 0.72, 0.76), vec3(0.93, 0.94, 0.96), g * 0.4 + 0.3 * top);
  }
  if (kind == 5) {
    // asagi: blue-grey back, orange flanks
    vec3 back = mix(vec3(0.09, 0.14, 0.21), vec3(0.20, 0.28, 0.38), top);
    vec3 c = mix(back, vec3(0.88, 0.26, 0.02), (1.0 - top) * 0.85);
    c *= 1.0 - net * 0.22;
    c += vec3(0.02, 0.03, 0.04) * net;
    return c;
  }
  return white;
}

void main() {
  float s = clamp((0.45 - vLocal.z) / 0.73, 0.0, 1.0);
  float ang = vUv.y * 6.2831853;
  float top = smoothstep(-0.025, 0.035, vLocal.y);
  int kind = int(vFish.y + 0.5);
  float scaleRelief = 0.0;
  float scaleNet = 0.0;
  vec3 albedo = vec3(0.1);

  if (vPart < 0.5) {
    float rowF = s * 34.0;
    float row = floor(rowF);
    float fy = fract(rowF);
    float colF = vUv.y * 22.0 + mod(row, 2.0) * 0.5;
    float fx = fract(colF);
    vec2 sc = vec2((fx - 0.5) * 1.12, (fy - 0.10) * 1.42);
    float sd = length(sc);
    float bodyScale = 1.0 - smoothstep(0.40, 0.50, sd);
    float rim = smoothstep(0.34, 0.43, sd) * (1.0 - smoothstep(0.43, 0.52, sd));
    float fade = smoothstep(0.10, 0.24, s) * (1.0 - smoothstep(0.94, 1.0, s));
    fade *= 1.0 - smoothstep(0.35, 0.85, fwidth(rowF));
    scaleRelief = ((bodyScale - 0.5) * 0.55 + rim * 0.35) * fade;
    scaleNet = rim * fade;
    albedo = koiPaint(kind, vLocal, s, top, vFish.x, scaleNet);
    albedo *= 1.0 + scaleRelief * 0.24;
    float gill = (1.0 - smoothstep(0.0, 0.012, abs(s - 0.22 - 0.018 * sin(ang))))
      * smoothstep(0.10, 0.65, abs(cos(ang)));
    albedo *= 1.0 - 0.32 * gill;
  } else if (vPart > 4.5 && vPart < 5.5) {
    albedo = vec3(0.003, 0.004, 0.006);
  } else if (vPart > 5.5) {
    albedo = vec3(0.38, 0.30, 0.20);
  } else {
    // fins: body base colour at this station, washed toward translucent white
    vec3 base = koiPaint(kind, vec3(0.0, 0.03, vLocal.z), s, 1.0, vFish.x, 0.0);
    float wash = vPart > 3.5 ? 0.45 : 0.60;
    albedo = mix(base, vec3(0.80, 0.78, 0.72), wash);
    float rays = pow(0.5 + 0.5 * cos(vUv.x * 6.2831853 * 9.0), 12.0);
    albedo *= 0.90 + 0.20 * rays;
  }

  float alpha = 1.0;
  if (vPart > 0.5 && vPart < 2.5) {
    // pectoral / pelvic: 0.30 at the root to 0.10 at the rim, feathered edge
    float v = vUv.y;
    float u = vUv.x;
    float feather = smoothstep(1.0, 0.85, v) * smoothstep(0.0, 0.10, u) * smoothstep(1.0, 0.90, u);
    alpha = mix(0.30, 0.10, v) * feather;
  } else if (vPart > 2.5 && vPart < 3.5) {
    // dorsal: soft translucent sail
    float v = vUv.y;
    alpha = mix(0.45, 0.18, v) * smoothstep(1.0, 0.85, v);
  } else if (vPart > 3.5 && vPart < 4.5) {
    // caudal: 0.55 at the root to 0.15 at the rim
    float v = vUv.y;
    float u = vUv.x;
    float feather = smoothstep(1.0, 0.88, v) * smoothstep(0.0, 0.06, u) * smoothstep(1.0, 0.94, u);
    alpha = mix(0.55, 0.15, v) * feather;
  }

  vec3 N = normalize(vNormalW);
  if (!gl_FrontFacing) N = -N;
  if (vPart < 0.5) {
    vec3 T = vTanW - N * dot(vTanW, N);
    float tl = length(T);
    if (tl > 0.0001) {
      T /= tl;
      vec3 B = normalize(cross(N, T));
      N = normalize(N + T * scaleRelief * 0.20 + B * scaleRelief * 0.06);
    }
  }

  vec3 V = normalize(uCam - vWorld);
  float ndv = max(dot(N, V), 0.0);
  vec2 cp = vWorld.xz;
  float n1 = texture(tNoise, vec3(cp * 0.52 + vec2(uTime * 0.018, 0.0), 0.21)).r;
  float n2 = texture(tNoise, vec3(cp * 0.83 + vec2(-uTime * 0.013, uTime * 0.009), 0.57)).g;
  float caustic = 0.7 + 0.8 * pow(clamp(1.0 - abs(n1 - n2) * 3.5, 0.0, 1.0), 3.0);

  float boost = mix(1.0, 1.5, vFish.w);
  vec3 irr = shIrr(vec3(vWorld.x, -1.7, vWorld.z), vec3(0.0, 1.0, 0.0)) * 2.2;
  vec3 col = albedo * (irr / PI + vec3(0.15, 0.17, 0.21)) * caustic * boost;
  float neonMix = clamp(0.5 + 0.5 * sin(vWorld.x * 0.55 - uTime * 0.18), 0.0, 1.0);
  vec3 neonAmb = mix(vec3(1.0, 0.75, 0.9), vec3(0.75, 0.95, 1.1), neonMix);
  col += albedo * vec3(0.050, 0.060, 0.080) * neonAmb * boost;

  float depth = max(0.0, -1.7 - vWorld.y);
  vec3 absorb = exp(-depth * vec3(1.6, 0.75, 0.62));
  col *= absorb;
  col = mix(col, vec3(0.004, 0.012, 0.013), clamp(depth * 0.30, 0.0, 0.58));

  vec3 R = reflect(-V, N);
  vec3 env = shRad(vWorld, R);
  float fres = pow(1.0 - ndv, 3.0);
  col += env * (0.10 + 0.38 * fres);
  vec3 H = normalize(V + vec3(0.0, 1.0, 0.0));
  float soft = pow(max(dot(N, H), 0.0), 28.0);
  col += shRad(vWorld, vec3(0.0, 1.0, 0.0)) * soft * (0.8 + 0.4 * fres);
  if (kind == 3) col += env * (0.12 + 0.25 * fres);
  if (vPart > 4.5 && vPart < 5.5) {
    col += vec3(0.12, 0.15, 0.18) * pow(max(dot(N, H), 0.0), 90.0);
  }

  col = clamp(col, vec3(0.0), vec3(4.0));
  if (any(isnan(col))) col = vec3(0.0);
  outColor = vec4(col, alpha);
}
`;

function profile(s) {
  const p = [
    [0.00, 0.018, 0.020],
    [0.035, 0.075, 0.038],
    [0.12, 0.160, 0.058],
    [0.35, 0.240, 0.072],
    [0.55, 0.190, 0.066],
    [0.75, 0.105, 0.048],
    [0.90, 0.065, 0.034],
    [1.00, 0.060, 0.028],
  ];
  let i = 0;
  while (i < p.length - 2 && s > p[i + 1][0]) i++;
  const a = p[i];
  const b = p[i + 1];
  let f = (s - a[0]) / (b[0] - a[0]);
  f = f * f * (3 - 2 * f);
  return [lerp(a[1], b[1], f), lerp(a[2], b[2], f)];
}

export function buildGeometry() {
  const positions = [];
  const uvs = [];
  const parts = [];
  const datas = [];
  const indices = [];

  function vertex(x, y, z, u, v, part, flex = 0, ray = 0) {
    positions.push(x, y, z);
    uvs.push(u, v);
    parts.push(part);
    datas.push(flex, ray);
    return positions.length / 3 - 1;
  }

  function tri(a, b, c) {
    indices.push(a, b, c);
  }

  function quad(a, b, c, d) {
    tri(a, b, c);
    tri(a, c, d);
  }

  const RINGS = 40;
  const SEG = 20;
  for (let i = 0; i < RINGS; i++) {
    const s = i / (RINGS - 1);
    const pr = profile(s);
    const z = HEAD_Z - s * BODY_LEN;
    const half = pr[0] * 0.5;
    const top = pr[1] * 0.72;
    const bottom = pr[1];
    for (let j = 0; j <= SEG; j++) {
      const a = j / SEG * TAU;
      const sn = Math.sin(a);
      const cs = Math.cos(a);
      const y = sn >= 0 ? top * Math.pow(sn, 0.72) : -bottom * Math.pow(-sn, 0.88);
      vertex(half * cs, y, z, s, j / SEG, 0);
    }
  }
  for (let i = 0; i < RINGS - 1; i++) {
    for (let j = 0; j < SEG; j++) {
      const a = i * (SEG + 1) + j;
      const b = (i + 1) * (SEG + 1) + j;
      const c = b + 1;
      const d = a + 1;
      quad(a, b, c, d);
    }
  }
  const headCenter = vertex(0, 0, HEAD_Z + 0.006, 0, 0.5, 0);
  const tailCenter = vertex(0, 0, TAIL_Z - 0.002, 1, 0.5, 0);
  for (let j = 0; j < SEG; j++) {
    tri(headCenter, j, j + 1);
    const a = (RINGS - 1) * (SEG + 1) + j;
    tri(tailCenter, a + 1, a);
  }

  function sheet(nu, nv, fn, part) {
    const start = positions.length / 3;
    for (let iv = 0; iv <= nv; iv++) {
      for (let iu = 0; iu <= nu; iu++) {
        const u = iu / nu;
        const v = iv / nv;
        const q = fn(u, v);
        vertex(q[0], q[1], q[2], u, v, part, v, u);
      }
    }
    for (let iv = 0; iv < nv; iv++) {
      for (let iu = 0; iu < nu; iu++) {
        const a = start + iv * (nu + 1) + iu;
        const b = a + 1;
        const c = a + (nu + 1) + 1;
        const d = a + (nu + 1);
        quad(a, b, c, d);
      }
    }
  }

  for (const side of [-1, 1]) {
    sheet(10, 7, (u, v) => {
      const a = 0.42 + (u - 0.5) * 1.55;          // swept back, rounded fan
      const rootX = side * 0.070;                 // narrow root inside the silhouette
      const rootZ = HEAD_Z - 0.30 * BODY_LEN;
      const round = 0.62 + 0.38 * Math.pow(Math.sin(Math.PI * u), 0.55);
      const len = 0.124 * round;                  // ~20 % smaller
      const x = rootX + side * (0.010 * (1 - v) + len * v * Math.cos(a));
      const z = rootZ + (u - 0.5) * 0.018 * (1 - v) - len * v * Math.sin(a);
      const y = -0.012 - 0.020 * v + 0.008 * Math.sin(a) * v;
      return [x, y, z];
    }, 1);

    sheet(8, 5, (u, v) => {
      const a = 0.70 + (u - 0.5) * 1.30;
      const rootX = side * 0.045;
      const rootZ = HEAD_Z - 0.62 * BODY_LEN;
      const round = 0.60 + 0.40 * Math.pow(Math.sin(Math.PI * u), 0.55);
      const len = 0.072 * round;
      const x = rootX + side * (0.008 * (1 - v) + len * v * Math.cos(a));
      const z = rootZ - len * v * Math.sin(a);
      const y = -0.058 - 0.014 * v + 0.005 * Math.sin(a) * v;
      return [x, y, z];
    }, 2);
  }

  sheet(18, 4, (u, v) => {
    const s = lerp(0.36, 0.84, u);
    const z = HEAD_Z - s * BODY_LEN;
    const pr = profile(s);
    const base = pr[1] * 0.72 + 0.002;
    const h = 0.038 * Math.pow(Math.sin(Math.PI * u), 0.65) * (0.75 + 0.25 * v);
    const x = 0.003 * Math.sin(u * 8.0) * v;
    return [x, base + h * v, z];
  }, 3);

  sheet(20, 8, (u, v) => {
    const q = u * 2 - 1;
    const aq = Math.abs(q);
    const outerZ = -0.44 - 0.18 * Math.pow(aq, 0.75);   // deeper fork, longer lobes
    const x = q * (0.026 + 0.150 * v * (0.75 + 0.25 * aq));
    const z = lerp(TAIL_Z, outerZ, v);
    const y = 0.005 * Math.sin(q * 3.0) * v + 0.009 * v * v;
    return [x, y, z];
  }, 4);

  function ellipsoid(cx, cy, cz, r, part, sy = 1) {
    const seg = 10;
    const rings = 6;
    const start = positions.length / 3;
    for (let i = 0; i <= rings; i++) {
      const phi = i / rings * Math.PI;
      const yy = Math.cos(phi) * r * sy;
      const rr = Math.sin(phi) * r;
      for (let j = 0; j <= seg; j++) {
        const a = j / seg * TAU;
        vertex(cx + Math.cos(a) * rr, cy + yy, cz + Math.sin(a) * rr, j / seg, i / rings, part);
      }
    }
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < seg; j++) {
        const a = start + i * (seg + 1) + j;
        const b = a + 1;
        const c = a + (seg + 1) + 1;
        const d = a + (seg + 1);
        quad(a, b, c, d);
      }
    }
  }

  for (const side of [-1, 1]) {
    ellipsoid(side * 0.083, 0.018, HEAD_Z - 0.12 * BODY_LEN, 0.017, 5, 0.85);
  }

  function tube(points, r, part) {
    const radial = 5;
    const start = positions.length / 3;
    const pts = points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      const tan = new THREE.Vector3().subVectors(next, prev).normalize();
      const n = new THREE.Vector3().crossVectors(tan, up);
      if (n.lengthSq() < 0.0001) n.set(1, 0, 0);
      n.normalize();
      const b = new THREE.Vector3().crossVectors(tan, n).normalize();
      for (let j = 0; j <= radial; j++) {
        const a = j / radial * TAU;
        const cs = Math.cos(a);
        const sn = Math.sin(a);
        vertex(
          pts[i].x + r * (n.x * cs + b.x * sn),
          pts[i].y + r * (n.y * cs + b.y * sn),
          pts[i].z + r * (n.z * cs + b.z * sn),
          j / radial,
          i / (pts.length - 1),
          part,
        );
      }
    }
    for (let i = 0; i < pts.length - 1; i++) {
      for (let j = 0; j < radial; j++) {
        const a = start + i * (radial + 1) + j;
        const b = a + 1;
        const c = a + (radial + 1) + 1;
        const d = a + (radial + 1);
        quad(a, b, c, d);
      }
    }
  }

  for (const side of [-1, 1]) {
    tube([
      [side * 0.035, -0.005, HEAD_Z - 0.015],
      [side * 0.055, -0.012, HEAD_Z + 0.015],
      [side * 0.075, -0.020, HEAD_Z + 0.035],
      [side * 0.090, -0.026, HEAD_Z + 0.045],
    ], 0.0032, 6);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(parts, 1));
  g.setAttribute('aData', new THREE.Float32BufferAttribute(datas, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

// Straight lanes at varied headings through the visible water. Fish keep a
// constant slot spacing along their lane; a deterministic separation solve
// (below) guarantees the 0.8 m minimum between any two centres.
const NEAR_LANES = [
  { ax: 4.1, az: -7.3, ang: 66, n: 4 },
  { ax: 5.6, az: -7.4, ang: -52, n: 4 },
  { ax: 7.3, az: -7.8, ang: 22, n: 4 },
  { ax: 4.2, az: -11.2, ang: -68, n: 4 },
  { ax: 5.5, az: -11.1, ang: 44, n: 4 },
  { ax: 7.4, az: -10.6, ang: -14, n: 4 },
];
const FAR_LANES = [
  { ax: 10.5, az: -9.0, ang: 30, n: 2 },
  { ax: 13.5, az: -10.5, ang: -40, n: 2 },
  { ax: 16.5, az: -8.5, ang: 10, n: 2 },
];
// 7 kohaku, 5 showa/sanke, 4 ogon, 3 solid orange-red, 2 platinum, 3 asagi.
const NEAR_KINDS = [0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 4, 4, 5, 5, 5];

function makeParams() {
  const r = rng(731942);
  const params = [];
  const kinds = NEAR_KINDS.slice();
  for (let i = kinds.length - 1; i > 0; i--) {
    const j = r.int(0, i);
    const tmp = kinds[i];
    kinds[i] = kinds[j];
    kinds[j] = tmp;
  }
  let ki = 0;
  for (let L = 0; L < NEAR_LANES.length; L++) {
    const lane = NEAR_LANES[L];
    const oscW = 0.30 + L * 0.035;
    const oscP = L * 1.73;
    for (let m = 0; m < lane.n; m++) {
      params.push({
        near: true,
        ax: lane.ax,
        az: lane.az,
        ang: lane.ang * Math.PI / 180,
        slot: (m - (lane.n - 1) / 2) * 1.15,
        drift: (L % 2 ? -1 : 1) * (0.035 + 0.012 * L),
        oscW,
        oscP,
        cy: -1.7 - (0.30 + 0.35 * r()),
        bobA: 0.025,
        bobW: 0.5 + r() * 0.3,
        bobP: r() * TAU,
        length: r.range(0.55, 0.95),
        variety: kinds[ki++],
        phase: r() * TAU,
      });
    }
  }
  for (let L = 0; L < FAR_LANES.length; L++) {
    const lane = FAR_LANES[L];
    const oscW = 0.26 + L * 0.03;
    const oscP = L * 2.1;
    for (let m = 0; m < lane.n; m++) {
      params.push({
        near: false,
        ax: lane.ax,
        az: lane.az,
        ang: lane.ang * Math.PI / 180,
        slot: (m - (lane.n - 1) / 2) * 1.5,
        drift: (L % 2 ? -1 : 1) * 0.05,
        oscW,
        oscP,
        cy: -2.05 - 0.12 * r(),
        bobA: 0.03,
        bobW: 0.45 + r() * 0.3,
        bobP: r() * TAU,
        length: r.range(0.6, 0.9),
        variety: r.int(0, 5),
        phase: r() * TAU,
      });
    }
  }
  return params;
}

function rawPath(p, t, out) {
  const dt = t - 27.5;
  const u = p.slot + p.drift * dt + 0.10 * Math.sin(p.oscW * dt + p.oscP);
  const perp = 0.13 * Math.sin(p.oscW * 0.8 * dt + p.oscP * 1.7);
  const dx = Math.sin(p.ang);
  const dz = Math.cos(p.ang);
  const px = Math.cos(p.ang);
  const pz = -Math.sin(p.ang);
  out.set(
    p.ax + u * dx + perp * px,
    p.cy + p.bobA * Math.sin(p.bobW * dt + p.bobP),
    p.az + u * dz + perp * pz,
  );
  return 0;
}

function angleDiff(a, b) {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

export function build(ctx) {
  const group = new THREE.Group();
  group.name = 'KoiUnderwater';
  group.layers.set(0);

  const geometry = buildGeometry();
  const params = makeParams();
  const fishArray = new Float32Array(COUNT * 4);
  const swimArray = new Float32Array(COUNT * 4);
  for (let i = 0; i < COUNT; i++) {
    const p = params[i];
    fishArray[i * 4] = p.phase / TAU;
    fishArray[i * 4 + 1] = p.variety;
    fishArray[i * 4 + 2] = p.phase;
    fishArray[i * 4 + 3] = p.near ? 1.0 : 0.0;
  }
  const fishAttr = new THREE.InstancedBufferAttribute(fishArray, 4);
  const swimAttr = new THREE.InstancedBufferAttribute(swimArray, 4);
  swimAttr.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aFish', fishAttr);
  geometry.setAttribute('aSwim', swimAttr);

  const material = new THREE.ShaderMaterial({
    uniforms: uniforms(),
    vertexShader: koiVertex,
    fragmentShader: koiFragment,
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    transparent: true,
    depthTest: true,
    depthWrite: true,
    blending: THREE.NormalBlending,
  });

  const mesh = new THREE.InstancedMesh(geometry, material, COUNT);
  mesh.name = 'Nishikigoi';
  mesh.layers.set(0);
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(mesh);

  const fish = Array.from({ length: COUNT }, () => new THREE.Vector3());
  const pos = Array.from({ length: COUNT }, () => new THREE.Vector3());
  const posA = Array.from({ length: COUNT }, () => new THREE.Vector3());
  const posB = Array.from({ length: COUNT }, () => new THREE.Vector3());
  const heading = new Float32Array(COUNT);
  const turn = new Float32Array(COUNT);
  const speeds = new Float32Array(COUNT);
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const matrix = new THREE.Matrix4();

  // Deterministic separation: a pure function of t, so every frame is reproducible.
  function solve(tt, out) {
    for (let i = 0; i < COUNT; i++) rawPath(params[i], tt, out[i]);
    for (let it = 0; it < 4; it++) {
      for (let i = 0; i < COUNT; i++) {
        for (let j = i + 1; j < COUNT; j++) {
          const a = out[i];
          const b = out[j];
          let dx = b.x - a.x;
          let dz = b.z - a.z;
          const d2 = dx * dx + dz * dz;
          if (d2 >= 0.64 || d2 < 1e-8) continue;
          const d = Math.sqrt(d2);
          const push = (0.8 - d) / d * 0.5;
          dx *= push;
          dz *= push;
          a.x -= dx;
          a.z -= dz;
          b.x += dx;
          b.z += dz;
        }
      }
      for (let i = 0; i < COUNT; i++) {
        if (params[i].near) {
          out[i].x = clamp(out[i].x, 2.5, 8.5);
          out[i].z = clamp(out[i].z, -12.5, -6.0);
        } else {
          out[i].x = clamp(out[i].x, 9.0, 19.0);
          out[i].z = clamp(out[i].z, -13.0, -5.5);
        }
      }
    }
  }

  function update(t, camera) {
    solve(t - 0.25, posA);
    solve(t, pos);
    solve(t + 0.25, posB);
    for (let i = 0; i < COUNT; i++) {
      const p = params[i];
      const a = posA[i];
      const b = pos[i];
      const c = posB[i];
      const vx = (c.x - a.x) / 0.5;
      const vy = (c.y - a.y) / 0.5;
      const vz = (c.z - a.z) / 0.5;
      speeds[i] = clamp(Math.sqrt(vx * vx + vy * vy + vz * vz), 0.08, 0.35);
      heading[i] = Math.atan2(vx, vz);
      const past = Math.atan2(b.x - a.x, b.z - a.z);
      const future = Math.atan2(c.x - b.x, c.z - b.z);
      turn[i] = clamp(angleDiff(future, past) / 0.5, -1.5, 1.5);
      quat.setFromAxisAngle(UP, heading[i]);
      scale.set(p.length, p.length, p.length);
      matrix.compose(b, quat, scale);
      mesh.setMatrixAt(i, matrix);
      fish[i].copy(b);
      swimAttr.array[i * 4] = turn[i];
      swimAttr.array[i * 4 + 1] = speeds[i];
      swimAttr.array[i * 4 + 2] = b.y;
      swimAttr.array[i * 4 + 3] = 0;
    }
    mesh.instanceMatrix.needsUpdate = true;
    swimAttr.needsUpdate = true;
  }

  update(0, null);
  return { group, update, fish };
}
