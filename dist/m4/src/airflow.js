import * as THREE from 'three';
import { clamp, lerp, smooth } from './geo.js';
import {
  bonnetPoint, deckPoint, glassPoint, glassQz, edgeAtX, skinPoint, sideUV
} from './bodyshape.js';

// ---------------------------------------------------------------------------
// Airflow — animated streamlines around the closed car.
// Built once on the CPU, drawn in one call: every line is a ribbon strip that
// the vertex shader expands in screen space, and the fragment shader scrolls
// comet dashes along it at a rate set by the local flow speed.
// ---------------------------------------------------------------------------

const X_UP = 4.4;             // upstream end of the through-lines
const X_DOWN = -5.6;          // wake end
const NS = 96;                // samples per line
const XS0 = -2.405;           // body envelope support (top-edge x range)
const XS1 = 2.175;
const XN = 2.05;              // blend reference stations
const XT = -2.32;
const WAKE_X = -2.40;         // trailing vortices start here
const UP_DECAY = 0.7;         // envelope decay upstream of the nose
const WAKE_DECAY = 1.3;       // ... and behind the tail
const VORTEX_Y = 0.62;
const VORTEX_Z = 0.55;

// envelope grids: top surface y(x,|z|) and side surface z(x,y)
const ENX = 200, ENZ = 33;
const EX0 = -5.75, EX1 = 4.55;
const EDX = (EX1 - EX0) / (ENX - 1);
const EDZ = 1.0 / (ENZ - 1);
const ESN = 14;
const ESY0 = 0.16, ESY1 = 1.42;
const EDY = (ESY1 - ESY0) / (ESN - 1);

const envTop = new Float64Array(ENX * ENZ);
const envSide = new Float64Array(ENX * ESN);
const _e = { y: 0, z: 0, u: 0 };
const _p = new THREE.Vector3();
const lines = [];

// --- small helpers --------------------------------------------------------
function hash01(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}
function gauss(x, c, w) { const t = (x - c) / w; return Math.exp(-t * t); }
function softMax(a, b, k) { return 0.5 * (a + b + Math.sqrt((a - b) * (a - b) + k * k)); }

function gaussKernel(sigma) {
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float64Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); k[i + r] = v; s += v; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  return { k, r };
}

function smoothLine(a, sigma) {
  const { k, r } = gaussKernel(sigma);
  const n = a.length;
  const tmp = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let t = -r; t <= r; t++) s += k[t + r] * a[clamp(i + t, 0, n - 1)];
    tmp[i] = s;
  }
  a.set(tmp);
}

function smoothGrid(src, nx, nz, sigmaX, sigmaZ, dx, dz) {
  const kx = gaussKernel(sigmaX / dx), kz = gaussKernel(sigmaZ / dz);
  const tmp = new Float64Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      let s = 0;
      for (let t = -kx.r; t <= kx.r; t++) s += kx.k[t + kx.r] * src[clamp(i + t, 0, nx - 1) * nz + j];
      tmp[i * nz + j] = s;
    }
  }
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      let s = 0;
      for (let t = -kz.r; t <= kz.r; t++) s += kz.k[t + kz.r] * tmp[i * nz + clamp(j + t, 0, nz - 1)];
      src[i * nz + j] = s;
    }
  }
}

// --- body envelope --------------------------------------------------------
function outlineZ(x) {
  return edgeAtX(clamp(x, XS0 + 0.10, XS1 - 0.10), _e).z;
}
function rawTopY(x, az) {
  const xc = clamp(x, XS0, XS1);
  if (az > outlineZ(xc)) return 0;
  if (xc > 0.86) return bonnetPoint(xc, az, _p).y;
  if (xc > -1.87) return glassPoint(xc, glassQz(xc, az), _p).y;
  return deckPoint(xc, az, _p).y;
}
function rawSideZ(x, y) {
  const xc = clamp(x, XS0, XS1);
  const uv = sideUV(xc, y);
  skinPoint(uv[0], uv[1], _p);
  return _p.z;
}

