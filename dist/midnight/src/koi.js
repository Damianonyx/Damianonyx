import * as THREE from 'three';
import { rng, clamp, lerp } from './util.js';
import { uniforms, GLSL_MATH, GLSL_LIGHT } from './shared.js';

const COUNT = 32;
const NEAR_COUNT = 22;
const HEAD_Z = 0.45;
const TAIL_Z = -0.28;
const BODY_LEN = 0.73;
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
  vec3 white = vec3(0.72, 0.68, 0.58);
  vec3 red = vec3(0.58, 0.045, 0.008);
  vec3 black = vec3(0.006, 0.007, 0.010);

  if (kind == 0) {
    return mix(white, red, blotch * top);
  }
  if (kind == 1) {
    float sp = fbm(wp * 4.4 + vec2(sd, 3.7));
    float spots = smoothstep(0.66, 0.70, sp) * top;
    vec3 c = mix(white, red, blotch * top);
    return mix(c, black, spots * 0.9);
  }
  if (kind == 2) {
    float w = fbm(wp * 1.3 + vec2(sd + 8.1, 1.3));
    float whitePatch = smoothstep(0.50, 0.56, w);
    vec3 c = mix(black, vec3(0.55, 0.040, 0.006), blotch * top);
    return mix(c, vec3(0.68, 0.65, 0.56), whitePatch * top * 0.85);
  }
  if (kind == 3) {
    float g = 0.5 + 0.5 * sin(p.x * 1.7 + p.y * 2.1 + sd);
    return mix(vec3(0.42, 0.46, 0.52), vec3(0.58, 0.30, 0.045), g * 0.55);
  }
  if (kind == 4) {
    float belly = 1.0 - top;
    vec3 c = mix(vec3(0.045, 0.075, 0.105), vec3(0.52, 0.105, 0.018), belly * 0.78);
    c *= 1.0 - net * 0.30;
    c += vec3(0.018, 0.026, 0.034) * net;
    return c;
  }
  if (kind == 5) {
    return mix(black, vec3(0.55, 0.035, 0.006), blotch * top);
  }
  if (kind == 6) {
    vec2 hq = vec2(op.x * 1.25, (s - 0.13) * 2.9);
    float disc = 1.0 - smoothstep(0.072, 0.092, length(hq));
    disc *= top;
    return mix(white, red, disc);
  }
  if (kind == 7) {
    return mix(vec3(0.30, 0.022, 0.006), vec3(0.60, 0.065, 0.010), top * 0.75 + 0.15);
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
    albedo = koiPaint(kind, vLocal, s, top, vFish.x, 0.0);
    albedo = mix(albedo, vec3(0.24, 0.20, 0.15), 0.20);
    float rays = pow(0.5 + 0.5 * cos(vUv.x * 6.2831853 * 9.0), 12.0);
    albedo *= 0.80 + 0.28 * rays;
  }

  float alpha = 1.0;
  if (vPart > 0.5 && vPart < 4.5) {
    float rays = pow(0.5 + 0.5 * cos(vUv.x * 6.2831853 * 9.0), 12.0);
    alpha = mix(0.38, 0.78, rays) * (1.0 - 0.16 * vFlex);
    if (vPart > 3.5) alpha *= 0.92;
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

  vec3 irr = shIrr(vec3(vWorld.x, -1.7, vWorld.z), vec3(0.0, 1.0, 0.0)) * 2.2;
  vec3 col = albedo * (irr / PI + vec3(0.15, 0.17, 0.21)) * caustic;
  col += albedo * vec3(0.050, 0.060, 0.080);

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

function buildGeometry() {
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
    sheet(8, 6, (u, v) => {
      const a = (u - 0.5) * 1.9;
      const rootX = side * 0.098;
      const rootZ = HEAD_Z - 0.27 * BODY_LEN;
      const len = 0.155 * (0.82 + 0.18 * Math.cos(a));
      const x = rootX + side * (0.018 * Math.cos(a) + len * v * Math.cos(a));
      const z = rootZ + (u - 0.5) * 0.025 * (1 - v) + len * v * Math.sin(a) - 0.035 * v;
      const y = -0.008 - 0.018 * v + 0.008 * Math.sin(a) * v;
      return [x, y, z];
    }, 1);

    sheet(6, 4, (u, v) => {
      const a = (u - 0.5) * 1.4;
      const rootX = side * 0.052;
      const rootZ = HEAD_Z - 0.62 * BODY_LEN;
      const len = 0.090;
      const x = rootX + side * (0.010 + len * v * Math.cos(a));
      const z = rootZ + len * v * Math.sin(a) - 0.055 * v;
      const y = -0.052 - 0.012 * v;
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

  sheet(18, 7, (u, v) => {
    const q = u * 2 - 1;
    const outerZ = -0.50 + 0.105 * (1 - Math.abs(q));
    const x = q * (0.028 + 0.145 * v);
    const z = lerp(TAIL_Z, outerZ, v);
    const y = 0.004 * Math.sin(q * 3.0) * v + 0.006 * v * v;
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

function makeParams() {
  const r = rng(731942);
  const params = [];
  for (let i = 0; i < COUNT; i++) {
    const near = i < NEAR_COUNT;
    const col = i % 6;
    const row = Math.floor(i / 6);
    let cx;
    let cz;
    let cy;
    if (near) {
      cx = 3.05 + col * 0.82 + r.range(-0.12, 0.12);
      cz = -10.45 + row * 0.98 + r.range(-0.12, 0.12);
      cy = -2.18 + (i % 4) * 0.065 + r.range(-0.012, 0.012);
    } else {
      const j = i - NEAR_COUNT;
      cx = 9.0 + j * 1.0 + r.range(-0.20, 0.20);
      cz = -10.6 + (j % 3) * 1.3 + r.range(-0.20, 0.20);
      cy = -2.15 + (j % 3) * 0.09;
    }
    const ax = near ? r.range(0.20, 0.34) : r.range(0.35, 0.65);
    const az = near ? r.range(0.18, 0.32) : r.range(0.30, 0.55);
    const bx = near ? r.range(0.06, 0.12) : r.range(0.10, 0.20);
    const bz = near ? r.range(0.05, 0.11) : r.range(0.08, 0.17);
    params.push({
      near,
      cx,
      cz,
      cy,
      ax,
      az,
      bx,
      bz,
      ay: near ? r.range(0.018, 0.040) : r.range(0.030, 0.070),
      wx: TAU / r.range(22, 48),
      wz: TAU / r.range(20, 50),
      wy: TAU / r.range(24, 46),
      wx2: TAU / r.range(27, 50),
      wz2: TAU / r.range(25, 49),
      wy2: TAU / r.range(20, 44),
      px: r.range(0, TAU),
      pz: r.range(0, TAU),
      py: r.range(0, TAU),
      px2: r.range(0, TAU),
      pz2: r.range(0, TAU),
      py2: r.range(0, TAU),
      phase: r.range(0, TAU),
      speed: r.range(0.08, 0.35),
      length: near ? r.range(0.45, 0.85) : r.range(0.50, 0.90),
      variety: r.int(0, 7),
      ox: (cx - 4.8) * 0.28 + r.range(-0.22, 0.22),
      oz: (cz + 9.3) * 0.28 + r.range(-0.22, 0.22),
      schoolScale: near ? 1 : 0.25,
      layer: i % 4,
    });
  }
  return params;
}

function rawPath(p, t, out) {
  let x = p.cx + p.ax * Math.sin(t * p.wx + p.px) + p.bx * Math.sin(t * p.wx2 + p.px2);
  let z = p.cz + p.az * Math.sin(t * p.wz + p.pz) + p.bz * Math.sin(t * p.wz2 + p.pz2);
  let y = p.cy + p.ay * Math.sin(t * p.wy + p.py) + 0.018 * Math.sin(t * p.wy2 + p.py2);
  const school = Math.exp(-Math.pow((t - 27.5) / 3.1, 2)) * p.schoolScale;
  x = lerp(x, 4.8 + p.ox, school * 0.62);
  z = lerp(z, -9.3 + p.oz, school * 0.62);
  if (p.near) y = clamp(y, -2.25, -1.95);
  out.set(x, y, z);
  return school;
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
    fishArray[i * 4 + 3] = p.speed;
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
  const raw = Array.from({ length: COUNT }, () => new THREE.Vector3());
  const pos = Array.from({ length: COUNT }, () => new THREE.Vector3());
  const heading = new Float32Array(COUNT);
  const turn = new Float32Array(COUNT);
  const speeds = new Float32Array(COUNT);
  const school = new Float32Array(COUNT);
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpC = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const matrix = new THREE.Matrix4();

  function update(t, camera) {
    for (let i = 0; i < COUNT; i++) {
      const p = params[i];
      rawPath(p, t - 0.2, tmpA);
      school[i] = rawPath(p, t, tmpB);
      rawPath(p, t + 0.2, tmpC);
      raw[i].copy(tmpB);
      pos[i].copy(tmpB);
      const vx = (tmpC.x - tmpA.x) / 0.4;
      const vy = (tmpC.y - tmpA.y) / 0.4;
      const vz = (tmpC.z - tmpA.z) / 0.4;
      speeds[i] = clamp(Math.sqrt(vx * vx + vy * vy + vz * vz), 0.08, 0.35);
      heading[i] = Math.atan2(vx, vz);
      const past = Math.atan2(tmpB.x - tmpA.x, tmpB.z - tmpA.z);
      const future = Math.atan2(tmpC.x - tmpB.x, tmpC.z - tmpB.z);
      turn[i] = clamp(angleDiff(future, past) / 0.4, -1.5, 1.5);
    }

    for (let iter = 0; iter < 3; iter++) {
      for (let i = 0; i < COUNT; i++) {
        for (let j = i + 1; j < COUNT; j++) {
          const a = pos[i];
          const b = pos[j];
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const d2 = dx * dx + dz * dz;
          const minD = 0.25 + 0.055 * (params[i].length + params[j].length);
          if (d2 >= minD * minD) continue;
          let d = Math.sqrt(d2);
          let nx;
          let nz;
          if (d < 0.00001) {
            const a0 = ((i * 37 + j * 19) % 100) * 0.0628;
            nx = Math.cos(a0);
            nz = Math.sin(a0);
            d = 0;
          } else {
            nx = dx / d;
            nz = dz / d;
          }
          const push = (minD - d) * 0.46;
          a.x -= nx * push;
          a.z -= nz * push;
          b.x += nx * push;
          b.z += nz * push;
        }
      }
    }

    for (let i = 0; i < COUNT; i++) {
      const p = params[i];
      if (p.near) {
        pos[i].x = clamp(pos[i].x, 2.35, 8.05);
        pos[i].z = clamp(pos[i].z, -11.05, -6.45);
        pos[i].y = clamp(pos[i].y, -2.25, -1.95);
      } else {
        pos[i].x = clamp(pos[i].x, 8.0, 20.0);
      }
      quat.setFromAxisAngle(UP, heading[i]);
      scale.set(p.length, p.length, p.length);
      matrix.compose(pos[i], quat, scale);
      mesh.setMatrixAt(i, matrix);
      fish[i].copy(pos[i]);
      swimAttr.array[i * 4] = turn[i];
      swimAttr.array[i * 4 + 1] = speeds[i];
      swimAttr.array[i * 4 + 2] = pos[i].y;
      swimAttr.array[i * 4 + 3] = school[i];
    }
    mesh.instanceMatrix.needsUpdate = true;
    swimAttr.needsUpdate = true;
  }

  update(0, null);
  return { group, update, fish };
}
