import * as THREE from 'three';
import { merge } from './geom.js';
import { toon, ink } from './materials.js';

const MAX_CLOUDS = 16;

const COMMON = `
vec2 rot2(vec2 p, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec4 over(vec4 dst, vec4 src) {
  float a = src.a + dst.a * (1.0 - src.a);
  vec3 rgb = (src.rgb * src.a + dst.rgb * dst.a * (1.0 - src.a)) / max(a, 0.00001);
  return vec4(rgb, a);
}

float stroke(float d, float halfWidth, float aa) {
  return 1.0 - smoothstep(max(0.0, halfWidth - aa), halfWidth + aa, d);
}

float sdCapsule(vec2 p, vec2 a, vec2 b, float r) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - r;
}

float contactShadow(vec2 p, float psi, float h) {
  vec2 sp = rot2(p, -psi);
  float stretch = 1.0 + 0.8 * smoothstep(0.0, 80.0, h);
  sp.x /= stretch;

  float fus = 1.0 - smoothstep(-0.35, 1.1, sdCapsule(sp, vec2(-20.0, 0.0), vec2(17.0, 0.0), 1.3));
  float wr = 1.0 - smoothstep(-0.35, 1.1, sdCapsule(sp, vec2(2.5, 1.2), vec2(-5.5, 17.0), 1.15));
  float wl = 1.0 - smoothstep(-0.35, 1.1, sdCapsule(sp, vec2(2.5, -1.2), vec2(-5.5, -17.0), 1.15));
  float tr = 1.0 - smoothstep(-0.3, 0.9, sdCapsule(sp, vec2(-15.0, 0.0), vec2(-18.0, 6.0), 0.7));
  float tl = 1.0 - smoothstep(-0.3, 0.9, sdCapsule(sp, vec2(-15.0, 0.0), vec2(-18.0, -6.0), 0.7));

  float shape = 1.0 - (1.0 - fus) * (1.0 - wr);
  shape = 1.0 - (1.0 - shape) * (1.0 - wl);
  shape = 1.0 - (1.0 - shape) * (1.0 - tr);
  shape = 1.0 - (1.0 - shape) * (1.0 - tl);
  return 0.20 * (1.0 - smoothstep(0.0, 80.0, h)) * shape;
}
`;

const WORLD_VERT = `
varying vec2 vPos;
void main() {
  vPos = position.xz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const GROUND_FRAG = `
precision highp float;
varying vec2 vPos;
uniform float uK;
uniform float uOffset;
uniform float uPsi;
uniform float uH;
uniform vec3 uGrid;
uniform vec3 uWash;
uniform vec3 uInk;
${COMMON}

float gridLine(vec2 q, float spacing) {
  vec2 c = q / spacing;
  vec2 w = fwidth(c) * 1.2 + vec2(0.00001);
  vec2 d = abs(fract(c + 0.5) - 0.5) / w;
  return 1.0 - min(min(d.x, d.y), 1.0);
}

float gridLayer(vec2 q, float spacing) {
  float minor = gridLine(q, spacing);
  float major = gridLine(q, spacing * 4.0);
  minor = max(minor - major, 0.0);
  return clamp(minor * 0.55 + major * 0.90, 0.0, 1.0);
}

