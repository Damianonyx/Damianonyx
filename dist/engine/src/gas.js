import * as THREE from 'three';
import { G, CYL, theta, pinY, wrap, intakeFlow, exhaustFlow, fill, burnAt } from './cycle.js';

THREE.ColorManagement.enabled = false;

const SEG = 64;
const RINGS = 10;
const SIDE_ROWS = 6;
const DISC_R = 0.97;
const IN_CYL_COUNT = 150;
const IN_TOTAL = IN_CYL_COUNT * 4;
const FLOW_IN_PER = 70;
const FLOW_EX_PER = 80;
const FLOW_TOTAL = (FLOW_IN_PER + FLOW_EX_PER) * 4;
const PATH_SAMPLES = 200;

const C_BLUE = new THREE.Color('#2f6db3');
const C_OCHRE = new THREE.Color('#cc8a1c');
const C_DEEP = new THREE.Color('#b8700f');
const C_RED = new THREE.Color('#d23a22');
const C_COOL = new THREE.Color('#b5452f');
const C_GREY = new THREE.Color('#85898e');
const C_CORE = new THREE.Color('#ffb84d');
const C_FLAME = new THREE.Color('#d23a22');
const C_PART_BLUE = new THREE.Color('#1d4f8a');
const C_PART_OCHRE = new THREE.Color('#8a5a08');
const C_PART_RED = new THREE.Color('#d23a22');
const C_PART_GREY = new THREE.Color('#55595e');
const C_FLOW_IN = new THREE.Color('#2f6db3');
const C_FLOW_HOT = new THREE.Color('#d8452a');
const C_FLOW_GREY = new THREE.Color('#6f7479');

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function mulberry32(seed) {
  return function () {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleCurve(curve, n) {
  const arr = new Float32Array(n * 3);
  const p = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    curve.getPointAt(i / (n - 1), p);
    arr[i * 3] = p.x;
    arr[i * 3 + 1] = p.y;
    arr[i * 3 + 2] = p.z;
  }
  return arr;
}

function computeGasState(th, cycle, outColor, st) {
  const b = burnAt(cycle, th);
  // The burn colour and density fade in and out at the two burn endpoints.
  const burnWeight = smoothstep(0, 0.1, b) * (1 - smoothstep(0.9, 1, b));

  // One continuous colour path around the whole 720 degree cycle.
  if (th < 360) {
    outColor.copy(C_BLUE).lerp(C_OCHRE, smoothstep(170, 215, th));
    outColor.lerp(C_DEEP, smoothstep(215, 350, th));
  } else if (th < 500) {
    outColor.copy(C_DEEP).lerp(C_COOL, smoothstep(360, 500, th));
  } else if (th < 560) {
    outColor.copy(C_COOL).lerp(C_GREY, smoothstep(500, 560, th));
  } else if (th < 700) {
    outColor.copy(C_GREY);
  } else {
    outColor.copy(C_GREY).lerp(C_BLUE, smoothstep(700, 720, th));
  }
  outColor.lerp(C_RED, burnWeight);

  let density;
  if (th < 180) {
    density = 0.42 + 0.13 * (th / 180);
  } else if (th < 360) {
    density = 0.55 + 0.33 * ((th - 180) / 180);
  } else if (th < 540) {
    const ignition = smoothstep(360, 380, th);
    const blowdown = smoothstep(500, 540, th);
    const powerDensity = 0.88 + 0.04 * ignition;
    density = powerDensity * (1 - blowdown) + 0.60 * blowdown;
  } else {
    const exhaust = smoothstep(540, 700, th);
    const wrapMix = smoothstep(700, 720, th);
    const exhaustDensity = 0.60 + (0.38 - 0.60) * exhaust;
    density = exhaustDensity * (1 - wrapMix) + 0.42 * wrapMix;
  }
  density += (0.92 - density) * burnWeight;

  st.flameR = 0;
  st.flameOn = 0;
  st.core = 0;
  if (b > 0 && b < 1) {
    st.flameR = Math.pow(b, 1 / 3) * 1.9;
    st.flameOn = burnWeight;
    st.core = Math.max(0, 1 - b * 2);
  }
  st.density = density;
}

function setParticleColor(th, burn, outColor) {
  const burnMix = smoothstep(0, 1, burn);
  if (th < 500) {
    outColor.copy(C_PART_BLUE).lerp(C_PART_OCHRE, smoothstep(170, 215, th));
    outColor.lerp(C_PART_RED, burnMix);
  } else if (th < 560) {
    outColor.copy(C_PART_OCHRE).lerp(C_PART_RED, burnMix);
    outColor.lerp(C_PART_GREY, smoothstep(500, 560, th));
  } else if (th < 700) {
    outColor.copy(C_PART_GREY);
  } else {
    outColor.copy(C_PART_GREY).lerp(C_PART_BLUE, smoothstep(700, 720, th));
  }
}

function buildGasGeometry() {
  const positions = [];
  const normals = [];
  const tops = [];
  const indices = [];
  function addVertex(x, y, z, nx, ny, nz, top) {
    const i = positions.length / 3;
    positions.push(x, y, z);
    normals.push(nx, ny, nz);
    tops.push(top);
    return i;
  }

  const topCenter = addVertex(0, 0, 0, 0, 1, 0, 1);
  const topRings = [];
  for (let j = 1; j <= RINGS; j++) {
    const rad = DISC_R * j / RINGS;
    const ring = [];
    for (let s = 0; s < SEG; s++) {
      const a = s / SEG * Math.PI * 2;
      ring.push(addVertex(rad * Math.cos(a), 0, rad * Math.sin(a), 0, 1, 0, 1));
    }
    topRings.push(ring);
  }
  for (let s = 0; s < SEG; s++) {
    const s2 = (s + 1) % SEG;
    indices.push(topCenter, topRings[0][s2], topRings[0][s]);
  }
  for (let j = 0; j < RINGS - 1; j++) {
    const r0 = topRings[j], r1 = topRings[j + 1];
    for (let s = 0; s < SEG; s++) {
      const s2 = (s + 1) % SEG;
      indices.push(r0[s], r0[s2], r1[s2]);
      indices.push(r0[s], r1[s2], r1[s]);
    }
  }

  const sideRows = [];
  for (let r = 0; r <= SIDE_ROWS; r++) {
    const top = r / SIDE_ROWS;
    const row = [];
    for (let s = 0; s < SEG; s++) {
      const a = s / SEG * Math.PI * 2;
      row.push(addVertex(DISC_R * Math.cos(a), 0, DISC_R * Math.sin(a), Math.cos(a), 0, Math.sin(a), top));
    }
    sideRows.push(row);
  }
  for (let r = 0; r < SIDE_ROWS; r++) {
    const row0 = sideRows[r], row1 = sideRows[r + 1];
    for (let s = 0; s < SEG; s++) {
      const s2 = (s + 1) % SEG;
      indices.push(row0[s], row1[s], row1[s2]);
      indices.push(row0[s], row1[s2], row0[s2]);
    }
  }

  const botCenter = addVertex(0, 0, 0, 0, -1, 0, 0);
  const botRings = [];
  for (let j = 1; j <= RINGS; j++) {
    const rad = DISC_R * j / RINGS;
    const ring = [];
    for (let s = 0; s < SEG; s++) {
      const a = s / SEG * Math.PI * 2;
      ring.push(addVertex(rad * Math.cos(a), 0, rad * Math.sin(a), 0, -1, 0, 0));
    }
    botRings.push(ring);
  }
  for (let s = 0; s < SEG; s++) {
    const s2 = (s + 1) % SEG;
    indices.push(botCenter, botRings[0][s], botRings[0][s2]);
  }
  for (let j = 0; j < RINGS - 1; j++) {
    const r0 = botRings[j], r1 = botRings[j + 1];
    for (let s = 0; s < SEG; s++) {
      const s2 = (s + 1) % SEG;
      indices.push(r0[s], r1[s2], r0[s2]);
      indices.push(r0[s], r1[s], r1[s2]);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('aTop', new THREE.Float32BufferAttribute(tops, 1));
  geo.setIndex(indices);
  return geo;
}

const gasVert = `
uniform float uCrown;
attribute float aTop;
varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vLocal;
void main() {
  vec3 pos = position;
  float yBottom = uCrown;
  float yTop = 5.25 + 0.45 * (1.0 - abs(pos.z)) - 0.02;
  pos.y = mix(yBottom, yTop, aTop);
  vLocal = pos;
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  vViewPos = mv.xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mv;
}
`;

const gasFrag = `
uniform vec3 uColor;
uniform vec3 uFlameColor;
uniform vec3 uCoreColor;
uniform float uFlameR;
uniform float uFlameOn;
uniform float uCore;
uniform float uAlpha;
uniform float uFade;
uniform float uCrown;
varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vLocal;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(-vViewPos);
  float rim = pow(1.0 - abs(dot(N, V)), 1.5);
  vec3 col = uColor;
  float d = distance(vLocal, vec3(0.0, 5.6, 0.0));
  float inside = uFlameOn * (1.0 - smoothstep(uFlameR - 0.05, uFlameR + 0.02, d));
  col = mix(col, uFlameColor, inside);
  float core = inside * uCore * pow(clamp(1.0 - d / max(uFlameR, 0.001), 0.0, 1.0), 0.65);
  col = mix(col, uCoreColor, core * 0.95);
  float edge = uFlameOn * exp(-pow((d - uFlameR) / 0.04, 2.0));
  col = mix(col, vec3(1.0, 0.85, 0.5), edge * 0.7);
  col *= 1.0 - 0.35 * rim;
  float bl = smoothstep(0.06, 0.0, vLocal.y - uCrown);
  col *= 1.0 - 0.35 * bl;
  gl_FragColor = vec4(col, uAlpha * uFade);
}
`;

function makeGasMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCrown: { value: 0 },
      uColor: { value: new THREE.Color() },
      uFlameColor: { value: C_FLAME.clone() },
      uCoreColor: { value: C_CORE.clone() },
      uFlameR: { value: 0 },
      uFlameOn: { value: 0 },
      uCore: { value: 0 },
      uAlpha: { value: 1 },
      uFade: { value: 1 },
    },
    vertexShader: gasVert,
    fragmentShader: gasFrag,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
}

const pointsVert = `
attribute vec3 aColor;
attribute float aSize;
attribute float aAlpha;
uniform float uScale;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vColor = aColor;
  vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uScale * (34.0 / -mv.z);
  gl_Position = projectionMatrix * mv;
}
`;

const pointsFrag = `
uniform float uFade;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  if (d > 0.5) discard;
  float aa = smoothstep(0.5, 0.4, d);
  float rim = smoothstep(0.3, 0.5, d);
  vec3 col = vColor * (1.0 - 0.35 * rim);
  gl_FragColor = vec4(col, vAlpha * uFade * aa);
}
`;

function makePointsMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 1 }, uFade: { value: 1 } },
    vertexShader: pointsVert,
    fragmentShader: pointsFrag,
    transparent: true,
    depthWrite: false,
    depthTest: true,
  });
}

