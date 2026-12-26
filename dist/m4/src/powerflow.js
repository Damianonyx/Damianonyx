// powerflow.js — colour-coded torque flow through the drivetrain.
// Translucent helical-chevron sleeves are parented to the part groups so they
// travel with the exploded assemblies. One ShaderMaterial per colour group.
import * as THREE from 'three';
import { clamp, lerp, smooth } from './geo.js';

export const POWER_COLORS = {
  engine: '#d6402b',
  gearbox: '#e88714',
  prop: '#c9a400',
  diff: '#2f9e5b',
  wheels: '#1f6fd6',
};

export const POWER_LEGEND = [
  { key: 'engine', label: 'Engine', color: POWER_COLORS.engine },
  { key: 'gearbox', label: 'Gearbox', color: POWER_COLORS.gearbox },
  { key: 'prop', label: 'Propshaft', color: POWER_COLORS.prop },
  { key: 'diff', label: 'Differential', color: POWER_COLORS.diff },
  { key: 'wheels', label: 'Rear wheels', color: POWER_COLORS.wheels },
];

const V3 = THREE.Vector3;
const X_AXIS = new V3(1, 0, 0);

// Rear-axle / tyre constants for the tread band and the road arrow.
const AXLE_X = -1.4285;
const WHEEL_Y = 0.3395;
const BAND_R = 0.347;
// 200° tread arc that ends straight down at the contact patch (270°).
const BAND_A0 = (70 * Math.PI) / 180;
const BAND_A1 = (270 * Math.PI) / 180;
const BAND_ARC = BAND_R * (BAND_A1 - BAND_A0);

// Chevron pattern (fixed design values, kept in the shader).
const FREQ = 5.0;            // chevrons per metre of path
const PERIOD = 1 / FREQ;     // phase wrap so fract() stays exact
const VISUAL_FACTOR = 1.6 / ((6000 / 60) * Math.PI * 2); // 6000 rpm -> 1.6 m/s
const MIN_TURN = 1e-3;       // rad/s: below this a shaft counts as stopped
const MIN_SPEED = 0.05;      // m/s: minimum crawl while turning
const RADIAL_MIN = 0.85, RADIAL_MAX = 1.25;
const ARROW_MIN = 0.15, ARROW_MAX = 0.7;
const OVERRUN_DIM = 0.5;
const OVERRUN_TORQUE = -5;

// Per colour group: torque maximum, the shaft speed that drives the crawl, colour.
const GROUP = {
  engine: { max: 650, w: 'crank', color: POWER_COLORS.engine },
  gearbox: { max: 3250, w: 'input', color: POWER_COLORS.gearbox },
  prop: { max: 3250, w: 'prop', color: POWER_COLORS.prop },
  diff: { max: 10250, w: 'prop', color: POWER_COLORS.diff },
  wheels: { max: 5100, w: 'wheelR', color: POWER_COLORS.wheels },
};

const VERT = /* glsl */`
attribute float aFlow;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
varying float vFlow;
void main() {
  vUv = uv;
  vFlow = aFlow;
  vN = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vV = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

const FRAG = /* glsl */`
uniform vec3 uColor;
uniform float uK;      // overlay visibility
uniform float uPhase;  // accumulated crawl offset (metres, signed)
uniform float uMax;    // torque maximum of this colour group
uniform float uDim;    // overrun dimmer
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
varying float vFlow;
void main() {
  float mag = abs(vFlow);
  float share = clamp(mag / uMax, 0.0, 1.0);
  float intensity = mix(0.25, 1.0, sqrt(share)) * uDim;
  float gate = smoothstep(0.0, 0.6, mag); // zero torque -> sleeve off

  // Helical chevron: a ">" per cell, skewed around the circumference so the
  // pattern reads as a screw thread. Sliding it along +s crawls in the power
  // direction and, because it is helical, appears to turn with the shaft.
  float s = vUv.x;
  float y = vUv.y;
  float x = (s - uPhase) * 5.0 - y;
  float fx = fract(x);
  float v = 1.0 - 2.0 * abs(fract(y * 3.0) - 0.5);
  float d = abs(fx - v);
  float chevron = 1.0 - smoothstep(0.0, 0.06, d);

  vec3 N = normalize(vN);
  vec3 V = normalize(vV);
  float fres = pow(1.0 - abs(dot(N, V)), 2.0);

  vec3 col = uColor * (0.6 + 0.8 * chevron) + vec3(0.2 * fres);
  float alpha = (0.10 + 0.75 * chevron + 0.30 * fres) * intensity * gate * uK;
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Per-vertex flow value so a shared material can still gate/intensify per sleeve.
function addFlowAttr(g) {
  const n = g.attributes.position.count;
  g.setAttribute('aFlow', new THREE.BufferAttribute(new Float32Array(n), 1));
}

// Open cylinder strip along local +X, spanning x = 0..length, radius = base.
// uv.x = metres along the path (accumulated), uv.y = around the circumference.
function straightSleeve(length, radius, accStart) {
  const g = new THREE.CylinderGeometry(radius, radius, length, 28, 1, true);
  g.rotateZ(-Math.PI / 2);       // axis Y -> +X
  g.translate(length / 2, 0, 0); // span 0..length
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const around = uv.getX(i);
    const along = uv.getY(i); // 0 at x=0, 1 at x=length
    uv.setXY(i, accStart + along * length, around);
  }
  uv.needsUpdate = true;
  addFlowAttr(g);
  return g;
}