function buildEnvelope() {
  // top surface y(x, |z|)
  let lastXc = 1e9;
  const col = new Float64Array(ENZ);
  for (let i = 0; i < ENX; i++) {
    const xc = clamp(EX0 + i * EDX, XS0, XS1);
    if (Math.abs(xc - lastXc) > 1e-9) {
      for (let j = 0; j < ENZ; j++) col[j] = rawTopY(xc, j * EDZ);
      lastXc = xc;
    }
    for (let j = 0; j < ENZ; j++) envTop[i * ENZ + j] = col[j];
  }
  smoothGrid(envTop, ENX, ENZ, 0.12, 0.03, EDX, EDZ);

  // side surface z(x, y)
  lastXc = 1e9;
  const scol = new Float64Array(ESN);
  for (let i = 0; i < ENX; i++) {
    const xc = clamp(EX0 + i * EDX, XS0, XS1);
    if (Math.abs(xc - lastXc) > 1e-9) {
      for (let j = 0; j < ESN; j++) scol[j] = rawSideZ(xc, ESY0 + j * EDY);
      lastXc = xc;
    }
    for (let j = 0; j < ESN; j++) envSide[i * ESN + j] = scol[j];
  }
  smoothGrid(envSide, ENX, ESN, 0.12, 0.03, EDX, EDY);

  // smooth decay outside the body: 0.7 m upstream, 1.3 m behind the tail
  for (let i = 0; i < ENX; i++) {
    const x = EX0 + i * EDX;
    let w = 1;
    if (x > XS1) w = 1 - smooth(0, UP_DECAY, x - XS1);
    else if (x < XS0) w = 1 - smooth(0, WAKE_DECAY, XS0 - x);
    if (w < 1) {
      for (let j = 0; j < ENZ; j++) envTop[i * ENZ + j] *= w;
      for (let j = 0; j < ESN; j++) envSide[i * ESN + j] *= w;
    }
  }
}

function envTopAt(x, az) {
  const fx = clamp((x - EX0) / EDX, 0, ENX - 1.001);
  const i = Math.floor(fx), tx = fx - i;
  const fz = clamp(az / EDZ, 0, ENZ - 1.001);
  const j = Math.floor(fz), tz = fz - j;
  const a = envTop[i * ENZ + j], b = envTop[(i + 1) * ENZ + j];
  const c = envTop[i * ENZ + j + 1], d = envTop[(i + 1) * ENZ + j + 1];
  return lerp(lerp(a, b, tx), lerp(c, d, tx), tz);
}
function envSideAt(x, y) {
  const fx = clamp((x - EX0) / EDX, 0, ENX - 1.001);
  const i = Math.floor(fx), tx = fx - i;
  const fy = clamp((y - ESY0) / EDY, 0, ESN - 1.001);
  const j = Math.floor(fy), ty = fy - j;
  const a = envSide[i * ESN + j], b = envSide[(i + 1) * ESN + j];
  const c = envSide[i * ESN + j + 1], d = envSide[(i + 1) * ESN + j + 1];
  return lerp(lerp(a, b, tx), lerp(c, d, tx), ty);
}

// --- local speed fields (1 = free stream) ---------------------------------
function speedA(x, cl) {
  let s = 1.0;
  s += 0.35 * gauss(x, 1.80, 0.35);                                  // bonnet edge
  s += 0.45 * gauss(x, 0.70, 0.30);                                  // front roof edge
  s -= 0.85 * gauss(x, 2.29, 0.18) * (1 - clamp(cl / 0.36, 0, 1));   // nose stagnation
  s -= 0.10 * gauss(x, -1.90, 0.50);
  s -= 0.55 * smooth(-2.35, -3.40, x);                               // wake
  return Math.max(0.20, s);
}
function speedB(x) {
  let s = 1.0;
  s += 0.20 * smooth(2.30, 1.60, x) * smooth(-2.20, -1.50, x);       // along the sides / floor
  s -= 0.15 * gauss(x, 2.20, 0.30);
  s -= 0.55 * smooth(-2.35, -3.40, x);
  return Math.max(0.20, s);
}
function speedD1(x) {
  let s = 1.0;
  s -= 0.55 * gauss(x, 2.20, 0.45);                                  // into the kidneys
  s += 0.25 * gauss(x, 1.00, 0.40);                                  // out under the engine
  return Math.max(0.15, s);
}
function speedD2(x) {
  let s = 1.0;
  s += 0.20 * gauss(x, 1.40, 0.50);                                  // past the discs
  s -= 0.30 * gauss(x, 2.20, 0.30);
  s -= 0.55 * smooth(-2.35, -3.40, x);
  return Math.max(0.20, s);
}

