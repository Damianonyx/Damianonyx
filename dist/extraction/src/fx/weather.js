import * as THREE from 'three';
import * as PIPE from '../gfx/pipeline.js';
import { clamp, lerp, smoothstep, TAU } from '../core/math.js';
import { FR, KIND, makeFXMaterial } from './particles.js';

const FX_DEPTH_GLSL = (PIPE && PIPE.FX_DEPTH_GLSL)
  ? PIPE.FX_DEPTH_GLSL
  : 'float softFade(float viewZ, float range){ return 1.0; }';

const MAX_BOXES = 24;
const MAX_LIGHTS = 8;

/* ================================================================== */
/*  Rain — 1400 GPU streaks wrapping around the camera.               */
/* ================================================================== */
const RAIN_VERT = /* glsl */`
in vec4 aRand;
uniform float uTime;
uniform vec3 uCamPos;
uniform float uWind;
uniform float uIntensity;
uniform vec3 uBoxA[${MAX_BOXES}];
uniform vec3 uBoxB[${MAX_BOXES}];
uniform int uBoxN;
uniform vec3 uLightPos[${MAX_LIGHTS}];
uniform vec3 uLightCol[${MAX_LIGHTS}];
uniform int uLightN;
uniform vec3 uRainColor;
out vec3 vColor;
out float vFxViewZ;
out float vInside;
out float vFade;
void main() {
  float r1 = aRand.x, r2 = aRand.y, r3 = aRand.z, r4 = aRand.w;
  float speed = 11.0 + r3 * 7.0;
  float len = 0.30 + r4 * 0.55;
  float boxY = 12.0;
  float y = mod(r2 * boxY - uTime * speed, boxY) - boxY * 0.5;
  float x = mod(r1 * 24.0 + uTime * uWind * 1.6, 24.0) - 12.0;
  float z = mod(r4 * 24.0 + uTime * uWind * 0.7, 24.0) - 12.0;
  vec3 wp = vec3(uCamPos.x + x, uCamPos.y + y, uCamPos.z + z);
  vec3 vel = normalize(vec3(uWind * 1.6, -speed, uWind * 0.7));
  vec3 toCam = normalize(uCamPos - wp);
  vec3 side = cross(vel, toCam);
  float sl = length(side);
  side = sl > 1e-4 ? side / sl : vec3(1.0, 0.0, 0.0);
  vec3 up2 = cross(side, vel);
  float width = 0.010 + r3 * 0.008;
  vec3 p = wp + side * (position.x * width) + vel * (position.y * len);
  /* interior test */
  float inside = 0.0;
  for (int i = 0; i < ${MAX_BOXES}; i++) {
    if (i >= uBoxN) break;
    if (p.x > uBoxA[i].x && p.x < uBoxB[i].x &&
        p.y > uBoxA[i].y && p.y < uBoxB[i].y &&
        p.z > uBoxA[i].z && p.z < uBoxB[i].z) { inside = 1.0; break; }
  }
  vInside = inside;
  /* lighting from street lights */
  vec3 lit = uRainColor * 0.35;
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    if (i >= uLightN) break;
    vec3 d = uLightPos[i] - wp;
    float dist = length(d);
    float att = 1.0 / (1.0 + dist * dist * 0.06);
    lit += uLightCol[i] * att;
  }
  vColor = lit;
  float dist2 = length(uCamPos - wp);
  vFade = smoothstep(1.0, 3.0, dist2) * (1.0 - smoothstep(9.0, 12.0, dist2));
  vec4 mv = viewMatrix * vec4(p, 1.0);
  vFxViewZ = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

const RAIN_FRAG = /* glsl */`
in vec3 vColor;
in float vFxViewZ;
in float vInside;
in float vFade;
uniform vec3 uFogColor;
uniform float uFogDensity;
` + FX_DEPTH_GLSL + /* glsl */`
out vec4 outColor;
void main() {
  if (vInside > 0.5) discard;
  float sf = softFade(vFxViewZ, 0.4);
  float a = vFade * sf;
  if (a < 0.002) discard;
  vec3 col = vColor * a;
  col *= exp(-uFogDensity * vFxViewZ);
  outColor = vec4(col, 0.0);
}
`;

class Rain {
  constructor(G, count) {
    this.G = G;
    this.count = count;
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    geo.setAttribute('uv', base.attributes.uv);
    geo.instanceCount = count;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const rnd = new Float32Array(count * 4);
    let s = 0x9e3779b9;
    const next = () => { s = (s * 1664525 + 1013904223) >>> 0; return s * 2.3283064365386963e-10; };
    for (let i = 0; i < count * 4; i++) rnd[i] = next();
    const aRand = new THREE.InstancedBufferAttribute(rnd, 4);
    aRand.setUsage(THREE.StaticDrawUsage);
    geo.setAttribute('aRand', aRand);

    const shared = (G.gfx && G.gfx.fxUniforms) || {};
    const boxA = [], boxB = [];
    for (let i = 0; i < MAX_BOXES; i++) { boxA.push(new THREE.Vector3()); boxB.push(new THREE.Vector3()); }
    const lightPos = [], lightCol = [];
    for (let i = 0; i < MAX_LIGHTS; i++) { lightPos.push(new THREE.Vector3()); lightCol.push(new THREE.Vector3()); }
    const uniforms = Object.assign({}, shared, {
      uTime: shared.uTime || { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uWind: { value: 1.2 },
      uIntensity: { value: 1 },
      uBoxA: { value: boxA },
      uBoxB: { value: boxB },
      uBoxN: { value: 0 },
      uLightPos: { value: lightPos },
      uLightCol: { value: lightCol },
      uLightN: { value: 0 },
      uRainColor: { value: new THREE.Color(0.30, 0.36, 0.46) },
      uFogColor: shared.uFogColor || { value: new THREE.Color(0.055, 0.066, 0.088) },
      uFogDensity: shared.uFogDensity || { value: 0.014 }
    });
    this.uniforms = uniforms;
    this.material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: RAIN_VERT,
      fragmentShader: RAIN_FRAG,
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneFactor
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.layers.set(1);
    this.mesh.renderOrder = 22;
    this.mesh.name = 'fx-rain';
    this.geo = geo;
  }

  update(dt, G) {
    const u = this.uniforms;
    u.uTime.value = G.time;
    u.uCamPos.value.copy(G.camera.position);
    const storm = G.gfx && G.gfx.storm !== undefined ? G.gfx.storm : 0;
    const wet = G.gfx && G.gfx.wet !== undefined ? G.gfx.wet : 1;
    const rainAmt = (G.gfx && G.gfx.rain !== undefined) ? G.gfx.rain : clamp(wet * (0.55 + 0.45 * storm), 0, 1);
    u.uIntensity.value = clamp(rainAmt, 0, 1);
    u.uWind.value = 1.0 + storm * 1.6;
    /* interior boxes */
    const lvl = G.level;
    let n = 0;
    if (lvl && lvl.interiorBoxes && Array.isArray(lvl.interiorBoxes)) {
      const arr = lvl.interiorBoxes;
      for (let i = 0; i < arr.length && n < MAX_BOXES; i++) {
        const b = arr[i];
        if (b.min && b.max) {
          u.uBoxA.value[n].set(b.min.x, b.min.y, b.min.z);
          u.uBoxB.value[n].set(b.max.x, b.max.y, b.max.z);
          n++;
        }
      }
    }
    u.uBoxN.value = n;
    /* dynamic lights */
    let ln = 0;
    const lights = G.gfx && G.gfx.lights;
    const list = lights && (lights.list || lights.items || lights.all);
    if (Array.isArray(list)) {
      for (let i = 0; i < list.length && ln < MAX_LIGHTS; i++) {
        const h = list[i];
        if (!h || h.on === false) continue;
        u.uLightPos.value[ln].set(h.x, h.y, h.z);
        const c = h.color;
        const inten = (h.intensity || 1) * 0.02;
        if (c && c.r !== undefined) u.uLightCol.value[ln].set(c.r * inten, c.g * inten, c.b * inten);
        else u.uLightCol.value[ln].set(inten, inten * 0.8, inten * 0.5);
        ln++;
      }
    }
    u.uLightN.value = ln;
    this.mesh.visible = u.uIntensity.value > 0.01;
  }
}

/* ================================================================== */
/*  Ground mist — 24 very large soft cards hugging the street.        */
/* ================================================================== */
class MistCards {
  constructor(G, atlas, count) {
    this.G = G;
    this.count = count;
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    geo.setAttribute('uv', base.attributes.uv);
    geo.instanceCount = count;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const cap = count;
    const mk = (name, size) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * size), size);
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
    this.cards = [];
    let s = 0x1234abcd;
    const next = () => { s = (s * 1664525 + 1013904223) >>> 0; return s * 2.3283064365386963e-10; };
    for (let i = 0; i < count; i++) {
      this.cards.push({
        x: (next() - 0.5) * 90,
        y: 0.4 + next() * 1.6,
        z: (next() - 0.5) * 140,
        size: 9 + next() * 16,
        drift: 0.15 + next() * 0.4,
        phase: next() * TAU,
        alpha: 0.035 + next() * 0.05,
        frame: [FR.smoke0, FR.smoke1, FR.smoke2, FR.smoke3][(next() * 4) | 0]
      });
    }
    this.material = makeFXMaterial(G, atlas, 'smoke', (G.gfx && G.gfx.fxUniforms) || {});
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.layers.set(1);
    this.mesh.renderOrder = 19;
    this.mesh.name = 'fx-mist';
    this.geo = geo;
  }

  update(dt, G) {
    const t = G.time;
    const cam = G.camera.position;
    const pA = this.aPos.array, vA = this.aVel.array, sA = this.aSize.array;
    const rA = this.aRot.array, cA = this.aColor.array, aA = this.aAlpha.array;
    const fA = this.aFrame.array, soA = this.aSoft.array, fiA = this.aFire.array;
    const wet = G.gfx && G.gfx.wet !== undefined ? G.gfx.wet : 1;
    for (let i = 0; i < this.count; i++) {
      const c = this.cards[i];
      /* wrap around camera in a 100x160 box */
      let x = c.x + Math.sin(t * 0.05 + c.phase) * c.drift * 6;
      let z = c.z + t * c.drift * 0.6;
      x = ((x - cam.x + 50) % 100 + 100) % 100 - 50 + cam.x;
      z = ((z - cam.z + 80) % 160 + 160) % 160 - 80 + cam.z;
      const i3 = i * 3, i4 = i * 4, i2 = i * 2;
      pA[i3] = x; pA[i3 + 1] = c.y; pA[i3 + 2] = z;
      vA[i3] = 0; vA[i3 + 1] = 0; vA[i3 + 2] = 0;
      sA[i2] = c.size; sA[i2 + 1] = 0;
      rA[i] = c.phase;
      cA[i3] = 0.55; cA[i3 + 1] = 0.60; cA[i3 + 2] = 0.70;
      aA[i] = c.alpha * wet;
      fA[i4] = c.frame[0]; fA[i4 + 1] = c.frame[1]; fA[i4 + 2] = c.frame[2]; fA[i4 + 3] = c.frame[3];
      soA[i] = 6.0;
      fiA[i] = 0;
    }
    const up = (attr) => {
      if (attr.clearUpdateRanges) { attr.clearUpdateRanges(); attr.addUpdateRange(0, this.count * attr.itemSize); }
      attr.needsUpdate = true;
    };
    up(this.aPos); up(this.aVel); up(this.aSize); up(this.aRot);
    up(this.aColor); up(this.aAlpha); up(this.aFrame); up(this.aSoft); up(this.aFire);
  }
}

/* ================================================================== */
/*  Weather                                                           */
/* ================================================================== */
export class Weather {
  constructor(G) {
    this.G = G;
    const high = G.quality !== 'low';
    this.rain = new Rain(G, high ? 1400 : 600);
    this.mist = new MistCards(G, G.fx && G.fx.atlas ? G.fx.atlas : null, 24);
    this.ashAcc = 0;
    this.emberAcc = 0;
    this.splashAcc = 0;
    this.rng = G.rngFx;
  }

  update(dt) {
    const G = this.G;
    this.rain.update(dt, G);
    this.mist.update(dt, G);
    const storm = G.gfx && G.gfx.storm !== undefined ? G.gfx.storm : 0;
    const wet = G.gfx && G.gfx.wet !== undefined ? G.gfx.wet : 1;
    const rainAmt = (G.gfx && G.gfx.rain !== undefined) ? G.gfx.rain : clamp(wet * (0.55 + 0.45 * storm), 0, 1);
    const cam = G.camera.position;
    const r = this.rng;
    const p = G.fx ? G.fx._p : null;

    /* rain splash crowns near the camera */
    if (G.fx && rainAmt > 0.02) {
      this.splashAcc += dt * 60 * rainAmt;
      let n = this.splashAcc | 0;
      this.splashAcc -= n;
      n = Math.min(n, 8);
      for (let i = 0; i < n; i++) {
        const x = cam.x + (r.next() - 0.5) * 16;
        const z = cam.z + (r.next() - 0.5) * 16;
        const y = G.physics ? G.physics.ground(x, z) : 0;
        G.fx.splash(x, y, z, 0.06 + r.next() * 0.08);
      }
    }
    /* ash flakes drifting */
    if (G.fx) {
      this.ashAcc += dt * 14;
      let n = this.ashAcc | 0;
      this.ashAcc -= n;
      n = Math.min(n, 4);
      for (let i = 0; i < n; i++) {
        const ax = cam.x + (r.next() - 0.5) * 20;
        const ay = cam.y + (r.next() - 0.5) * 10;
        const az = cam.z + (r.next() - 0.5) * 20;
        G.fx.smoke(ax, ay, az, 0.03 + r.next() * 0.04, 4 + r.next() * 4, -0.15 - r.next() * 0.2);
      }
      /* embers drifting up from fires / street */
      this.emberAcc += dt * 3 * storm;
      n = this.emberAcc | 0;
      this.emberAcc -= n;
      n = Math.min(n, 3);
      for (let i = 0; i < n; i++) {
        if (!p) break;
        p.size = 0.015 + r.next() * 0.025; p.size1 = p.size * 0.5;
        p.x = cam.x + (r.next() - 0.5) * 24;
        p.y = cam.y - 2 + r.next() * 4;
        p.z = cam.z + (r.next() - 0.5) * 24;
        p.vx = (r.next() - 0.5) * 0.6;
        p.vy = 0.4 + r.next() * 0.8;
        p.vz = (r.next() - 0.5) * 0.6;
        p.kind = KIND.EMBER; p.life = 3 + r.next() * 4; p.drag = 0.3; p.gy = 0.1; p.gx = 0; p.gz = 0;
        p.color = [1.0, 0.5, 0.15]; p.color1 = [0.6, 0.05, 0.01];
        p.frame = FR.ember; p.alpha = 0.9; p.aIn = 0.1; p.aOut = 0.9;
        p.soft = 0.3; p.stretch = 0.4; p.rot = 0; p.rotV = 0; p.fire = 1.0; p.turb = 0.6;
        G.fx.glow.spawn(p);
      }
    }
  }
}

export default Weather;