const sparkVert = `
uniform float uSize;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vec4 mvPosition = mvCenter + vec4(position.xy * uSize, 0.0, 0.0);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const sparkFrag = `
uniform float uIntensity;
uniform float uSeed;
varying vec2 vUv;
float hash(float n) { return fract(sin(n) * 43758.5453123); }
void main() {
  vec2 c = vUv - 0.5;
  float r = length(c);
  float a = atan(c.y, c.x);
  float star = 0.0;
  float outline = 0.0;
  for (int k = 0; k < 8; k++) {
    float fk = float(k);
    float seed = uSeed + fk * 17.0;
    float jitter = (hash(seed) - 0.5) * 0.12;
    float rayA = fk * 0.7853981634 + jitter;
    float angleDiff = abs(atan(sin(a - rayA), cos(a - rayA)));
    float len = 0.34 + 0.14 * hash(seed + 2.0);
    float halfWidth = 0.055 * (1.0 - r / len);
    float margin = halfWidth - angleDiff * r;
    float solid = step(0.0, margin);
    float border = 1.0 - smoothstep(0.006, 0.012, abs(margin));
    star = max(star, solid);
    outline = max(outline, border);
  }
  float core = 1.0 - smoothstep(0.045, 0.075, r);
  vec3 col = vec3(1.0, 0.823529, 0.235294);
  col = mix(col, vec3(0.847059, 0.392157, 0.109804), outline);
  col = mix(col, vec3(1.0), core);
  float alpha = max(max(star, outline), core) * uIntensity;
  if (alpha < 0.001) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

function makeSparkMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uSize: { value: 1.5 }, uIntensity: { value: 0 }, uSeed: { value: 0 } },
    vertexShader: sparkVert,
    fragmentShader: sparkFrag,
    transparent: true,
    depthWrite: false,
    depthTest: false,
  });
}

