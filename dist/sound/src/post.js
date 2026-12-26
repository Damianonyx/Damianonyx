import * as THREE from 'three';
import { C, clamp, rng } from './kit.js';

const QUAD_VERT = `
precision highp float;
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const ADD_FRAG = `
precision highp float;
uniform sampler2D uBack;
uniform sampler2D u3D;
uniform sampler2D uFront;
uniform float uHas3D;
uniform float uHasFront;
uniform float uWeight;
in vec2 vUv;
out vec4 fragColor;

vec3 shoulder(vec3 c) {
  c = max(c, vec3(0.0));
  float m = max(c.r, max(c.g, c.b));
  if (m <= 0.65) return c;
  float x = m - 0.65;
  // C1-continuous at 0.65, asymptotic to 1.0, with hue preserved by scaling.
  float sm = 0.65 + 0.35 * (1.0 - exp(-x / 0.35));
  return c * (sm / m);
}

void main() {
  vec3 col = texture(uBack, vUv).rgb;
  if (uHas3D > 0.5) {
    vec4 s = texture(u3D, vUv);
    float a = clamp(s.a, 0.0, 1.0);
    col = col * (1.0 - a) + shoulder(s.rgb); // 3D is premultiplied HDR
  }
  if (uHasFront > 0.5) {
    vec4 f = texture(uFront, vUv);
    float a = clamp(f.a, 0.0, 1.0);
    col = col * (1.0 - a) + max(f.rgb, vec3(0.0)); // premultiplied front
  }
  fragColor = vec4(col * uWeight, uWeight);
}
`;

const BRIGHT_FRAG = `
precision highp float;
uniform sampler2D uTex;
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec3 c = texture(uTex, vUv).rgb;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float x = max(l - 0.86, 0.0);
  float w = x / (x + 0.28); // soft knee, zero below the threshold
  fragColor = vec4(c * w, 1.0);
}
`;

const BLUR_FRAG = `
precision highp float;
uniform sampler2D uTex;
uniform vec2 uDirection;
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec3 c = texture(uTex, vUv).rgb * 0.2270270270;
  c += texture(uTex, vUv + uDirection * 1.3846153846).rgb * 0.3162162162;
  c += texture(uTex, vUv - uDirection * 1.3846153846).rgb * 0.3162162162;
  c += texture(uTex, vUv + uDirection * 3.2307692308).rgb * 0.0702702703;
  c += texture(uTex, vUv - uDirection * 3.2307692308).rgb * 0.0702702703;
  fragColor = vec4(c, 1.0);
}
`;

const COPY_FRAG = `
precision highp float;
uniform sampler2D uTex;
in vec2 vUv;
out vec4 fragColor;
void main() { fragColor = texture(uTex, vUv); }
`;

const FINAL_FRAG = `
precision highp float;
uniform sampler2D uAccum;
uniform sampler2D uBloomQ;
uniform sampler2D uBloomE;
uniform sampler2D uPaper;
uniform vec2 uResolution;
uniform float uPx;
uniform float uTime;
uniform float uZoom;
uniform float uZx;
uniform float uZy;
uniform float uChroma;
uniform float uShake;
uniform float uFlash;
uniform float uBloom;
uniform float uPrint;
uniform vec3 uIvoryLin;
uniform vec3 uNight;
uniform vec3 uCream;
in vec2 vUv;
out vec4 fragColor;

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
float vnoise(float x) {
  float i = floor(x);
  float f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(hash11(i), hash11(i + 1.0), f) * 2.0 - 1.0;
}
vec3 lin2srgb(vec3 c) {
  c = max(c, vec3(0.0));
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}
vec3 spectral(float k) {
  // the split runs from ivory to electric blue, never through red or green
  float e = smoothstep(0.0, 1.0, k);
  return mix(vec3(1.0, 0.66, 0.30), vec3(0.16, 0.52, 1.0), e);
}

