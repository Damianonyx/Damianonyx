// The waterfall: sheets of falling water over a stone lip, and the mist it throws up.
import * as THREE from 'three';
import { FALL, LAGOON } from './layout.js';
import { U, NOISE_GLSL, SKY_GLSL, LIGHT_GLSL } from './shared.js';
import { lerp, rng } from './util.js';

const VERT = /* glsl */ `varying vec3 vW; varying vec2 vUv; varying vec3 vN; void main(){ vUv = uv; vec4 w = modelMatrix*vec4(position,1.); vW = w.xyz; vN = normal; gl_Position = projectionMatrix*viewMatrix*w; }`;

export function buildFalls() {
  const group = new THREE.Group();
  const sheet = (width, out, seed, dense) => {
    const X = 16, Y = 40, p = [], n = [], uv = [], id = [], H = FALL.top - LAGOON.y + 0.3;
    for (let j = 0; j <= Y; j++)
      for (let i = 0; i <= X; i++) {
        const s = i / X, t = j / Y, a = s * 2 - 1, fall = Math.max(0, (t - 0.1) / 0.9), y = FALL.top - fall * fall * 0.18 * H - fall * 0.82 * H;
        const w = width * (0.78 + 0.34 * t) * 0.5, bulge = Math.sqrt(1 - a * a * 0.8);
        // leaps from the lip, strikes one ledge on the way
        const z = FALL.z - 3.4 + 3.4 * Math.min(1, t / 0.1) + out + 0.9 * Math.sqrt(fall) + 0.55 * bulge + 0.35 * Math.exp(-(((fall - 0.55) / 0.07) ** 2));
        p.push(FALL.x + a * w + 0.12 * Math.sin(y * 0.8 + seed), y, z);
        n.push(a * 0.6, 0.25, 0.8);
        uv.push(a, fall);
        if (i < X && j < Y) { const k = j * (X + 1) + i; id.push(k, k + X + 1, k + 1, k + 1, k + X + 1, k + X + 2); }
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(id);
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { ...U, uSeed: { value: seed }, uDense: { value: dense } }, vertexShader: VERT, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      fragmentShader: /* glsl */ `${NOISE_GLSL}${SKY_GLSL}${LIGHT_GLSL} varying vec3 vW,vN; varying vec2 vUv; uniform float uSeed,uDense;
        void main(){
          float x = vUv.x*1.7 + uSeed, y = sqrt(vUv.y+.02)*2.6;
          float wob = texture2D(uNoise, vec2(x*.2, y*.5-uTime*.42)).r-.5;
          vec4 a = texture2D(uNoise, vec2(x*.55+wob*.05, y*.34-uTime*.62)), b = texture2D(uNoise, vec2(x*1.7+wob*.08, y*.62-uTime*.95+.3)), c = texture2D(uNoise, vec2(x*4.1, y*.95-uTime*1.25));
          float str = a.r*.5 + b.g*.36 + c.a*.26;
          float edge = 1.-smoothstep(.55,1., abs(vUv.x) + .5*(a.g-.5));
          float den = smoothstep(.62-uDense*.30, .92-uDense*.24, str + .22*vUv.y)*edge;
          den = max(den, .22*edge*uDense);
          vec3 N = normalize(vN + vec3((b.r-.5)*1.6, 0., (c.r-.5)*.6));
          float sh = shadowAt(vW, vec3(0.,0.,1.));
          vec3 light = uKeyCol*sh*(.12 + .20*max(dot(N,uKeyDir),0.)) + uAmbS*.62 + uFlash*vec3(.6,.7,1.)*.8;
          vec3 col = mix(vec3(.45,.68,.72), vec3(.96,.99,1.), smoothstep(.45,.9,str))*light;
          gl_FragColor = vec4(fog(col, vW), clamp(den,0.,1.)*.96);
        }`,
    }));
    m.renderOrder = 5;
    group.add(m);
  };
  sheet(FALL.width * 0.9, -0.15, 0.3, 1);
  sheet(FALL.width, 0.1, 4.1, 0.55);
  sheet(FALL.width * 0.62, 0.35, 8.7, 0.4);
  // a thread of water to one side
  const over = new THREE.Group();

  /* mist and drops at the foot */
  const r = rng(12), N = 110, k = [], q = [];
  for (let i = 0; i < N; i++) {
    const drop = i > 46;
    k.push(FALL.x + r.gauss() * FALL.width * 0.32, LAGOON.y + 0.1, FALL.z + 1.6 + r.gauss() * 0.5, r());
    q.push(r.range(-1, 1), drop ? r.range(1.4, 3.8) : r.range(0.5, 1.5), r.range(0.2, 1.4), drop ? r.range(0.025, 0.06) : r.range(1.3, 2.9));
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('k', new THREE.InstancedBufferAttribute(new Float32Array(k), 4));
  g.setAttribute('q', new THREE.InstancedBufferAttribute(new Float32Array(q), 4));
  g.instanceCount = N;
  const mist = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false,
    vertexShader: /* glsl */ `attribute vec4 k,q; varying vec2 c; varying float a,drop,id; uniform float uTime;
      void main(){
        drop = step(q.w,.2); float life = mix(3.4,.95,drop), n = uTime/life + k.w*7., age = fract(n); id = k.w;
        vec3 p = k.xyz + vec3(q.x*(.6+drop), q.y, q.z)*age*life*mix(.55,1.,drop) - vec3(0.,4.9*drop*age*age*life*life,0.);
        float s = q.w*mix(.45+.9*age, 1., drop); c = position.xy;
        a = mix(.20*sin(3.14159*age)*sin(3.14159*age), .8*(1.-age), drop);
        vec4 v = viewMatrix*vec4(p,1.); v.xy += c*s*vec2(1.,mix(1.,1.7,drop)); gl_Position = projectionMatrix*v;
      }`,
    fragmentShader: /* glsl */ `${NOISE_GLSL} varying vec2 c; varying float a,drop,id; uniform vec3 uKeyCol,uAmbS;
      void main(){ float r = length(c); if (r > 1.) discard; float n = texture2D(uNoise, c*.16+id*3.1+uTime*.01).r;
        float d = mix(smoothstep(1.,.1,r + .9*(n-.5)), 1.-r*r, drop); gl_FragColor = vec4(uKeyCol*.17 + uAmbS*.75, d*a); }`,
  }));
  mist.frustumCulled = false;
  mist.renderOrder = 12;
  over.add(mist);
  return { group, over };
}