// Tread band: cylindrical strip around the wheel (Z) axis, radius BAND_R,
// arc BAND_A0..BAND_A1, across z0..z1. Authored directly in car coordinates.
function bandGeometry(cx, cy, z0, z1, accStart, seg) {
  const pos = [], nor = [], uv = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    const a = BAND_A0 + (BAND_A1 - BAND_A0) * t;
    const ca = Math.cos(a), sa = Math.sin(a);
    for (let j = 0; j <= 1; j++) {
      const z = z0 + (z1 - z0) * j;
      pos.push(cx + BAND_R * ca, cy + BAND_R * sa, z);
      nor.push(ca, sa, 0);
      uv.push(accStart + t * BAND_ARC, j);
    }
  }
  const idx = [];
  for (let i = 0; i < seg; i++) {
    const a = i * 2, b = (i + 1) * 2, c = (i + 1) * 2 + 1, d = i * 2 + 1;
    idx.push(a, b, c, a, c, d); // outward, CCW
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  addFlowAttr(g);
  return g;
}

// Flat driving-force arrow in the local X-Z plane (normal +Y), unit length,
// head at x = 1. uv.x continues the path accumulation so the pattern runs on.
function arrowGeometry(accTail) {
  const hs = 0.025, hh = 0.08, xs = 0.72;
  const P = [
    [0.00, -hs], [0.00, hs], [xs, hs], [xs, -hs], // shaft rectangle
    [xs, -hh], [xs, hh], [1.00, 0],               // head triangle
  ];
  const pos = [], nor = [], uv = [];
  for (const [x, z] of P) {
    pos.push(x, 0, z);
    nor.push(0, 1, 0);
    uv.push(accTail + x, z / (2 * hh) + 0.5);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6]); // CCW seen from +Y
  addFlowAttr(g);
  return g;
}

function flowSpeed(w) {
  const a = Math.abs(w);
  if (a < MIN_TURN) return 0;
  return Math.max(a * VISUAL_FACTOR, MIN_SPEED);
}

