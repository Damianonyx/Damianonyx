// Butterflies on the path, gulls about the ship, fireflies round the treehouse.
import * as THREE from 'three';
import { Geo, V, instances } from './geo.js';
import { CELL, cellUv } from './textures.js';
import { U, lit, casts } from './shared.js';
import { HOUSE, LAGOON } from './layout.js';
import { trail } from './terrain.js';
import { rng, TAU, smooth } from './util.js';
import { eye } from './camera.js';
import { shipPose } from './timeline.js';

export function buildLife(atlas, ground) {
  const r = rng(55), group = new THREE.Group(), birds = new THREE.Group(), over = new THREE.Group();

  /* ---- butterflies ---- */
  const wing = lit({
    uniforms: { uAtlas: { value: atlas } }, side: THREE.DoubleSide, a2c: true, vertHead: 'attribute vec3 aWind;',
    // wings are drawn flat; the beat folds them about the body
    vert: `float beat = seed.x, q = position.x, e = sign(q); vec3 l = vec3(abs(q)*cos(beat)*e, position.y + abs(q)*sin(beat), position.z);
      w = M*vec4(l,1.); n = normalize(mat3(M)*vec3(-sin(beat)*e, cos(beat), 0.));`,
    fragHead: 'uniform sampler2D uAtlas;',
    frag: `vec4 t = texture2D(uAtlas, vUv); s.a = clamp((t.a-.45)/max(fwidth(t.a),.02)+.5,0.,1.); if (s.a < .05) discard; s.alb = t.rgb*1.15; s.trans = .8; s.rough = .4; s.emit = t.rgb*uAmbS*.10;`,
    cutHead: 'uniform sampler2D uAtlas;', cut: 'if (texture2D(uAtlas, vUv).a < .45) discard;',
  });
  const shape = (cell) => {
    const g = new Geo();
    for (const s of [-1, 1]) {
      const id = [[0, -0.5], [1, -0.5], [1, 0.5], [0, 0.5]].map(([x, z]) => g.vert(V(s * x, 0, z), V(0, 1, 0), ...cellUv(cell, x, 0.5 - z)));
      g.quad(...id);
    }
    return g;
  };
  const flocks = [CELL.morpho, CELL.monarch, CELL.sulphur].map((cell, k) => {
    const list = [];
    for (let i = 0; i < 11; i++) {
      const p = trail[Math.floor(trail.length * (0.16 + (0.8 * (i + r())) / 11))], side = r() < 0.5 ? -1 : 1, d = r.range(0.3, 2.1);
      list.push({ x: p.x - p.dz * side * d, z: p.z + p.dx * side * d, y: r.range(1.0, 2.5), s: r.range(0.085, 0.125) * (k === 0 ? 1.3 : 1), ph: r() * 40, sp: r.range(0.7, 1.2), rate: r.range(15, 21) * (k === 0 ? 0.62 : 1), wide: r.range(0.5, 1.4) });
    }
    // a few that cross the lagoon in front of the falls
    for (let i = 0; i < 4; i++) list.push({ x: LAGOON.x + r.range(-2, 5), z: LAGOON.z + r.range(6, 9.5), y: r.range(1.2, 3), s: 0.13, ph: r() * 40, sp: 0.9, rate: 14, wide: 1.6 });
    const mesh = casts(instances(shape(cell), wing, list.map(() => ({ m: new THREE.Matrix4() }))));
    mesh.frustumCulled = false;
    group.add(mesh);
    return { list, mesh };
  });
  const place = (b, t) => {
    const a = t * b.sp + b.ph;
    return V(b.x + b.wide * (Math.sin(a * 0.9) + 0.4 * Math.sin(a * 2.3 + 1)), ground(b.x, b.z) + b.y + 0.28 * Math.sin(a * 2.1) + 0.12 * Math.sin(a * 5.3), b.z + b.wide * (Math.cos(a * 0.77 + 1) + 0.4 * Math.sin(a * 1.9)));
  };

  /* ---- gulls ---- */
  const feather = lit({
    side: THREE.DoubleSide, vertHead: 'attribute vec3 aWind;',
    vert: `float a = seed.x, q = position.x, e = sign(q), ab = abs(q), in1 = min(ab,.42), out1 = max(ab-.42,0.);
      vec3 l = vec3(e*(in1*cos(a) + out1*cos(a*.2-.35)), position.y + in1*sin(a) + out1*sin(a*.2-.35+a*.4), position.z);
      w = M*vec4(l,1.); n = normalize(mat3(M)*mix(vec3(-e*sin(a),cos(a),0.), normal, step(.5,aWind.x)));`,
    frag: 's.alb = vC.rgb; s.trans = .35; s.rough = .9;',
  });
  const bird = new Geo(), WHITE = [0.86, 0.87, 0.88, 1], GREY = [0.42, 0.45, 0.5, 1], TIP = [0.05, 0.05, 0.06, 1];
  for (const s of [-1, 1]) {
    let prev = null;
    for (const [x, z0, z1, c] of [[0.05, -0.14, 0.14, WHITE], [0.42, -0.19, 0.08, GREY], [0.8, -0.1, 0.09, GREY], [1.12, 0.06, 0.13, TIP]]) {
      const row = [bird.vert(V(s * x, 0.02, z0), V(0, 1, 0), 0, 0, c), bird.vert(V(s * x, 0, z1), V(0, 1, 0), 0, 0, c)];
      if (prev) bird.quad(prev[0], prev[1], row[1], row[0]);
      prev = row;
    }
  }
  const from = bird.count;
  bird.tube([V(0, 0, -0.42), V(0, 0.01, -0.3), V(0, 0, -0.05), V(0, 0, 0.2), V(0, 0.01, 0.44)], (k) => [0.02, 0.07, 0.1, 0.075, 0.03][Math.round(k * 4)], 7, WHITE);
  for (let k = from; k < bird.count; k++) bird.w[k * 3] = 1;
  const gulls = Array.from({ length: 9 }, () => ({ ph: r() * TAU, R: r.range(7, 21), y: r.range(8, 23), sp: r.range(0.32, 0.5) * (r() < 0.3 ? -1 : 1), s: r.range(0.8, 1.05), beat: r.range(5, 7) }));
  const flock = instances(bird, feather, gulls.map(() => ({ m: new THREE.Matrix4() })));
  flock.frustumCulled = false;
  birds.add(flock);

  /* ---- fireflies ---- */
  const N = 420, p = [], k = [];
  for (let i = 0; i < N; i++) {
    // most gather along the camera's way in, the rest among the trees
    let x, z;
    if (i % 5 < 3) {
      const e = eye(32.5 + 7.8 * r()), a = r() * TAU, d = 1.4 + 7 * Math.sqrt(r());
      x = e[0] + Math.cos(a) * d + 2.5;
      z = e[2] + Math.sin(a) * d - 3;
      p.push(x, Math.max(ground(x, z) + 1, e[1] + r.range(-3.6, 1.8)), z);
    } else {
      const a = r() * TAU, d = 3 + 22 * Math.sqrt(r());
      x = HOUSE.x + Math.cos(a) * d;
      z = HOUSE.z + Math.sin(a) * d;
      p.push(x, ground(x, z) + r.range(0.6, 9), z);
    }
    k.push(r(), r(), r());
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('p', new THREE.InstancedBufferAttribute(new Float32Array(p), 3));
  g.setAttribute('k', new THREE.InstancedBufferAttribute(new Float32Array(k), 3));
  g.instanceCount = N;
  const on = { value: 0 };
  const flies = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: { ...U, uOn: on }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `attribute vec3 p,k; varying vec2 q; varying float a; uniform float uTime,uOn;
      void main(){
        float t = uTime*(.35+.4*k.x)+k.y*40.; vec3 w = p + vec3(sin(t*1.3)+.5*sin(t*2.9), .6*sin(t*1.7+k.z*6.), cos(t*1.1)+.5*sin(t*2.3+1.))*.75;
        float b = sin(uTime*(1.5+1.7*k.z)+k.x*40.); a = uOn*smoothstep(-.15,.75,b)*(.55+.6*k.y);
        vec4 v = viewMatrix*vec4(w,1.); float D = -v.z; q = position.xy; v.xy += q*max(.085, D*.0062); a *= smoothstep(.5,1.6,D)*smoothstep(70.,30.,D); gl_Position = projectionMatrix*v;
      }`,
    fragmentShader: 'varying vec2 q; varying float a; void main(){ float r = dot(q,q); if (r > 1. || a < .01) discard; gl_FragColor = vec4((vec3(1.,1.,.55)*exp(-r*26.)*5. + vec3(.62,.95,.18)*exp(-r*4.5)*.42)*a*(1.-r), 1.); }',
  }));
  flies.frustumCulled = false;
  flies.renderOrder = 21;
  over.add(flies);

  const m = new THREE.Matrix4(), look = new THREE.Vector3(), up = V(0, 1, 0);
  return [
    { group, from: 6, to: 23, update(t) {
      for (const { list, mesh } of flocks) {
        const seed = mesh.geometry.attributes.aSeed;
        list.forEach((b, i) => {
          const a = place(b, t), n = place(b, t + 0.12);
          m.lookAt(a, look.copy(n).setY(a.y + (n.y - a.y) * 0.3), up).scale(V(b.s, b.s, b.s * 1.7)).setPosition(a);
          mesh.setMatrixAt(i, m);
          // quick beats, then a short glide
          const glide = smooth(0.55, 0.9, Math.sin(t * 1.9 + b.ph)), beat = 0.45 + 0.95 * Math.sin(t * b.rate + b.ph);
          seed.setX(i, beat * (1 - glide) + 0.35 * glide);
        });
        mesh.instanceMatrix.needsUpdate = seed.needsUpdate = true;
      }
    } },
    { group: birds, from: 0, to: 13, update(t) {
      const s = shipPose(t), seed = flock.geometry.attributes.aSeed;
      gulls.forEach((b, i) => {
        const at = (q) => {
          const a = b.ph + q * b.sp;
          return V(s.x + 5 + Math.cos(a) * b.R * 1.4, b.y + 1.6 * Math.sin(q * 0.7 + b.ph), s.z - 7 + Math.sin(a) * b.R);
        };
        const a = at(t), n = at(t + 0.1), bank = V(Math.cos(b.ph + t * b.sp) * -0.45, 1, Math.sin(b.ph + t * b.sp) * -0.45).normalize();
        m.lookAt(a, n, bank).scale(V(b.s, b.s, b.s)).setPosition(a);
        flock.setMatrixAt(i, m);
        const glide = smooth(-0.1, 0.5, Math.sin(t * 0.8 + b.ph * 3));
        seed.setX(i, 0.16 + (1 - glide) * 0.55 * Math.sin(t * b.beat + b.ph));
      });
      flock.instanceMatrix.needsUpdate = seed.needsUpdate = true;
    } },
    { group: new THREE.Group(), over, from: 31, update(t) { on.value = smooth(32, 34.2, t) * (1 - smooth(41, 42.5, t)); } },
  ];
}