void main() {
  float sh = clamp(uShake, 0.0, 1.0);
  float zoom = clamp(uZoom, 0.0, 1.0);
  float chroma = clamp(uChroma, 0.0, 1.0);
  float printAmt = clamp(uPrint, 0.0, 1.0);

  // Camera shake and the ever-present, very small gate weave.
  vec2 uv = vUv;
  float over = 1.0 - 0.015 * step(0.0001, sh);
  vec2 p = (uv - 0.5) * over;
  float ang = vnoise(uTime * 19.0 + 4.0) * 0.006 * sh;
  float cs = cos(ang), sn = sin(ang);
  p = mat2(cs, -sn, sn, cs) * p;
  vec2 shakePx = vec2(
    vnoise(uTime * 31.0 + 1.0),
    vnoise(uTime * 29.0 + 7.0)
  ) * 14.0 * uPx * sh;
  vec2 weavePx = vec2(
    vnoise(uTime * 0.70 + 2.0),
    vnoise(uTime * 0.60 + 9.0)
  ) * 0.5 * uPx;
  p += (shakePx + weavePx) / uResolution;
  uv = p + 0.5;

  vec2 center = vec2(uZx / 1920.0, 1.0 - uZy / 1080.0);
  vec2 delta = uv - center;
  float dl = length(delta);
  vec2 dir = vec2(0.0);
  if (dl > 0.00001) dir = delta / dl;

  vec3 col;
  if (zoom < 0.004 && chroma < 0.01) {
    col = texture(uAccum, uv).rgb;
  } else {
    float ign = fract(52.9829189 * fract(dot(
      gl_FragCoord.xy, vec2(0.06711056, 0.00583715)
    )));
    vec3 acc = vec3(0.0);
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 14; i++) {
      float k = (float(i) + 0.5 + (ign - 0.5) * 0.85) / 14.0;
      k = clamp(k, 0.0, 1.0);
      float offset = zoom * 0.11 * k + chroma * 0.014 * (k - 0.5) * 2.0;
      vec2 suv = uv + dir * offset;
      vec3 texel = texture(uAccum, suv).rgb;
      vec3 weights = mix(vec3(1.0), spectral(k), chroma);
      acc += texel * weights;
      sum += weights;
    }
    // Per-channel normalisation makes the spectral weights average to white.
    col = acc / max(sum, vec3(0.0001));
  }

  if (printAmt > 0.001) {
    vec3 registered = texture(uAccum, uv + vec2(0.8 * uPx / uResolution.x, 0.0)).rgb;
    col.r = mix(col.r, registered.r, 0.22 * printAmt);
  }

  vec3 bloom = texture(uBloomQ, uv).rgb + 0.55 * texture(uBloomE, uv).rgb;
  col += bloom * clamp(uBloom, 0.0, 1.0) * max(vec3(1.0) - 0.85 * col, vec3(0.0)); // screen: light areas do not burn out
  // a flash is exposure plus a warm bloom from the centre of action, so blacks stay deep
  float fl = clamp(uFlash, 0.0, 1.0);
  col *= 1.0 + 0.85 * fl;
  col += mix(uIvoryLin, vec3(0.26, 0.17, 0.90), 0.75) * fl * 0.20 * exp(-7.0 * dl * dl) * max(vec3(1.0) - col, vec3(0.0));

  vec3 display = lin2srgb(max(col, vec3(0.0)));
  float luma = dot(display, vec3(0.2126, 0.7152, 0.0722));
  float lm = clamp(luma, 0.0, 1.0);
  vec2 pp = gl_FragCoord.xy / uPx;

  // Fine 45-degree dot screen, midtone-weighted.
  float ht = sin((pp.x + pp.y) * 0.95) * sin((pp.x - pp.y) * 0.95);
  display *= 1.0 + 0.06 * ht * (4.0 * lm * (1.0 - lm)) * printAmt;

  // Deterministic paper fibres, multiplied rather than added.
  float paper = texture(uPaper, gl_FragCoord.xy / (512.0 * uPx)).r;
  float paperVis = 0.25 + 0.75 * smoothstep(0.15, 0.85, luma);
  display *= 1.0 + (paper - 0.5) * 0.08 * paperVis * printAmt;

  // Sparse ink dropouts, fixed to paper coordinates and re-offset every 1/12 s.
  float offIndex = mod(floor(uTime * 12.0), 6.0);
  vec2 off = vec2(
    hash11(offIndex * 17.17 + 3.1),
    hash11(offIndex * 31.31 + 8.7)
  ) * 37.0;
  vec2 duv = (pp + off) / 4.0;
  vec2 cell = floor(duv);
  vec2 f = fract(duv) - 0.5;
  float h = hash21(cell + vec2(offIndex * 19.19, offIndex * 7.77));
  float drop = step(0.9965, h) * (1.0 - smoothstep(0.16, 0.46, length(f)));
  display = mix(display, uCream,
    drop * (1.0 - smoothstep(0.25, 0.55, luma)) * 0.42 * printAmt);
  display = mix(display, uNight,
    drop * smoothstep(0.45, 0.75, luma) * 0.32 * printAmt);

  // Rare dust and a thin vertical scratch, both locked to 12 Hz film time.
  float f12 = floor(uTime * 12.0);
  float dustGate = step(0.90, hash11(f12 * 0.73 + 11.0));
  vec2 dustPos = vec2(
    hash11(f12 * 1.17 + 2.0),
    hash11(f12 * 2.31 + 5.0)
  );
  vec2 dustDelta = (vUv - dustPos) * vec2(uResolution.x / uResolution.y, 1.0);
  float dust = (1.0 - smoothstep(0.0007, 0.0022, length(dustDelta))) * dustGate;
  display = mix(display, uCream, dust * 0.30);

  float event = floor(f12 / 2.0);
  float scratchOn = step(0.93, hash11(event * 3.77 + 19.0));
  float sx = hash11(event * 5.13 + 4.0);
  float line = 1.0 - smoothstep(0.00035, 0.0010, abs(vUv.x - sx));
  float scratch = line * scratchOn * (0.35 + 0.65 * hash11(event + 2.0));
  display = mix(display, uCream, scratch * 0.22);

  // Triangular animated grain, strongest in the mid-darks.
  float grainStep = floor(uTime * 24.0);
  float g1 = hash21(gl_FragCoord.xy + vec2(grainStep * 1.13, grainStep * 1.91));
  float g2 = hash21(gl_FragCoord.xy + vec2(grainStep * 2.31 + 7.1, grainStep * 0.71 + 3.2));
  float triangular = g1 + g2 - 1.0;
  float gd = (luma - 0.28) / 0.30;
  float gm = exp(-gd * gd);
  display += triangular * 0.034 * (0.25 + 0.75 * gm);

  float vig = 1.0 - 0.12 * smoothstep(0.30, 0.72, length((vUv - 0.5) * vec2(1.0, 0.85)));
  display *= vig;

  // A small warm lift keeps blacks and whites inside the film's palette.
  vec3 lift = mix(uNight, uCream, clamp(luma, 0.0, 1.0));
  display = display * 0.985 + lift * 0.015;
  fragColor = vec4(clamp(display, vec3(0.001), vec3(0.999)), 1.0);
}
`;

function makeTarget(w, h) {
  const rt = new THREE.WebGLRenderTarget(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)), {
    format: THREE.RGBAFormat,
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false
  });
  rt.texture.colorSpace = THREE.LinearSRGBColorSpace;
  rt.texture.generateMipmaps = false;
  rt.texture.wrapS = THREE.ClampToEdgeWrapping;
  rt.texture.wrapT = THREE.ClampToEdgeWrapping;
  return rt;
}

function makeMaterial(fragment, uniforms, options = {}) {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: QUAD_VERT,
    fragmentShader: fragment,
    uniforms,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    ...options
  });
}

function makePaper() {
  const size = 512;
  const data = new Uint8Array(size * size * 4);
  const random = rng(0x51A0D);
  let i = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fibre =
        Math.sin(x * 0.071 + Math.sin(y * 0.023) * 2.0) * 0.55 +
        Math.sin(y * 0.113 + Math.sin(x * 0.019) * 3.0) * 0.30 +
        Math.sin((x + y) * 0.017) * 0.15;
      const v = Math.round(clamp(0.5 + (random() - 0.5) * 0.22 + fibre * 0.035, 0, 1) * 255);
      data[i++] = v;
      data[i++] = v;
      data[i++] = v;
      data[i++] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function linearVec(hex) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return new THREE.Vector3(f((n >> 16) & 255), f((n >> 8) & 255), f(n & 255));
}

function displayVec(hex) {
  const n = parseInt(hex.slice(1), 16);
  return new THREE.Vector3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

export class Post {
  constructor(renderer, w, h) {
    this.renderer = renderer;
    this.w = Math.max(1, Math.round(w));
    this.h = Math.max(1, Math.round(h));
    this.qw = Math.max(1, Math.floor(this.w / 4));
    this.qh = Math.max(1, Math.floor(this.h / 4));
    this.ew = Math.max(1, Math.floor(this.w / 8));
    this.eh = Math.max(1, Math.floor(this.h / 8));

    this.accum = makeTarget(this.w, this.h);
    this.bloomA = makeTarget(this.qw, this.qh);
    this.bloomB = makeTarget(this.qw, this.qh);
    this.bloomC = makeTarget(this.ew, this.eh);
    this.bloomD = makeTarget(this.ew, this.eh);

    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.scene = new THREE.Scene();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([
      -1, -1, 0,
       3, -1, 0,
      -1,  3, 0
    ], 3));
    this.quad = new THREE.Mesh(geometry, null);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);

    this.addMat = makeMaterial(ADD_FRAG, {
      uBack: { value: null },
      u3D: { value: null },
      uFront: { value: null },
      uHas3D: { value: 0 },
      uHasFront: { value: 0 },
      uWeight: { value: 1 }
    }, {
      transparent: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneFactor,
      blendEquation: THREE.AddEquation,
      blendEquationAlpha: THREE.AddEquation
    });

    this.brightMat = makeMaterial(BRIGHT_FRAG, { uTex: { value: null } });
    this.blurMat = makeMaterial(BLUR_FRAG, {
      uTex: { value: null },
      uDirection: { value: new THREE.Vector2() }
    });
    this.copyMat = makeMaterial(COPY_FRAG, { uTex: { value: null } });

    this.paper = makePaper();
    this.finalMat = makeMaterial(FINAL_FRAG, {
      uAccum: { value: null },
      uBloomQ: { value: null },
      uBloomE: { value: null },
      uPaper: { value: this.paper },
      uResolution: { value: new THREE.Vector2(this.w, this.h) },
      uPx: { value: this.h / 1080 },
      uTime: { value: 0 },
      uZoom: { value: 0 },
      uZx: { value: 960 },
      uZy: { value: 540 },
      uChroma: { value: 0 },
      uShake: { value: 0 },
      uFlash: { value: 0 },
      uBloom: { value: 0.3 },
      uPrint: { value: 0.5 },
      uIvoryLin: { value: linearVec(C.ivory) },
      uNight: { value: displayVec(C.night) },
      uCream: { value: displayVec(C.cream) }
    });

    this.quad.material = this.addMat;
    this.renderer.autoClear = false;
  }

  _pass(mat, target, clear = false) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    if (clear) {
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.clear(true, false, false);
    }
    this.renderer.render(this.scene, this.camera);
  }

  _blur(src, dst, w, h, axis) {
    this.blurMat.uniforms.uTex.value = src.texture;
    this.blurMat.uniforms.uDirection.value.set(
      axis === 0 ? 1 / w : 0,
      axis === 0 ? 0 : 1 / h
    );
    this._pass(this.blurMat, dst, true);
  }

  begin() {
    this.renderer.setRenderTarget(this.accum);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear(true, false, false);
  }

  add(backTex, rt3D, frontTex, weight) {
    const u = this.addMat.uniforms;
    u.uBack.value = backTex;
    u.u3D.value = rt3D ? rt3D.texture : backTex;
    u.uFront.value = frontTex || backTex;
    u.uHas3D.value = rt3D ? 1 : 0;
    u.uHasFront.value = frontTex ? 1 : 0;
    u.uWeight.value = weight;
    this._pass(this.addMat, this.accum, false);
  }

  finish(fx, t) {
    fx = fx || {};
    const num = (v, d) => Number.isFinite(v) ? v : d;
    const r = this.renderer;

    // Bright pass -> quarter-res blur -> eighth-res blur.
    this.brightMat.uniforms.uTex.value = this.accum.texture;
    this._pass(this.brightMat, this.bloomA, true);
    this._blur(this.bloomA, this.bloomB, this.qw, this.qh, 0);
    this._blur(this.bloomB, this.bloomA, this.qw, this.qh, 1);

    this.copyMat.uniforms.uTex.value = this.bloomA.texture;
    this._pass(this.copyMat, this.bloomC, true);
    this._blur(this.bloomC, this.bloomD, this.ew, this.eh, 0);
    this._blur(this.bloomD, this.bloomC, this.ew, this.eh, 1);

    const u = this.finalMat.uniforms;
    u.uAccum.value = this.accum.texture;
    u.uBloomQ.value = this.bloomA.texture;
    u.uBloomE.value = this.bloomC.texture;
    u.uResolution.value.set(this.w, this.h);
    u.uPx.value = this.h / 1080;
    u.uTime.value = Math.max(0, num(t, 0));
    u.uZoom.value = clamp(num(fx.zoom, 0), 0, 1);
    u.uZx.value = num(fx.zx, 960);
    u.uZy.value = num(fx.zy, 540);
    u.uChroma.value = clamp(num(fx.chroma, 0), 0, 1);
    u.uShake.value = clamp(num(fx.shake, 0), 0, 1);
    u.uFlash.value = clamp(num(fx.flash, 0), 0, 1);
    u.uBloom.value = clamp(num(fx.bloom, 0.3), 0, 1);
    u.uPrint.value = clamp(num(fx.print, 0.5), 0, 1);

    r.setRenderTarget(null);
    r.setClearColor(C.night, 1);
    r.clear(true, true, true);
    this._pass(this.finalMat, null, false);
  }

  resize(w, h) {
    this.w = Math.max(1, Math.round(w));
    this.h = Math.max(1, Math.round(h));
    this.qw = Math.max(1, Math.floor(this.w / 4));
    this.qh = Math.max(1, Math.floor(this.h / 4));
    this.ew = Math.max(1, Math.floor(this.w / 8));
    this.eh = Math.max(1, Math.floor(this.h / 8));
    this.renderer.setRenderTarget(null);
    this.accum.setSize(this.w, this.h);
    this.bloomA.setSize(this.qw, this.qh);
    this.bloomB.setSize(this.qw, this.qh);
    this.bloomC.setSize(this.ew, this.eh);
    this.bloomD.setSize(this.ew, this.eh);
    this.finalMat.uniforms.uResolution.value.set(this.w, this.h);
    this.finalMat.uniforms.uPx.value = this.h / 1080;
  }
}