// --- line construction ----------------------------------------------------
function addLine(x0, x1, y, z, sp, wake) {
  const seed = hash01(lines.length * 3.71 + 1.3);
  smoothLine(y, 1.3);
  smoothLine(z, 1.3);
  lines.push({ x0, x1, y, z, sp, seed, wake });
}

function buildLines() {
  lines.length = 0;

  // (a) over the car: 9 lateral positions x 4 clearances
  const CLA = [0.035, 0.10, 0.20, 0.36];
  const YFA = [0.62, 0.73, 0.86, 1.05];
  for (let iz = 0; iz < 9; iz++) {
    const z0 = -0.72 + 0.18 * iz;
    for (let ic = 0; ic < 4; ic++) {
      const cl = CLA[ic], yf = YFA[ic];
      const y = new Float64Array(NS), z = new Float64Array(NS), sp = new Float64Array(NS);
      for (let i = 0; i < NS; i++) {
        const x = lerp(X_UP, X_DOWN, i / (NS - 1));
        const zz = z0 * (1 + 0.10 * gauss(x, 0.45, 0.70));   // slight spread at the screen
        z[i] = zz;
        y[i] = softMax(yf, envTopAt(x, Math.abs(zz)) + cl, 0.06);
        sp[i] = speedA(x, cl);
      }
      addLine(X_UP, X_DOWN, y, z, sp, true);
    }
  }

  // (b) along the sides: both sides x 5 heights x 3 clearances
  const YB = [0.30, 0.46, 0.62, 0.78, 0.92];
  const CLB = [0.03, 0.10, 0.22];
  for (let s = -1; s <= 1; s += 2) {
    for (let ih = 0; ih < 5; ih++) {
      for (let ic = 0; ic < 3; ic++) {
        const y0 = YB[ih], cl = CLB[ic];
        const zUp = 0.45 + 0.65 * (0.55 * ih / 4 + 0.45 * ic / 2);
        const y = new Float64Array(NS), z = new Float64Array(NS), sp = new Float64Array(NS);
        for (let i = 0; i < NS; i++) {
          const x = lerp(X_UP, X_DOWN, i / (NS - 1));
          const top = envTopAt(x, 0);
          const ye = Math.min(y0, Math.max(0.18, top - 0.03));
          let zz = envSideAt(x, ye) + cl;
          if (x > XN) zz = lerp(zUp, zz, 1 - smooth(0, UP_DECAY, x - XN));
          else if (x < XT) zz = lerp(zz * 0.45, zz, 1 - smooth(0, WAKE_DECAY, XT - x));
          z[i] = s * zz;
          y[i] = y0;
          sp[i] = speedB(x);
        }
        addLine(X_UP, X_DOWN, y, z, sp, true);
      }
    }
  }

  // (c) under the floor: 5 lines rising in the diffuser
  for (let ic = 0; ic < 5; ic++) {
    const y0 = 0.06 + 0.01 * ic;
    const z0 = -0.5 + 0.25 * ic;
    const y = new Float64Array(NS), z = new Float64Array(NS), sp = new Float64Array(NS);
    for (let i = 0; i < NS; i++) {
      const x = lerp(X_UP, X_DOWN, i / (NS - 1));
      y[i] = y0 + 0.45 * smooth(-1.90, -3.40, x);
      z[i] = z0 * (1 - 0.30 * smooth(-2.40, -4.00, x));
      sp[i] = speedB(x);
    }
    addLine(X_UP, X_DOWN, y, z, sp, true);
  }

  // (d1) into the two kidneys, through the radiator, out under the engine
  for (let s = -1; s <= 1; s += 2) {
    for (let iy = 0; iy < 3; iy++) {
      const y0 = 0.45 + 0.10 * iy;
      const y = new Float64Array(NS), z = new Float64Array(NS), sp = new Float64Array(NS);
      for (let i = 0; i < NS; i++) {
        const x = lerp(X_UP, 0.70, i / (NS - 1));
        const down = smooth(2.00, 1.20, x);
        y[i] = lerp(y0, 0.10, down);
        z[i] = s * lerp(0.15, 0.22, down);
        sp[i] = speedD1(x);
      }
      addLine(X_UP, 0.70, y, z, sp, false);
    }
  }

  // (d2) into the outer intakes, past the discs, out through the arches
  for (let s = -1; s <= 1; s += 2) {
    for (let k = 0; k < 2; k++) {
      const dy = k * 0.05, dz = k * 0.04;
      const y = new Float64Array(NS), z = new Float64Array(NS), sp = new Float64Array(NS);
      for (let i = 0; i < NS; i++) {
        const x = lerp(X_UP, X_DOWN, i / (NS - 1));
        let zz;
        if (x > 2.60) zz = lerp(0.62 + dz, 0.82 + dz, smooth(2.60, 4.40, x));
        else if (x > 1.50) zz = lerp(0.62 + dz, 0.75 + dz, smooth(2.60, 1.50, x));
        else if (x > 1.00) zz = lerp(0.75 + dz, 0.95 + dz, smooth(1.50, 1.00, x));
        else zz = 0.95 + dz;
        if (x < XT) zz = lerp(zz * 0.5, zz, 1 - smooth(0, WAKE_DECAY, XT - x));
        z[i] = s * zz;
        y[i] = x > 1.50
          ? lerp(0.40 + dy, 0.36 + dy, smooth(2.60, 1.50, x))
          : lerp(0.36 + dy, 0.42 + dy, smooth(1.50, 1.00, x));
        sp[i] = speedD2(x);
      }
      addLine(X_UP, X_DOWN, y, z, sp, false);
    }
  }
}