void main() {
  vec2 p = vPos;
  vec2 q = rot2(p, -uPsi) * uK + vec2(uOffset, 0.0);

  float l = log(max(uK, 1.0)) / log(4.0);
  float n = floor(l);
  float f = fract(l);
  float s0 = 50.0 * pow(4.0, n) / max(uK, 0.0001);
  float s1 = s0 * 4.0;
  float gridMix = smoothstep(0.30, 0.70, f);
  float gridAlpha = mix(gridLayer(q, s0), gridLayer(q, s1), gridMix);

  float coarse = s0 * 4.0;
  vec2 cell = floor(q / coarse);
  vec2 cf = fract(q / coarse);
  float parcel = step(0.80, hash21(cell));
  float h1 = hash21(cell + vec2(3.1, 7.7));
  float h2 = hash21(cell + vec2(11.4, 1.9));
  vec2 lo = vec2(0.10 + 0.08 * h1, 0.10 + 0.08 * h2);
  vec2 hi = vec2(0.90 - 0.08 * h2, 0.90 - 0.08 * h1);
  float rect = step(lo.x, cf.x) * step(cf.x, hi.x) * step(lo.y, cf.y) * step(cf.y, hi.y);
  float hc = (q.x + q.y) / 6.0;
  float hfr = fract(hc);
  float hd = min(hfr, 1.0 - hfr);
  float hatch = 1.0 - smoothstep(0.0, fwidth(hc) * 1.2 + 0.002, hd);
  float parcelAlpha = 0.25 * parcel * rect * hatch;

  vec2 gp = q / s0;
  vec2 gid = floor(gp + 0.5);
  vec2 gd = abs(fract(gp + 0.5) - 0.5) * s0;
  float aa = max(fwidth(q.x), fwidth(q.y)) * 1.2 + 0.01;
  float horiz = stroke(gd.y, 0.45, aa) * (1.0 - smoothstep(4.0, 4.0 + aa, gd.x));
  float vert = stroke(gd.x, 0.45, aa) * (1.0 - smoothstep(4.0, 4.0 + aa, gd.y));
  float plus = max(horiz, vert);
  float surveyAlpha = 0.38 * plus * step(0.93, hash21(gid));

  float shadowAlpha = contactShadow(p, uPsi, uH);
  float fade = 1.0 - smoothstep(120.0, 620.0, length(p));
  if (fade <= 0.001) discard;

  vec4 c = vec4(uWash, 0.75);
  c = over(c, vec4(uGrid, gridAlpha));
  c = over(c, vec4(uGrid, parcelAlpha));
  c = over(c, vec4(uInk, surveyAlpha));
  c = over(c, vec4(uInk, shadowAlpha));
  c.a *= fade;
  gl_FragColor = vec4(c.rgb, c.a);
}
`;

const RUNWAY_FRAG = `
precision highp float;
varying vec2 vPos;
uniform float uK;
uniform float uTravel;
uniform float uPsi;
uniform float uH;
uniform float uOpacity;
uniform vec3 uSurface;
uniform vec3 uInk;
uniform vec3 uHigh;
${COMMON}

