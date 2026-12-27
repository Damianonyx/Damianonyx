import * as THREE from '../../vendor/three.module.js';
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
/*  Wind-blown paper — at most 8 bent A4 sheets, grey-beige.          */
/* ================================================================== */
const PAPER_W = 0.21;
const PAPER_H = 0.30;
const PAPER_MAX = 8;

class Paper {
  constructor(G, count) {
    this.G = G;
    this.count = Math.min(PAPER_MAX, count || PAPER_MAX);
    const geo = new THREE.PlaneGeometry(PAPER_W, PAPER_H, 2, 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i);
      const u = x / PAPER_W + 0.5;
      const v = y / PAPER_H + 0.5;
      // A gentle bend plus a curled corner so it never reads as a flat square.
      const bend = 0.030 * Math.sin(u * Math.PI) + 0.018 * Math.sin(v * Math.PI * 2 + 0.7);
      pos.setZ(i, bend);
    }
    geo.computeVertexNormals();
    this.geo = geo;
    this.mat = new THREE.MeshStandardMaterial({
      color: 0x7d7565, roughness: 0.96, metalness: 0.0,
      emissive: 0x000000, emissiveIntensity: 0.0,
      side: THREE.DoubleSide
    });
    this.items = [];
    const scene = G.scene;
    for (let i = 0; i < this.count; i++) {
      const m = new THREE.Mesh(geo, this.mat);
      m.visible = false;
      m.frustumCulled = false;
      if (scene) scene.add(m);
      this.items.push({
        mesh: m, active: false,
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0, rz: 0, wx: 0, wy: 0, wz: 0,
        phase: i * 1.913
      });
    }
    this.acc = 0;
  }

  _spawn(it, cam, r) {
    it.active = true;
    it.mesh.visible = true;
    const a = r.range(0, TAU);
    const d = 12 + r.range(0, 20);
    it.x = cam.x + Math.cos(a) * d;
    it.z = cam.z + Math.sin(a) * d;
    it.y = cam.y - 1.5 + r.range(0, 6);
    it.vx = r.range(-0.4, 0.4);
    it.vy = r.range(-0.2, 0.2);
    it.vz = r.range(-0.4, 0.4);
    it.rx = r.range(0, TAU); it.ry = r.range(0, TAU); it.rz = r.range(0, TAU);
    it.wx = r.range(-2.2, 2.2); it.wy = r.range(-2.2, 2.2); it.wz = r.range(-2.2, 2.2);
  }

  update(dt, G) {
    const cam = G.camera.position;
    const t = G.time;
    const r = G.rngFx || G.rng;
    const storm = (G.gfx && G.gfx.storm !== undefined) ? G.gfx.storm : 0;
    const wind = 0.8 + storm * 1.8;
    // Bound: PhysWorld.ground reads this._groundY, so a detached reference
    // would throw. Fall back to 0 so paper never needs physics to exist.
    const ground = (G.physics && typeof G.physics.ground === 'function')
      ? G.physics.ground.bind(G.physics)
      : null;
    // Top up the population, never more than this.count visible.
    this.acc += dt * (1.2 + storm * 2.0);
    if (this.acc >= 1) {
      this.acc = 0;
      let active = 0;
      for (let i = 0; i < this.count; i++) if (this.items[i].active) active++;
      if (active < this.count) {
        for (let i = 0; i < this.count; i++) {
          if (!this.items[i].active) { this._spawn(this.items[i], cam, r); break; }
        }
      }
    }
    for (let i = 0; i < this.count; i++) {
      const it = this.items[i];
      if (!it.active) continue;
      // Flutter: gravity balanced by drag, plus a sideways gust.
      const gust = Math.sin(t * 1.7 + it.phase) * 0.9 + Math.sin(t * 0.6 + it.phase * 2.1) * 0.5;
      it.vy += (-1.1 + Math.abs(gust) * 0.9) * dt;
      it.vx += (gust * 0.55 + wind * 0.35) * dt;
      it.vz += (Math.cos(t * 1.3 + it.phase) * 0.5) * dt;
      const drag = Math.exp(-1.6 * dt);
      it.vx *= drag; it.vy *= drag; it.vz *= drag;
      it.x += it.vx * dt; it.y += it.vy * dt; it.z += it.vz * dt;
      it.rx += it.wx * dt; it.ry += it.wy * dt; it.rz += it.wz * dt;
      it.mesh.position.set(it.x, it.y, it.z);
      it.mesh.rotation.set(it.rx, it.ry, it.rz);
      const dx = it.x - cam.x, dy = it.y - cam.y, dz = it.z - cam.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      /* Never let a sheet fill the lens: full size only beyond 9 m, shrinking
         to nothing at 4 m, and recycled once it gets that close. Inside the
         6 m push radius it is also shoved off the camera. Max sheet size
         stays 0.21x0.30. */
      const near = Math.sqrt(d2);
      const k = clamp((near - 4) / 5, 0, 1);
      it.mesh.scale.setScalar(k);
      if (near < 6.0 && near > 1e-3) {
        const push = (6.0 - near) * 3.0 * dt;
        it.vx += (dx / near) * push; it.vy += (dy / near) * push; it.vz += (dz / near) * push;
      }
      let gy = 0;
      if (ground) {
        gy = ground(it.x, it.z);
        if (gy !== gy || gy === Infinity || gy === -Infinity) gy = 0;
      }
      if (near < 4.0 || dx * dx + dz * dz > 45 * 45 || it.y < gy + 0.05 || it.y > cam.y + 14) {
        it.active = false;
        it.mesh.visible = false;
      }
    }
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
    this.paper = new Paper(G, 8);
    this.ashAcc = 0;
    this.emberAcc = 0;
    this.splashAcc = 0;
    this.rng = G.rngFx;
  }

  update(dt) {
    const G = this.G;
    this.rain.update(dt, G);
    this.mist.update(dt, G);
    this.paper.update(dt, G);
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
    /* embers / drifting ash: the ember template is captured once, not shared
       with fx._p (which the emitter may recycle mid-frame). */
    const glow = G.fx && G.fx.glow;
    if (glow && typeof glow.spawn === 'function') {
      if (!this._tpl) {
        this._tpl = {
          size: 0, size1: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
          kind: 0, life: 1, drag: 0, gx: 0, gy: 0, gz: 0,
          color: [1, 1, 1], color1: [1, 1, 1], frame: 0,
          alpha: 1, aIn: 0, aOut: 1, soft: 0, stretch: 0,
          rot: 0, rotV: 0, fire: 0, turb: 0
        };
      }
      const tpl = this._tpl;
      /* embers rising from the burning street */
      this.emberAcc += dt * 3 * storm;
      let ne = this.emberAcc | 0;
      this.emberAcc -= ne;
      ne = Math.min(ne, 3);
      for (let i = 0; i < ne; i++) {
        tpl.size = 0.015 + r.next() * 0.025; tpl.size1 = tpl.size * 0.5;
        tpl.x = cam.x + (r.next() - 0.5) * 24;
        tpl.y = cam.y - 2 + r.next() * 4;
        tpl.z = cam.z + (r.next() - 0.5) * 24;
        tpl.vx = (r.next() - 0.5) * 0.6;
        tpl.vy = 0.4 + r.next() * 0.8;
        tpl.vz = (r.next() - 0.5) * 0.6;
        tpl.kind = KIND.EMBER; tpl.life = 3 + r.next() * 4; tpl.drag = 0.3; tpl.gy = 0.1; tpl.gx = 0; tpl.gz = 0;
        tpl.color[0] = 1.0; tpl.color[1] = 0.5; tpl.color[2] = 0.15;
        tpl.color1[0] = 0.6; tpl.color1[1] = 0.05; tpl.color1[2] = 0.01;
        tpl.frame = FR.ember; tpl.alpha = 0.9; tpl.aIn = 0.1; tpl.aOut = 0.9;
        tpl.soft = 0.3; tpl.stretch = 0.4; tpl.rot = 0; tpl.rotV = 0; tpl.fire = 1.0; tpl.turb = 0.6;
        glow.spawn(tpl);
      }
      /* grey ash drifting down through the drizzle */
      const ashAmt = clamp(0.35 + storm * 0.9, 0, 1);
      this.ashAcc += dt * 7 * ashAmt;
      let na = this.ashAcc | 0;
      this.ashAcc -= na;
      na = Math.min(na, 6);
      for (let i = 0; i < na; i++) {
        tpl.size = 0.008 + r.next() * 0.014; tpl.size1 = tpl.size * 0.7;
        tpl.x = cam.x + (r.next() - 0.5) * 20;
        tpl.y = cam.y + 2 + r.next() * 6;
        tpl.z = cam.z + (r.next() - 0.5) * 20;
        tpl.vx = (r.next() - 0.5) * 0.5 + 0.3;
        tpl.vy = -0.25 - r.next() * 0.4;
        tpl.vz = (r.next() - 0.5) * 0.5;
        tpl.kind = KIND.SMOKE; tpl.life = 5 + r.next() * 5; tpl.drag = 0.15; tpl.gy = -0.05; tpl.gx = 0; tpl.gz = 0;
        tpl.color[0] = 0.42; tpl.color[1] = 0.42; tpl.color[2] = 0.45;
        tpl.color1[0] = 0.20; tpl.color1[1] = 0.20; tpl.color1[2] = 0.22;
        tpl.frame = FR.smoke0; tpl.alpha = 0.35; tpl.aIn = 0.4; tpl.aOut = 1.0;
        tpl.soft = 0.1; tpl.stretch = 0; tpl.rot = r.next() * TAU; tpl.rotV = (r.next() - 0.5) * 2; tpl.fire = 0; tpl.turb = 0.8;
        glow.spawn(tpl);
      }
    }
  }
}

export default Weather;
