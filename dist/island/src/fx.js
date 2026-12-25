// The storm: rain, leaves torn loose, lightning, and spray where waves hit rock.
// Every drop's place is worked out from the film time alone.
import * as THREE from 'three';
import { U, NOISE_GLSL, SKY_GLSL } from './shared.js';
import { rng, TAU, lerp } from './util.js';
import { STRIKES, flash, rain, landings, swell } from './timeline.js';
import { cliffs } from './terrain.js';
import { CELL, cellUv } from './textures.js';

const QUAD = new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3);
const sprites = (count, attrs, material) => {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', QUAD);
  g.setIndex([0, 1, 2, 0, 2, 3]);
  for (const [name, list, size] of attrs) g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(list), size));
  g.instanceCount = count;
  const m = new THREE.Mesh(g, material);
  m.frustumCulled = false;
  return m;
};

export function buildStorm(land, atlas, eye) {
  const r = rng(31), over = new THREE.Group(), group = new THREE.Group();

  /* ---- rain: a box of streaks that travels with the camera ---- */
  const N = 9000, seeds = [];
  for (let i = 0; i < N; i++) seeds.push(r(), r(), r(), r());
  const amount = { value: 0 };
  const drops = sprites(N, [['k', seeds, 4]], new THREE.ShaderMaterial({
    uniforms: { ...U, uAmount: amount }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: /* glsl */ `attribute vec4 k; varying float a; varying vec2 q; uniform float uTime,uAmount,uWindT,uWind; uniform vec2 uWindDir;
      void main(){
        // three nested boxes: near, middle, far
        float ring = k.w < .3 ? 0. : k.w < .65 ? 1. : 2.; vec3 box = vec3(14.,11.,14.)*(1. + ring*1.35);
        vec3 v = vec3(uWindDir.x*8.*uWind, -15.5 - 3.*k.w, uWindDir.y*8.*uWind);
        vec3 p = k.xyz*box + vec3(uWindDir.x*uWindT*.8, v.y*uTime, uWindDir.y*uWindT*.8);
        p = mod(p - cameraPosition, box) - .5*box + cameraPosition;
        vec3 dir = normalize(v), side = normalize(cross(dir, cameraPosition - p)); float D = length(cameraPosition-p);
        q = position.xy; float len = .30 + .22*k.w, wide = max(.0035, D*.0010);
        vec3 w = p + dir*q.y*len + side*q.x*wide;
        a = step(fract(k.w*37.), uAmount)*smoothstep(.6,2.2,D)*smoothstep(.5*box.x, .3*box.x, D)*mix(.30,.17,ring*.5)*min(1., .0052/wide + .35);
        gl_Position = projectionMatrix*viewMatrix*vec4(w,1.);
      }`,
    fragmentShader: /* glsl */ `varying float a; varying vec2 q; uniform vec3 uAmbS; uniform float uFlash;
      void main(){ if (a < .01) discard; gl_FragColor = vec4(uAmbS*1.6 + .16 + uFlash*vec3(1.6,1.8,2.3), a*max(1.-q.x*q.x,0.)*max(1.-q.y*q.y,0.)); }`,
  }));
  drops.renderOrder = 30;
  over.add(drops);

  /* ---- leaves on the wind ---- */
  const L = 150, lk = [], uvs = cellUv(CELL.stripe, 0, 0).concat(cellUv(CELL.stripe, 1, 1));
  for (let i = 0; i < L; i++) lk.push(r(), r(), r(), r());
  const litter = sprites(L, [['k', lk, 4]], new THREE.ShaderMaterial({
    uniforms: { ...U, uAtlas: { value: atlas }, uCell: { value: new THREE.Vector4(...uvs) }, uAmount: amount }, side: THREE.DoubleSide,
    vertexShader: /* glsl */ `attribute vec4 k; varying vec2 q; varying float s; uniform float uTime,uWindT,uAmount; uniform vec2 uWindDir;
      void main(){
        vec3 box = vec3(38.,15.,38.), p = k.xyz*box + vec3(uWindDir.x*uWindT*(1.3+k.w), sin(uTime*(1.+k.w)+k.x*20.)*1.6 - uTime*.7, uWindDir.y*uWindT*(1.3+k.w));
        p = mod(p - cameraPosition, box) - .5*box + cameraPosition; q = position.xy; s = k.w;
        float a = uTime*(5.+6.*k.w)+k.x*40., b = uTime*(3.+5.*k.y)+k.z*30.;
        vec3 X = vec3(cos(a),sin(a)*.6,sin(a)*.8), Y = normalize(cross(X, vec3(sin(b),cos(b),.3)));
        gl_Position = projectionMatrix*viewMatrix*vec4(p + (X*q.y*.16 + Y*q.x*.045*(1.-.8*abs(q.y)))*step(.02,uAmount), 1.);
      }`,
    fragmentShader: /* glsl */ `varying vec2 q; varying float s; uniform sampler2D uAtlas; uniform vec4 uCell; uniform vec3 uAmbS; uniform float uFlash;
      void main(){ vec3 c = texture2D(uAtlas, mix(uCell.xy,uCell.zw,q*.5+.5)).rgb*mix(vec3(1.),vec3(1.9,1.1,.5),step(.55,s)); gl_FragColor = vec4(c*(uAmbS*1.1+uFlash*.8), 1.); }`,
  }));
  over.add(litter);

  /* ---- spray ---- */
  // the points where the sea meets the cliffs in view, and the moments crests reach them
  const spots = [];
  for (let a = -0.75; a < 0.72; a += 0.055) {
    for (let d = 132; d > 60; d -= 0.5) {
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      if (land.ground(x, z) > 0.3) {
        if (cliffs(x, z) > 0.4) spots.push({ x: x + Math.cos(a) * 1.2, z: z + Math.sin(a) * 1.2, a, w: r.range(0.55, 1.25) });
        break;
      }
    }
  }
  const p0 = [], v0 = [], q0 = [];
  const crashes = [];
  for (const s of spots) {
    for (const t of landings(s.x, s.z, 21.8, 33)) {
      const force = swell(t) * s.w;
      if (force < 0.25) continue;
      crashes.push({ t, x: s.x, z: s.z, force });
      const puffs = 24, beads = 46;
      for (let i = 0; i < puffs + beads; i++) {
        const drop = i >= puffs, along = r.gauss() * 1.7, up = (drop ? r.range(4, 13.5) : r.range(2, 9.2)) * Math.sqrt(force), out = r.range(-0.4, 3.4);
        p0.push(s.x - Math.sin(s.a) * along, r.range(0, 0.9), s.z + Math.cos(s.a) * along, t + r.range(-0.12, 0.35));
        v0.push(Math.cos(s.a) * out - Math.sin(s.a) * r.gauss() * 1.5, up, Math.sin(s.a) * out + Math.cos(s.a) * r.gauss() * 1.5, drop ? r.range(0.03, 0.085) : r.range(0.75, 1.9) * Math.sqrt(force));
        q0.push(drop ? 1 : 0, r());
      }
    }
  }
  const spray = sprites(p0.length / 4, [['p', p0, 4], ['v', v0, 4], ['q', q0, 2]], new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false,
    vertexShader: /* glsl */ `attribute vec4 p,v; attribute vec2 q; varying vec2 c; varying float a,id,drop; varying vec3 w; uniform float uTime,uWind; uniform vec2 uWindDir;
      void main(){
        float life = mix(1.9,1.7,q.x), t = uTime - p.w; drop = q.x; id = q.y; c = position.xy;
        if (t <= 0. || t >= life) { gl_Position = vec4(2.,2.,2.,1.); a = 0.; w = vec3(0.); return; }
        float drag = mix(1.5,.25,q.x), k = (1.-exp(-drag*t))/drag;
        w = p.xyz + v.xyz*k + vec3(uWindDir.x,0.,uWindDir.y)*uWind*mix(3.4,1.2,q.x)*t*t*.5; w.y -= mix(1.7,9.,q.x)*.5*t*t*mix(1.2,1.,q.x);
        float g = t/life, s = v.w*mix(.35+1.9*sqrt(g), 1., q.x); a = mix(.62*smoothstep(0.,.10,g)*pow(1.-g,1.5), .9*(1.-g), q.x);
        vec4 e = viewMatrix*vec4(w,1.); vec3 ev = mat3(viewMatrix)*vec3(v.x, v.y-9.*t, v.z); vec2 d = normalize(ev.xy+1e-4);
        vec2 o = q.x > .5 ? d*c.y*s*2.6 + vec2(-d.y,d.x)*c.x*s : c*s; e.xy += o; gl_Position = projectionMatrix*e;
      }`,
    fragmentShader: /* glsl */ `${NOISE_GLSL}${SKY_GLSL} varying vec2 c; varying float a,id,drop; varying vec3 w; uniform vec3 uAmbS,uAmbG,uKeyCol; uniform float uFog;
      void main(){ float r = length(c); if (r > 1. || a < .004) discard;
        vec4 n = texture2D(uNoise, c*.21 + id*5.3);
        float d = mix(smoothstep(1.,.15, r + 1.15*(n.r*.55+n.g*.45-.5)), 1.-r*r, drop);
        vec3 col = mix(uAmbG*1.4+uAmbS*.5, uAmbS*1.25 + uKeyCol*.2, clamp(.55+.45*c.y+.5*(n.r-.5),0.,1.)) + uFlash*vec3(.7,.82,1.1);
        float D = length(w-cameraPosition); col = mix(col, skyBase(normalize(w-cameraPosition)*vec3(1.,.2,1.)), 1.-exp(-D*uFog));
        gl_FragColor = vec4(col, d*a); }`,
  }));
  spray.renderOrder = 25;
  over.add(spray);

  /* ---- lightning: a jagged channel that splits as it falls ---- */
  const bolts = STRIKES.filter((s) => s.bolt).map((s, n) => {
    const rb = rng(700 + n * 13), P = [], K = [], from = eye(s.t), far = 1500, dir = new THREE.Vector3(s.x, 0, s.z).normalize(), side = new THREE.Vector3(-dir.z, 0, dir.x);
    const walk = (x, y, z, drift, w, bottom, depth) => {
      let px = x, py = y, pz = z;
      while (py > bottom) {
        const len = rb.range(10, 34), nx = px + drift * len + rb.gauss() * len * 0.62, ny = py - len, nz = pz + rb.gauss() * len * 0.4;
        P.push(px, py, pz, nx, ny, nz);
        K.push(w, 1 - (py - bottom) / (y - bottom + 1), depth);
        if (depth < 2 && rb() < (depth ? 0.05 : 0.14)) walk(nx, ny, nz, rb.range(0.4, 1.3) * (rb() < 0.5 ? -1 : 1), w * 0.45, Math.max(0, ny - rb.range(90, 260)), depth + 1);
        [px, py, pz] = [nx, ny, nz];
        w *= 0.996;
      }
    };
    walk(0, 640, 0, rb.range(-0.15, 0.15), 1, 0, 0);
    const seg = K.length / 3, g = new THREE.InstancedBufferGeometry(), a = [], b = [];
    for (let i = 0; i < seg; i++) {
      const at = (o) => {
        const [x, y, z] = [P[i * 6 + o], P[i * 6 + o + 1], P[i * 6 + o + 2]];
        return [from[0] + dir.x * (far + z) + side.x * x, y, from[2] + dir.z * (far + z) + side.z * x];
      };
      a.push(...at(0));
      b.push(...at(3));
    }
    const u = { value: 0 };
    const m = sprites(seg, [['a', a, 3], ['b', b, 3], ['k', K, 3]], new THREE.ShaderMaterial({
      uniforms: { ...U, uOn: u }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec3 a,b,k; varying float x,w; void main(){ vec3 d = normalize(b-a), s = normalize(cross(d, cameraPosition-a)); x = position.x; w = k.x; vec3 p = mix(a,b,position.y*.52+.5) + s*x*(5. + 13.*k.x); gl_Position = projectionMatrix*viewMatrix*vec4(p,1.); }`,
      fragmentShader: `varying float x,w; uniform float uOn; void main(){ float c = exp(-x*x*90./(.3+w)) , g = exp(-x*x*7.)*.10*w; gl_FragColor = vec4((vec3(1.,.96,1.)*c*7. + vec3(.45,.5,1.)*g*3.)*uOn*(1.-x*x)*(.35+.65*w), 1.); }`,
    }));
    m.renderOrder = 2;
    over.add(m);
    return { s, m, u };
  });

  return {
    group, over, crashes, from: 21, to: 35,
    update(t) {
      amount.value = rain(t);
      drops.visible = amount.value > 0.01;
      litter.visible = amount.value > 0.02;
      for (const b of bolts) {
        b.u.value = flash(b.s, t) ** 1.5;
        b.m.visible = b.u.value > 0.01;
      }
    },
  };
}