void main() {
  if (uOpacity <= 0.001) discard;
  vec2 q = rot2(vPos, -uPsi) * uK + vec2(uTravel, 0.0);
  float along = q.x;
  float across = q.y;
  float ax = abs(across);
  float r = along + 120.0;

  float aaX = max(fwidth(along), 0.015);
  float aaZ = max(fwidth(across), 0.015);
  float distFade = 1.0 - smoothstep(120.0, 620.0, length(vPos));
  float alpha = uOpacity * distFade;
  if (alpha <= 0.001) discard;

  float startMask = smoothstep(-120.0 - aaX, -120.0 + aaX, along);
  float endMask = 1.0 - smoothstep(3080.0 - aaX, 3080.0 + aaX, along);
  float sideMask = 1.0 - smoothstep(22.5 - aaZ, 22.5 + aaZ, ax);
  float surface = startMask * endMask * sideMask;

  float edge = stroke(abs(ax - 22.0), 0.45, aaZ) * startMask * endMask;

  float dashF = fract(along / 50.0);
  float aaD = fwidth(along) / 50.0 * 1.2;
  float dash = 1.0 - smoothstep(max(0.0, 0.6 - aaD), 0.6 + aaD, dashF);
  float centre = stroke(abs(across), 0.45, aaZ) * dash * surface;

  float keyBand = smoothstep(-112.0 - aaX, -112.0 + aaX, along) * (1.0 - smoothstep(-82.0 - aaX, -82.0 + aaX, along));
  float keyRegion = smoothstep(2.0 - aaZ, 2.0 + aaZ, ax) * (1.0 - smoothstep(20.0 - aaZ, 20.0 + aaZ, ax));
  float keyF = fract((ax - 2.0) / 4.0);
  float aaK = fwidth(ax) / 4.0 * 1.2;
  float keyStripe = 1.0 - smoothstep(max(0.0, 0.55 - aaK), 0.55 + aaK, keyF);
  float keys = keyBand * keyRegion * keyStripe * surface;

  float tdzDist = abs(fract(r / 300.0 + 0.5) - 0.5) * 300.0;
  float tdzAlong = stroke(tdzDist, 9.0, aaX);
  float tdzSide = stroke(abs(ax - 6.0), 1.1, aaZ);
  tdzSide = max(tdzSide, stroke(abs(ax - 10.0), 1.1, aaZ));
  tdzSide = max(tdzSide, stroke(abs(ax - 14.0), 1.1, aaZ));
  float tdz = tdzAlong * tdzSide * step(150.0, r) * (1.0 - step(3000.0, r)) * surface;

  float aimAlong = smoothstep(270.0 - aaX, 270.0 + aaX, r) * (1.0 - smoothstep(330.0 - aaX, 330.0 + aaX, r));
  float aimSide = smoothstep(4.5 - aaZ, 4.5 + aaZ, ax) * (1.0 - smoothstep(8.5 - aaZ, 8.5 + aaZ, ax));
  float aiming = aimAlong * aimSide * surface;

  float dmDist = abs(fract(r / 300.0 + 0.5) - 0.5) * 300.0;
  float distanceMark = stroke(dmDist, 7.0, aaX) * stroke(abs(ax - 19.0), 0.8, aaZ);
  distanceMark *= step(300.0, r) * (1.0 - step(3100.0, r)) * surface;

  float tyreZone = smoothstep(180.0, 260.0, r) * (1.0 - smoothstep(650.0, 800.0, r));
  float t1 = (ax - 3.0) * 1.3;
  float t2 = (ax - 5.5) * 1.5;
  float t3 = (ax - 8.0) * 1.7;
  float lanes = exp(-t1 * t1) + exp(-t2 * t2) + exp(-t3 * t3);
  float tyreNoise = hash21(vec2(floor(along * 0.07), floor(across * 1.3)));
  float tyre = tyreZone * lanes * smoothstep(0.25, 0.75, tyreNoise) * 0.16 * surface;

  float lightDist = abs(fract(r / 60.0 + 0.5) - 0.5) * 60.0;
  float lightAlong = stroke(lightDist, 0.9, aaX);
  float lightAcross = stroke(abs(ax - 23.5), 0.65, aaZ);
  float lights = lightAlong * lightAcross * step(0.0, r) * (1.0 - step(3200.0, r));

  vec4 c = vec4(0.0);
  c = over(c, vec4(uSurface, 0.94 * surface * alpha));
  c = over(c, vec4(uHigh, tyre * alpha));
  c = over(c, vec4(uInk, 0.80 * edge * alpha));
  c = over(c, vec4(uInk, 0.72 * centre * alpha));
  c = over(c, vec4(uInk, 0.78 * keys * alpha));
  c = over(c, vec4(uInk, 0.68 * tdz * alpha));
  c = over(c, vec4(uInk, 0.82 * aiming * alpha));
  c = over(c, vec4(uInk, 0.65 * distanceMark * alpha));
  c = over(c, vec4(uHigh, 0.85 * lights * alpha));
  c = over(c, vec4(uInk, contactShadow(vPos, uPsi, uH) * surface * alpha));
  gl_FragColor = vec4(c.rgb, c.a);
}
`;

function smooth01(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function makeRng(seed) {
  let s = seed >>> 0;
  return function rng() {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function cloudPositionOK(y, z) {
  if (Math.abs(y) < 30 && Math.abs(z) < 42) return false;
  if (z < 0 && !(y < -22 || (Math.abs(z) > 60 && Math.abs(y) > 26))) return false;
  return true;
}

function makeCloudGeometry(rng) {
  const base = new THREE.IcosahedronGeometry(1, 2);
  const pieces = [];
  const count = 7 + Math.floor(rng() * 7);
  const length = 16 + rng() * 18;
  const height = 6 + rng() * 4;
  const m = new THREE.Matrix4();

  for (let i = 0; i < count; i++) {
    const g = base.clone();
    const cx = (rng() - 0.5) * length * 0.58;
    const cy = height * (0.05 + rng() * 0.30);
    const cz = (rng() - 0.5) * length * 0.26;
    const rx = length * (0.12 + rng() * 0.10);
    const ry = height * (0.32 + rng() * 0.22);
    const rz = length * (0.10 + rng() * 0.08);
    m.makeScale(rx, ry, rz);
    m.setPosition(cx, cy, cz);
    g.applyMatrix4(m);
    pieces.push(g);
  }

  const geo = merge(pieces);
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const rawHeight = Math.max(0.001, maxY - minY);
  const baseY = -0.25 * rawHeight;
  const topY = maxY - cy;
  const sx = length / Math.max(0.001, maxX - minX);
  const sy = height / Math.max(0.001, topY - baseY);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) - cx;
    const y = pos.getY(i) - cy;
    const z = pos.getZ(i) - cz;
    const clamped = y < baseY;
    const yy = clamped ? baseY : y;
    pos.setXYZ(i, x * sx, (yy - baseY) * sy - 0.25 * height, z * sx);

    let nx = norm.getX(i);
    let ny = norm.getY(i);
    let nz = norm.getZ(i);
    if (clamped) {
      nx = 0; ny = -1; nz = 0;
    } else {
      nx /= sx; ny /= sy; nz /= sx;
      const nl = Math.hypot(nx, ny, nz);
      if (nl < 1e-8) {
        nx = 0; ny = 1; nz = 0;
      } else {
        nx /= nl; ny /= nl; nz /= nl;
      }
    }
    norm.setXYZ(i, nx, ny, nz);
  }

  pos.needsUpdate = true;
  norm.needsUpdate = true;
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export function buildWorld() {
  const group = new THREE.Group();
  group.name = 'world';

  const groundGeo = new THREE.PlaneGeometry(1600, 1600);
  groundGeo.rotateX(-Math.PI / 2);
  const runwayGeo = new THREE.PlaneGeometry(4000, 4000);
  runwayGeo.rotateX(-Math.PI / 2);

  const groundUniforms = {
    uK: { value: 1 },
    uOffset: { value: 0 },
    uPsi: { value: 0 },
    uH: { value: 0 },
    uGrid: { value: new THREE.Color('#aeb9bf') },
    uWash: { value: new THREE.Color('#f1f4f4') },
    uInk: { value: new THREE.Color('#16181c') },
  };
  const runwayUniforms = {
    uK: { value: 1 },
    uTravel: { value: 0 },
    uPsi: { value: 0 },
    uH: { value: 0 },
    uOpacity: { value: 0 },
    uSurface: { value: new THREE.Color('#e3e7e9') },
    uInk: { value: new THREE.Color('#16181c') },
    uHigh: { value: new THREE.Color('#5c6672') },
  };

  const groundMaterial = new THREE.ShaderMaterial({
    vertexShader: WORLD_VERT,
    fragmentShader: GROUND_FRAG,
    uniforms: groundUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const runwayMaterial = new THREE.ShaderMaterial({
    vertexShader: WORLD_VERT,
    fragmentShader: RUNWAY_FRAG,
    uniforms: runwayUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const ground = new THREE.Mesh(groundGeo, groundMaterial);
  ground.name = 'ground';
  ground.renderOrder = -10;
  ground.frustumCulled = false;
  ground.position.y = -3.85;
  group.add(ground);

  const runway = new THREE.Mesh(runwayGeo, runwayMaterial);
  runway.name = 'runway';
  runway.renderOrder = -9;
  runway.frustumCulled = false;
  runway.position.y = -3.815;
  runway.visible = false;
  group.add(runway);

  const geometryRng = makeRng(0x51f15e);
  const cloudRng = makeRng(0x9e3779b9);
  const cloudGeometries = [];
  for (let i = 0; i < 5; i++) cloudGeometries.push(makeCloudGeometry(geometryRng));

  const cloudMaterial = toon({ color: '#fdfdfb', shade: '#e9edef', fog: true });
  const clouds = [];
  let activeCount = MAX_CLOUDS;

  function placeCloud(c, x) {
    let y = 45;
    let z = 100;
    for (let j = 0; j < 64; j++) {
      const yy = -70 + cloudRng() * 140;
      const zz = -230 + cloudRng() * 460;
      if (cloudPositionOK(yy, zz)) {
        y = yy;
        z = zz;
        break;
      }
    }
    c.x = x;
    c.y = y;
    c.z = z;
    c.deckY = -40 - cloudRng() * 30;
    c.scale = 0.82 + cloudRng() * 0.36;
    c.rot = cloudRng() * Math.PI * 2;
  }

  for (let i = 0; i < MAX_CLOUDS; i++) {
    const mesh = ink(new THREE.Mesh(cloudGeometries[i % 5], cloudMaterial));
    mesh.name = 'cloud-' + i;
    mesh.visible = false;
    group.add(mesh);
    const c = { mesh, x: 0, y: 0, z: 0, deckY: -50, scale: 1, rot: 0 };
    placeCloud(c, -240 + cloudRng() * 480);
    mesh.position.set(c.x, c.y, c.z);
    mesh.rotation.y = c.rot;
    mesh.scale.setScalar(0.0001);
    clouds.push(c);
  }

  let travel = 0;
  let lastX = 0;
  let lastPhase = -1;
  let lastPsi = 0;
  let initialized = false;
  let psiReady = false;
  let altVis = 0;
  let deckMix = 0;
  let blendVis = 1;

  function update(S) {
    const h = Math.max(0, S.h);
    const d = h < 40 ? h : 40 + 60 * Math.log(1 + (h - 40) / 60);
    const k = d > 1e-6 ? h / d : 1;
    const yw = -3.85 * Math.cos(S.theta) - 1.60 * Math.sin(S.theta);
    const yg = yw - d;
    ground.position.y = yg;
    runway.position.y = yg + 0.035;

    if (!initialized) {
      travel = S.x;
      lastX = S.x;
      lastPhase = S.phase;
      initialized = true;
    } else {
      const restart = S.x < lastX - 0.5 || (S.phase === 0 && lastPhase !== 0 && S.x < 0.5);
      if (restart) travel = 0;
      else travel += S.V * Math.cos(S.gamma) * S.dt;
      lastX = S.x;
      lastPhase = S.phase;
    }
    travel %= 32000;
    if (travel < 0) travel += 32000;

    groundUniforms.uK.value = k;
    groundUniforms.uOffset.value = travel;
    groundUniforms.uPsi.value = S.psi;
    groundUniforms.uH.value = h;
    runwayUniforms.uK.value = k;
    runwayUniforms.uTravel.value = S.x;
    runwayUniforms.uPsi.value = S.psi;
    runwayUniforms.uH.value = h;

    const runwayOpacity = (1 - smooth01(60, 220, h)) *
      (1 - smooth01(2850, 3200, Math.max(0, S.x))) * (S.phase < 2 ? 1 : 0);
    runwayUniforms.uOpacity.value = runwayOpacity;
    runway.visible = runwayOpacity > 0.002;

    const rdt = Math.max(0.000001, S.rdt || 0.016);
    const ease = 1 - Math.exp(-rdt / 0.5);
    altVis += (smooth01(150, 500, h) - altVis) * ease;
    deckMix += (smooth01(7800, 9000, h) - deckMix) * ease;
    blendVis += ((S.blending ? 0 : 1) - blendVis) * (1 - Math.exp(-rdt / 0.22));

    let dpsi = 0;
    if (psiReady) {
      dpsi = Math.atan2(Math.sin(S.psi - lastPsi), Math.cos(S.psi - lastPsi));
    }
    lastPsi = S.psi;
    psiReady = true;

    const turn = -dpsi;
    const cr = Math.cos(turn);
    const sr = Math.sin(turn);
    const dt = S.dt;
    const cloudV = 0.16 * S.V;
    const vertical = 0.5 * S.vs * dt;

    for (let i = 0; i < clouds.length; i++) {
      const c = clouds[i];
      const ox = c.x;
      const oz = c.z;
      c.x = ox * cr + oz * sr;
      c.z = -ox * sr + oz * cr;
      c.rot += turn;
      c.x -= cloudV * dt;
      c.y -= vertical;
      c.deckY -= vertical;

      if (c.x < -240) placeCloud(c, 240);
      else if (c.x > 240) placeCloud(c, -240);
      if (c.z < -230 || c.z > 230) placeCloud(c, c.x);

      if (c.y < -70) c.y += 140;
      else if (c.y > 70) c.y -= 140;
      if (c.deckY < -72) c.deckY += 34;
      else if (c.deckY > -38) c.deckY -= 34;
      if (!cloudPositionOK(c.y, c.z)) placeCloud(c, c.x);

      const ex = smooth01(0, 40, 240 - Math.abs(c.x));
      const ey = smooth01(0, 40, 70 - Math.abs(c.y));
      const edgeY = ey * (1 - deckMix) + deckMix;
      const sc = c.scale * ex * edgeY * altVis * blendVis;
      const dy = c.y + (c.deckY - c.y) * deckMix;
      c.mesh.position.set(c.x, dy, c.z);
      c.mesh.scale.setScalar(sc);
      c.mesh.rotation.y = c.rot;
      c.mesh.visible = i < activeCount && sc > 0.002;
    }
  }

  function setQuality(level) {
    const low = level === 'low' || level === 'mobile' || level === 'phone' || level === 0 || level === false;
    activeCount = low ? 9 : MAX_CLOUDS;
    for (let i = activeCount; i < clouds.length; i++) clouds[i].mesh.visible = false;
  }

  return { group, update, setQuality };
}