// (e) growing swirl behind the tail: two counter-rotating trailing vortices
function applyWake() {
  for (const L of lines) {
    if (!L.wake) continue;
    const amp = lerp(0.10, 0.16, hash01(L.seed * 7.31 + 0.7));
    const phase = (hash01(L.seed * 11.17 + 2.1) - 0.5) * 0.7;
    for (let i = 0; i < NS; i++) {
      const x = lerp(L.x0, L.x1, i / (NS - 1));
      if (x > WAKE_X) continue;
      const grow = smooth(WAKE_X, WAKE_X - 1.8, x);
      const y = L.y[i], z = L.z[i];
      const coreZ = z >= 0 ? VORTEX_Z : -VORTEX_Z;
      const dir = z >= 0 ? 1 : -1;
      const dy = y - VORTEX_Y, dz = z - coreZ;
      const r = Math.hypot(dy, dz);
      if (r < 1e-4) continue;
      const ang = Math.atan2(dy, dz);
      const rot = (dir * amp) / Math.max(r, 0.10) + phase;
      const nr = r * (1 - 0.10 * grow);
      const ty = VORTEX_Y + nr * Math.sin(ang + rot * grow);
      const tz = coreZ + nr * Math.cos(ang + rot * grow);
      L.y[i] = lerp(y, ty, grow);
      L.z[i] = lerp(z, tz, grow);
    }
  }
}