export function createPowerFlow(assembly) {
  const materials = {};
  for (const key in GROUP) {
    materials[key] = new THREE.ShaderMaterial({
      name: `powerflow-${key}`,
      uniforms: {
        uColor: { value: new THREE.Color(GROUP[key].color) },
        uK: { value: 0 },
        uPhase: { value: 0 },
        uMax: { value: GROUP[key].max },
        uDim: { value: 1 },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
    });
  }

  const sleeves = [];
  const phase = { engine: 0, gearbox: 0, prop: 0, diff: 0, wheels: 0 };

  function pieceFor(id, side) {
    const a = assembly.get(id);
    if (!a || !a.pieces || !a.pieces.length) return null;
    for (const p of a.pieces) if (p.side === side) return p;
    return a.pieces[0];
  }

  function register(mesh, partId, side, groupKey, flowKey, kind) {
    mesh.name = `powerflow-${partId}-${kind}-${side}`;
    mesh.renderOrder = 5;
    mesh.userData.noPick = true;
    mesh.frustumCulled = false;
    mesh.visible = false;
    const piece = pieceFor(partId, side);
    if (piece) piece.group.add(mesh);
    const rec = {
      mesh, groupKey, flowKey, kind,
      max: GROUP[groupKey].max, lastFlow: NaN,
    };
    sleeves.push(rec);
    return rec;
  }

  function addStraight(partId, groupKey, side, start, end, radius, accStart, flowKey) {
    const dir = new V3().subVectors(end, start);
    const len = dir.length();
    if (len < 1e-6) return;
    dir.normalize();
    const geo = straightSleeve(len, radius, accStart);
    const mesh = new THREE.Mesh(geo, materials[groupKey]);
    mesh.position.copy(start);
    mesh.quaternion.setFromUnitVectors(X_AXIS, dir);
    register(mesh, partId, side, groupKey, flowKey, 'straight');
  }

  function addBand(side, accStart) {
    const z0 = side > 0 ? 0.72 : -0.88;
    const z1 = side > 0 ? 0.88 : -0.72;
    const geo = bandGeometry(AXLE_X, WHEEL_Y, z0, z1, accStart, 28);
    const mesh = new THREE.Mesh(geo, materials.wheels); // car coords, identity local
    register(mesh, 'rear-wheels', side, 'wheels', 'wheel', 'band');
  }

  function addArrow(side, accTail) {
    const geo = arrowGeometry(accTail);
    const mesh = new THREE.Mesh(geo, materials.wheels);
    mesh.position.set(AXLE_X - ARROW_MIN, 0.004, side * 0.80);
    mesh.scale.set(ARROW_MIN, 1, 1);
    register(mesh, 'rear-wheels', side, 'wheels', 'wheel', 'arrow');
  }

  // Path lengths (metres) used to accumulate uv.x continuously per colour group.
  const Lconv = 1.03 - 0.86;
  const LdiffMain = Math.hypot(1.36 - 1.20, 0.335 - 0.33);
  const Lhalf = Math.hypot(0.73 - 0.125, 0.3395 - 0.335);

  // Engine: crankshaft.
  addStraight('crankshaft', 'engine', 0,
    new V3(1.64, 0.33, 0), new V3(1.03, 0.33, 0), 0.052, 0, 'engine');
  // Gearbox: torque converter then gear train (uv.x runs on across the joint).
  addStraight('torque-converter', 'gearbox', 0,
    new V3(1.03, 0.33, 0), new V3(0.86, 0.33, 0), 0.075, 0, 'converter');
  addStraight('gear-train', 'gearbox', 0,
    new V3(0.86, 0.33, 0), new V3(0.28, 0.33, 0), 0.115, Lconv, 'gearbox');
  // Propshaft.
  addStraight('propshaft', 'prop', 0,
    new V3(0.275, 0.33, 0), new V3(-1.20, 0.33, 0), 0.060, 0, 'prop');
  // Differential: case stub then two short arms out to the half-shafts.
  addStraight('differential', 'diff', 0,
    new V3(-1.20, 0.33, 0), new V3(-1.36, 0.335, 0), 0.075, 0, 'diff');
  addStraight('differential', 'diff', +1,
    new V3(-1.4285, 0.335, 0), new V3(-1.4285, 0.335, 0.12), 0.075, LdiffMain, 'diff');
  addStraight('differential', 'diff', -1,
    new V3(-1.4285, 0.335, 0), new V3(-1.4285, 0.335, -0.12), 0.075, LdiffMain, 'diff');
  // Rear wheels: half-shaft, tread band, road arrow (per side).
  for (const side of [1, -1]) {
    addStraight('half-shafts', 'wheels', side,
      new V3(-1.4285, 0.335, side * 0.125),
      new V3(-1.4285, 0.3395, side * 0.73), 0.040, 0, 'wheel');
    addBand(side, Lhalf);
    addArrow(side, Lhalf + BAND_ARC - 1);
  }

  const parts = {
    crankshaft: 'engine',
    pistons: 'engine',
    'torque-converter': 'gearbox',
    'gear-train': 'gearbox',
    propshaft: 'prop',
    differential: 'diff',
    'half-shafts': 'wheels',
    'rear-wheels': 'wheels',
  };

  let lastK = -1;

  function update(dt, S, k) {
    const overrun = S.torque < OVERRUN_TORQUE;
    const dir = overrun ? -1 : 1;
    const dim = overrun ? OVERRUN_DIM : 1;
    const flow = S.flow || {};
    const w = S.w || {};

    for (const key in GROUP) {
      const speed = flowSpeed(w[GROUP[key].w] || 0);
      let p = (phase[key] + dir * speed * dt) % PERIOD;
      if (p < 0) p += PERIOD;
      phase[key] = p;
      const u = materials[key].uniforms;
      u.uK.value = k;
      u.uPhase.value = p;
      u.uDim.value = dim;
    }

    const vis = k >= 0.01;
    for (const rec of sleeves) {
      const f = flow[rec.flowKey] || 0;
      if (f !== rec.lastFlow) {
        rec.lastFlow = f;
        const attr = rec.mesh.geometry.attributes.aFlow;
        attr.array.fill(f);
        attr.needsUpdate = true;
      }
      const share = clamp(Math.abs(f) / rec.max, 0, 1);
      if (rec.kind === 'straight') {
        const rf = lerp(RADIAL_MIN, RADIAL_MAX, share);
        rec.mesh.scale.set(1, rf, rf);
      } else if (rec.kind === 'arrow') {
        const len = lerp(ARROW_MIN, ARROW_MAX, share);
        rec.mesh.scale.set(len, 1, 1);
        rec.mesh.position.x = AXLE_X - len; // head stays on the contact patch
      }
      rec.mesh.visible = vis;
    }

    if (k !== lastK) {
      lastK = k;
      for (const id in parts) {
        assembly.setView(id, { power: k, powerColor: POWER_COLORS[parts[id]] });
      }
    }
  }

  return { update, parts };
}