export function buildGas(paths) {
  const group = new THREE.Group();
  const gasGroup = new THREE.Group();
  group.add(gasGroup);
  const random = mulberry32(0x5EEDA11);

  const gasGeo = buildGasGeometry();
  const gasMats = [];
  for (let i = 0; i < 4; i++) {
    const mat = makeGasMaterial();
    const mesh = new THREE.Mesh(gasGeo, mat);
    mesh.position.set(CYL[i].x, 0, 0);
    mesh.renderOrder = 5;
    mesh.frustumCulled = false;
    gasGroup.add(mesh);
    gasMats.push(mat);
  }

  const inPos = new Float32Array(IN_TOTAL * 3);
  const inCol = new Float32Array(IN_TOTAL * 3);
  const inSize = new Float32Array(IN_TOTAL);
  const inAlpha = new Float32Array(IN_TOTAL);
  const pAng = new Float32Array(IN_TOTAL);
  const pRad = new Float32Array(IN_TOTAL);
  const pH = new Float32Array(IN_TOTAL);
  const pRank = new Float32Array(IN_TOTAL);
  const pSpark = new Float32Array(IN_TOTAL);
  const pSign = new Float32Array(IN_TOTAL);
  for (let i = 0; i < IN_TOTAL; i++) {
    pAng[i] = random() * Math.PI * 2;
    pRad[i] = Math.sqrt(random()) * 0.88;
    pH[i] = random();
    pRank[i] = random();
    pSpark[i] = random();
    pSign[i] = (i % 2 === 0) ? -1 : 1;
    inSize[i] = 4.2;
  }
  const inGeo = new THREE.BufferGeometry();
  inGeo.setAttribute('position', new THREE.BufferAttribute(inPos, 3).setUsage(THREE.DynamicDrawUsage));
  inGeo.setAttribute('aColor', new THREE.BufferAttribute(inCol, 3).setUsage(THREE.DynamicDrawUsage));
  inGeo.setAttribute('aSize', new THREE.BufferAttribute(inSize, 1).setUsage(THREE.DynamicDrawUsage));
  inGeo.setAttribute('aAlpha', new THREE.BufferAttribute(inAlpha, 1).setUsage(THREE.DynamicDrawUsage));
  const pointsMat = makePointsMaterial();
  const inPoints = new THREE.Points(inGeo, pointsMat);
  inPoints.frustumCulled = false;
  inPoints.renderOrder = 6;
  gasGroup.add(inPoints);

  const intakeTables = [];
  const exhaustTables = [];
  for (let i = 0; i < 4; i++) {
    intakeTables.push(sampleCurve(paths.intake[i], PATH_SAMPLES));
    exhaustTables.push(sampleCurve(paths.exhaust[i], PATH_SAMPLES));
  }

  const flowPos = new Float32Array(FLOW_TOTAL * 3);
  const flowCol = new Float32Array(FLOW_TOTAL * 3);
  const flowSize = new Float32Array(FLOW_TOTAL);
  const flowAlpha = new Float32Array(FLOW_TOTAL);
  const fType = new Uint8Array(FLOW_TOTAL);
  const fCyl = new Uint8Array(FLOW_TOTAL);
  const fPhase = new Float32Array(FLOW_TOTAL);
  const fOff = new Float32Array(FLOW_TOTAL * 3);
  let fi = 0;
  for (let i = 0; i < 4; i++) {
    for (let k = 0; k < FLOW_IN_PER; k++) {
      fType[fi] = 0; fCyl[fi] = i; fPhase[fi] = random();
      const r = 0.17 * Math.sqrt(random());
      const th = random() * Math.PI * 2;
      const ph = Math.acos(2 * random() - 1);
      fOff[fi * 3] = r * Math.sin(ph) * Math.cos(th);
      fOff[fi * 3 + 1] = r * Math.sin(ph) * Math.sin(th);
      fOff[fi * 3 + 2] = r * Math.cos(ph);
      flowSize[fi] = 5.0;
      fi++;
    }
    for (let k = 0; k < FLOW_EX_PER; k++) {
      fType[fi] = 1; fCyl[fi] = i; fPhase[fi] = random();
      const r = 0.17 * Math.sqrt(random());
      const th = random() * Math.PI * 2;
      const ph = Math.acos(2 * random() - 1);
      fOff[fi * 3] = r * Math.sin(ph) * Math.cos(th);
      fOff[fi * 3 + 1] = r * Math.sin(ph) * Math.sin(th);
      fOff[fi * 3 + 2] = r * Math.cos(ph);
      flowSize[fi] = 5.0;
      fi++;
    }
  }
  const flowGeo = new THREE.BufferGeometry();
  flowGeo.setAttribute('position', new THREE.BufferAttribute(flowPos, 3).setUsage(THREE.DynamicDrawUsage));
  flowGeo.setAttribute('aColor', new THREE.BufferAttribute(flowCol, 3).setUsage(THREE.DynamicDrawUsage));
  flowGeo.setAttribute('aSize', new THREE.BufferAttribute(flowSize, 1).setUsage(THREE.DynamicDrawUsage));
  flowGeo.setAttribute('aAlpha', new THREE.BufferAttribute(flowAlpha, 1).setUsage(THREE.DynamicDrawUsage));
  const flowPoints = new THREE.Points(flowGeo, pointsMat);
  flowPoints.frustumCulled = false;
  flowPoints.renderOrder = 7;
  gasGroup.add(flowPoints);

  const sparkGeo = new THREE.PlaneGeometry(1, 1);
  const sparkMats = [];
  for (let i = 0; i < 4; i++) {
    const mat = makeSparkMaterial();
    mat.uniforms.uSeed.value = i * 13.0;
    const mesh = new THREE.Mesh(sparkGeo, mat);
    mesh.position.set(CYL[i].x, 5.59, 0.0);
    mesh.renderOrder = 20;
    mesh.frustumCulled = false;
    group.add(mesh);
    sparkMats.push(mat);
  }

  const gasStateCache = [
    { density: 0, flameR: 0, flameOn: 0, core: 0 },
    { density: 0, flameR: 0, flameOn: 0, core: 0 },
    { density: 0, flameR: 0, flameOn: 0, core: 0 },
    { density: 0, flameR: 0, flameOn: 0, core: 0 },
  ];
  const dotColor = new THREE.Color();

  let fade = 1;

  function update(s) {
    const target = s.show.gas ? 1 : 0;
    const dt = s.dt || 0;
    const maxStep = 5 * dt;
    if (fade < target) fade = Math.min(target, fade + maxStep);
    else if (fade > target) fade = Math.max(target, fade - maxStep);
    gasGroup.visible = fade > 0.001;

    for (let i = 0; i < 4; i++) {
      const a = s.A + CYL[i].offset;
      const th = theta(s.A, i);
      const crown = pinY(a) + G.crown + 0.01;
      const mat = gasMats[i];
      const u = mat.uniforms;
      u.uCrown.value = crown;
      computeGasState(th, s.cycle, u.uColor.value, gasStateCache[i]);
      const st = gasStateCache[i];
      u.uFlameR.value = st.flameR;
      u.uFlameOn.value = st.flameOn;
      u.uCore.value = st.core;
      const follow = (i === s.follow) ? 1.0 : 0.80;
      u.uAlpha.value = st.density * follow;
      u.uFade.value = fade;

      const sparkMat = sparkMats[i];
      const su = sparkMat.uniforms;
      const spark = s.cycle.spark;
      let d = th - spark;
      d = wrap(d + 360, 720) - 360;
      const W = Math.max(16, Math.abs(s.dA) * 1.2);
      let intensity = 0;
      if (d >= 0 && d <= W) {
        const t = d / W;
        intensity = 1 - smoothstep(0.6, 1, t);
      }
      su.uIntensity.value = intensity;
      su.uSize.value = (i === s.follow) ? 2.0 : 1.5;
    }

    for (let i = 0; i < IN_TOTAL; i++) {
      const cyl = Math.floor(i / IN_CYL_COUNT);
      const a = s.A + CYL[cyl].offset;
      const th = theta(s.A, cyl);
      const crownY = pinY(a) + G.crown;
      const fillV = fill(th);
      const rank = pRank[i];
      const burn = burnAt(s.cycle, th);
      let alpha = 0;
      if (rank < fillV) {
        alpha = 1 - smoothstep(fillV - 0.02, fillV, rank);
      }
      const swirl = s.A * 0.004 * (1 + rank);
      const ang = pAng[i] + swirl;
      const rad = pRad[i];
      let lx = rad * Math.cos(ang);
      let lz = rad * Math.sin(ang);
      const roofY = 5.25 + 0.45 * (1 - Math.abs(lz)) - 0.02;
      let y = crownY + 0.05 + pH[i] * (roofY - crownY - 0.1);
      let x = CYL[cyl].x + lx;
      let z = lz;
      if (th < 180) {
        const e = clamp((fillV - rank) * 6, 0, 1);
        const ease = e * e * (3 - 2 * e);
        const vx = CYL[cyl].x + pSign[i] * 0.42;
        const vy = 5.40;
        const vz = -0.45;
        x = vx + (x - vx) * ease;
        y = vy + (y - vy) * ease;
        z = vz + (z - vz) * ease;
      } else if (th >= 540) {
        const e = clamp((fillV - rank) * 6, 0, 1);
        const ease = e * e * (3 - 2 * e);
        const vx = CYL[cyl].x + pSign[i] * 0.42;
        const vy = 5.40;
        const vz = 0.45;
        x = vx + (x - vx) * ease;
        y = vy + (y - vy) * ease;
        z = vz + (z - vz) * ease;
      }
      if (burn > 0 && burn < 1) {
        const j = 0.03;
        x += j * Math.sin(s.A * 0.13 + i * 1.7);
        y += j * Math.sin(s.A * 0.17 + i * 2.3);
        z += j * Math.sin(s.A * 0.11 + i * 3.1);
      }
      inPos[i * 3] = x;
      inPos[i * 3 + 1] = y;
      inPos[i * 3 + 2] = z;
      setParticleColor(th, burn, dotColor);
      inCol[i * 3] = dotColor.r;
      inCol[i * 3 + 1] = dotColor.g;
      inCol[i * 3 + 2] = dotColor.b;
      inSize[i] = (cyl === s.follow) ? 5.0 : 4.2;
      inAlpha[i] = alpha;
    }
    inGeo.attributes.position.needsUpdate = true;
    inGeo.attributes.aColor.needsUpdate = true;
    inGeo.attributes.aSize.needsUpdate = true;
    inGeo.attributes.aAlpha.needsUpdate = true;

    for (let i = 0; i < FLOW_TOTAL; i++) {
      const cyl = fCyl[i];
      const type = fType[i];
      const F = type === 0 ? intakeFlow(s.A + CYL[cyl].offset) : exhaustFlow(s.A + CYL[cyl].offset);
      let f = (fPhase[i] + F) % 1;
      if (f < 0) f += 1;
      const table = type === 0 ? intakeTables[cyl] : exhaustTables[cyl];
      const idx = f * (PATH_SAMPLES - 1);
      const i0 = Math.floor(idx);
      const i1 = Math.min(i0 + 1, PATH_SAMPLES - 1);
      const t = idx - i0;
      const p0 = i0 * 3, p1 = i1 * 3;
      let x = table[p0] + (table[p1] - table[p0]) * t;
      let y = table[p0 + 1] + (table[p1 + 1] - table[p0 + 1]) * t;
      let z = table[p0 + 2] + (table[p1 + 2] - table[p0 + 2]) * t;
      let os = 1;
      if (type === 1 && f > 0.9) os = 1 + 2 * smoothstep(0.9, 1.0, f);
      x += fOff[i * 3] * os;
      y += fOff[i * 3 + 1] * os;
      z += fOff[i * 3 + 2] * os;
      flowPos[i * 3] = x; flowPos[i * 3 + 1] = y; flowPos[i * 3 + 2] = z;
      let cr, cg, cb;
      if (type === 0) {
        cr = C_FLOW_IN.r; cg = C_FLOW_IN.g; cb = C_FLOW_IN.b;
      } else {
        const t = smoothstep(0, 1 / 3, f);
        cr = C_FLOW_HOT.r + (C_FLOW_GREY.r - C_FLOW_HOT.r) * t;
        cg = C_FLOW_HOT.g + (C_FLOW_GREY.g - C_FLOW_HOT.g) * t;
        cb = C_FLOW_HOT.b + (C_FLOW_GREY.b - C_FLOW_HOT.b) * t;
      }
      flowCol[i * 3] = cr; flowCol[i * 3 + 1] = cg; flowCol[i * 3 + 2] = cb;
      if (type === 1) {
        flowSize[i] = 5.0 + 3.0 * smoothstep(0, 1, f);
      } else {
        flowSize[i] = 5.0;
      }
      let alpha = smoothstep(0, 0.06, f) * (1 - smoothstep(0.94, 1, f));
      if (type === 1) alpha *= 1 - 0.3 * f;
      flowAlpha[i] = alpha;
    }
    flowGeo.attributes.position.needsUpdate = true;
    flowGeo.attributes.aColor.needsUpdate = true;
    flowGeo.attributes.aSize.needsUpdate = true;
    flowGeo.attributes.aAlpha.needsUpdate = true;

    pointsMat.uniforms.uFade.value = fade;
  }

  function setSize(w, h, pixelRatio) {
    pointsMat.uniforms.uScale.value = pixelRatio * Math.max(0.6, Math.min(1.5, h / 700));
  }

  return { group, update, setSize, anchors: {} };
}