// arc time: tau = integral ds / v, so dashes really move faster where air is fast
function computeTau() {
  for (const L of lines) {
    const tau = new Float64Array(NS);
    let acc = 0;
    let px = L.x0, py = L.y[0], pz = L.z[0];
    for (let i = 1; i < NS; i++) {
      const x = lerp(L.x0, L.x1, i / (NS - 1));
      const ds = Math.hypot(x - px, L.y[i] - py, L.z[i] - pz);
      acc += ds / Math.max(0.15, L.sp[i]);
      tau[i] = acc;
      px = x; py = L.y[i]; pz = L.z[i];
    }
    L.tau = tau;
  }
}

// --- geometry: one ribbon strip per line, two vertices per sample ---------
function buildGeometry() {
  const total = lines.length;
  const vcount = total * NS * 2;
  const pos = new Float32Array(vcount * 3);
  const nor = new Float32Array(vcount * 3);
  const uvs = new Float32Array(vcount * 2);
  const tan = new Float32Array(vcount * 3);
  const sid = new Float32Array(vcount);
  const tau = new Float32Array(vcount);
  const spd = new Float32Array(vcount);
  const sed = new Float32Array(vcount);
  const idx = new Uint32Array(total * (NS - 1) * 6);

  let v = 0, ii = 0;
  for (let L = 0; L < total; L++) {
    const ln = lines[L];
    for (let i = 0; i < NS; i++) {
      const x = lerp(ln.x0, ln.x1, i / (NS - 1));
      const y = ln.y[i], z = ln.z[i];
      const i0 = Math.max(0, i - 1), i1 = Math.min(NS - 1, i + 1);
      let tx = lerp(ln.x0, ln.x1, i1 / (NS - 1)) - lerp(ln.x0, ln.x1, i0 / (NS - 1));
      let ty = ln.y[i1] - ln.y[i0];
      let tz = ln.z[i1] - ln.z[i0];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;
      for (let s = 0; s < 2; s++) {
        pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z;
        nor[v * 3] = 0; nor[v * 3 + 1] = 1; nor[v * 3 + 2] = 0;
        uvs[v * 2] = i / (NS - 1); uvs[v * 2 + 1] = s;
        tan[v * 3] = tx; tan[v * 3 + 1] = ty; tan[v * 3 + 2] = tz;
        sid[v] = s === 0 ? -1 : 1;
        tau[v] = ln.tau[i]; spd[v] = ln.sp[i]; sed[v] = ln.seed;
        v++;
      }
    }
    const base = L * NS * 2;
    for (let i = 0; i < NS - 1; i++) {
      const a = base + i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx[ii++] = a; idx[ii++] = b; idx[ii++] = c;
      idx[ii++] = b; idx[ii++] = d; idx[ii++] = c;
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.setAttribute('aTangent', new THREE.BufferAttribute(tan, 3));
  g.setAttribute('aSide', new THREE.BufferAttribute(sid, 1));
  g.setAttribute('aTau', new THREE.BufferAttribute(tau, 1));
  g.setAttribute('aSpeed', new THREE.BufferAttribute(spd, 1));
  g.setAttribute('aSeed', new THREE.BufferAttribute(sed, 1));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}

// --- shaders --------------------------------------------------------------
const VERT = /* glsl */`
uniform vec2 uRes;
uniform float uPx;
attribute vec3 aTangent;
attribute float aSide;
attribute float aTau;
attribute float aSpeed;
attribute float aSeed;
varying float vTau;
varying float vSpeed;
varying float vU;
varying float vSide;
varying float vSeed;

void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 t = (modelViewMatrix * vec4(aTangent, 0.0)).xyz;
  float tl = length(t);
  t = tl > 1e-6 ? t / tl : vec3(1.0, 0.0, 0.0);
  vec3 vd = normalize(-mv.xyz + vec3(0.0, 0.0, 1e-5));
  vec3 perp = cross(t, vd);
  float pl = length(perp);
  perp = pl > 1e-6 ? perp / pl : vec3(0.0, 1.0, 0.0);

  float dist = max(-mv.z, 0.05);
  float tanHalf = 1.0 / max(projectionMatrix[1][1], 1e-4);
  float pxWorld = 2.0 * dist * tanHalf / max(uRes.y, 1.0);
  mv.xyz += perp * aSide * (uPx * 0.5) * pxWorld;

  gl_Position = projectionMatrix * mv;
  vTau = aTau;
  vSpeed = aSpeed;
  vU = uv.x;
  vSide = aSide;
  vSeed = aSeed;
}
`;

const FRAG = /* glsl */`
uniform float uPhase;
uniform float uK;
varying float vTau;
varying float vSpeed;
varying float vU;
varying float vSide;
varying float vSeed;

vec3 srgb2lin(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}

void main() {
  float d = abs(vSide);
  float line = 1.0 - smoothstep(0.42, 1.0, d);

  float t = vTau - uPhase + vSeed * 6.2831853;
  float f = fract(t / 0.9);
  float dash = 0.0;
  if (f < 0.55) {
    float h = f / 0.55;
    dash = h * h * (1.0 - smoothstep(0.96, 1.0, h));   // tail fades, head crisp
  }

  vec3 slow = srgb2lin(vec3(0.1647, 0.3098, 0.6902));  // #2a4fb0
  vec3 free = srgb2lin(vec3(0.1059, 0.6039, 0.6275));  // #1b9aa0
  vec3 fast = srgb2lin(vec3(0.8863, 0.3333, 0.1686));  // #e2552b
  vec3 col = mix(slow, free, smoothstep(0.45, 1.0, vSpeed));
  col = mix(col, fast, smoothstep(1.05, 1.45, vSpeed));

  float ends = smoothstep(0.0, 0.05, vU) * (1.0 - smoothstep(0.93, 1.0, vU));
  float a = clamp((0.16 * line + 0.80 * dash * line) * ends * uK, 0.0, 1.0);

  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb *= gl_FragColor.a;   // premultiplied output
}
`;

const material = new THREE.ShaderMaterial({
  uniforms: {
    uRes: { value: new THREE.Vector2(1280, 720) },
    uPx: { value: 2.2 },
    uPhase: { value: 0 },
    uK: { value: 1 },
  },
  vertexShader: VERT,
  fragmentShader: FRAG,
  transparent: true,
  depthTest: true,
  depthWrite: false,
  side: THREE.FrontSide,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  blendEquationAlpha: THREE.AddEquation,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
});

// --- public ---------------------------------------------------------------
export function createAirflow() {
  buildEnvelope();
  buildLines();
  applyWake();
  computeTau();

  const geometry = buildGeometry();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'airflow-ribbons';
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;

  const group = new THREE.Group();
  group.name = 'airflow';
  group.add(mesh);

  let drawn = lines.length;
  let phase = 0;
  let lastW = -1, lastH = -1;
  geometry.setDrawRange(0, drawn * (NS - 1) * 6);

  function setCount(n) {
    drawn = clamp(Math.round(n), 0, lines.length);
    geometry.setDrawRange(0, drawn * (NS - 1) * 6);
  }

  function update(dt, S, k) {
    const kmh = (S && typeof S.speedKmh === 'number') ? S.speedKmh : 0;
    // wind-tunnel minimum: never slower than the rate at 100 km/h
    const rate = Math.max(lerp(0.35, 2.2, clamp(kmh / 250, 0, 1)), lerp(0.35, 2.2, 0.4));
    phase += dt * rate;
    material.uniforms.uPhase.value = phase;
    material.uniforms.uK.value = k;

    if (typeof window !== 'undefined') {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = Math.max(1, Math.round(window.innerWidth * dpr));
      const H = Math.max(1, Math.round(window.innerHeight * dpr));
      if (W !== lastW || H !== lastH) {
        material.uniforms.uRes.value.set(W, H);
        lastW = W; lastH = H;
      }
    }

    group.visible = k > 0 && drawn > 0;
  }

  return { group, update, setCount };
}
