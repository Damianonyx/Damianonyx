// Timber, sailcloth and lamp glass, and the boardwalk made of the first.
import * as THREE from 'three';
import { lit, casts } from './shared.js';
import { Geo, V, at, between } from './geo.js';
import { trail } from './terrain.js';
import { rng, lerp } from './util.js';

/**
 * vC.a chooses the surface: above 0.9 a planked hull or wall, below 0.02 a pane
 * lit from inside, anything between a single timber of that shade.
 */
export function woodMaterial() {
  return lit({ frag: /* glsl */ `
    vec2 g = vUv; vec4 n = texture2D(uNoise, g*vec2(.10,1.1)), n2 = texture2D(uNoise, g*vec2(.35,4.)+.2);
    if (vC.a < .02) {
      s.alb = vec3(.02,.03,.04); s.spec = .06; s.rough = .1;
      s.emit = vC.rgb*uLanOn*(.45 + 1.1*n.r)*(1.7 + .5*sin(uTime*7.+vW.x*3.)*sin(uTime*11.3+vW.z));
    } else {
      float shade = vC.a > .9 ? .5 : vC.a;
      vec3 c = vC.rgb*(.52 + .5*n.r + .5*(n2.a-.3) + .5*(shade-.5));
      c = mix(c, vec3(dot(c,vec3(.33)))*vec3(1.08,1.02,.94), .30*smoothstep(.4,.8,n2.r)); // weathered silver
      float knot = smoothstep(.80,.92, texture2D(uNoise, g*vec2(.5,1.9)+.6).b); c *= 1. - .4*knot;
      if (vC.a > .9) {
        float row = floor(g.y/.27), f = fract(g.y/.27), id = h12(vec2(row,3.)), b = g.x/2.9 + id*7.;
        float seam = smoothstep(0.,.10,f)*smoothstep(1.,.90,f)*smoothstep(0.,.010,fract(b));
        c *= mix(.30,1.,seam)*(.78 + .44*h12(vec2(row,floor(b))));
        s.n = normalize(s.n + vec3(0.,(f-.5)*.35*step(.8,abs(f*2.-1.)),0.));
      }
      s.alb = c; s.n = normalize(s.n + vec3(n2.a-.5, n2.r-.5, n2.g-.5)*.22); s.rough = .72;
    }` });
}

export function clothMaterial() {
  return lit({
    side: THREE.DoubleSide, vertHead: 'attribute vec3 aWind;',
    vert: `float k = aWind.x; w.xyz += n*k*(sin(uTime*2.1 + position.x*.9 + position.y*.7)*.10 + sin(uTime*5.3 - position.y*1.9 + position.x*1.7)*.035*(1.+3.*uWind));
      w.xyz += vec3(uWindDir.x,0.,uWindDir.y)*aWind.y*sin(uTime*7. - aWind.y*4.)*.22;`,
    frag: /* glsl */ `
      vec4 n = texture2D(uNoise, vUv*.045), n2 = texture2D(uNoise, vUv*.33+.4);
      float seam = smoothstep(0.,.045,abs(fract(vUv.x/.85)-.5)*.85);
      s.alb = vC.rgb*(.72 + .36*n.r + .16*(n2.r-.5))*mix(.80,1.,seam);
      s.alb = mix(s.alb, s.alb*vec3(.80,.66,.48), smoothstep(.55,.85,n2.g*.5+n.b*.6)*.55);
      s.n = normalize(s.n + vec3(n2.a-.5,n2.r-.5,0.)*.16); s.trans = .85; s.rough = .9; s.ao = vC.a;`,
  });
}

export function buildBoardwalk(wood, ground) {
  const g = new Geo(), r = rng(91), deck = (p) => ground(p.x, p.z) + 0.2;
  let last = -1;
  const planks = trail.filter((p) => p.z < 74.5);
  planks.forEach((p, i) => {
    const yaw = Math.atan2(p.dx, p.dz), y = deck(p), wide = 1.45 + r.range(-0.07, 0.07);
    const c = lerp(0.85, 1.15, r());
    g.box(wide, 0.055, 0.222, at(p.x + r.range(-0.03, 0.03), y + r.range(-0.008, 0.008), p.z, yaw + r.range(-0.03, 0.03), r.range(-0.02, 0.02), r.range(-0.012, 0.012)), [0.5 * c, 0.37 * c, 0.24 * c, r.range(0.2, 0.75)]);
    if (i % 8 === 0) {
      for (const s of [-1, 1]) {
        const nx = -p.dz * s, nz = p.dx * s, x = p.x + nx * 0.64, z = p.z + nz * 0.64;
        g.box(0.09, 0.5, 0.09, at(x, y - 0.28, z, yaw), [0.36, 0.27, 0.18, 0.4]);
      }
      last = i;
    }
  });
  // stringers under the planks, and posts with a rope where the path climbs
  for (const s of [-1, 1]) {
    const pts = planks.filter((_, i) => i % 6 === 0).map((p) => V(p.x - p.dz * s * 0.52, deck(p) - 0.09, p.z + p.dx * s * 0.52));
    g.tube(pts, 0.05, 5, [0.3, 0.22, 0.15, 0.4]);
  }
  const railed = planks.filter((p) => p.z < 58);
  for (const s of [-1, 1]) {
    const tops = [];
    railed.forEach((p, i) => {
      if (i % 9) return;
      const x = p.x - p.dz * s * 0.78, z = p.z + p.dx * s * 0.78, y = deck(p);
      g.tube([V(x, y - 0.6, z), V(x + r.range(-0.03, 0.03), y + 0.82, z + r.range(-0.03, 0.03))], (k) => 0.05 - 0.008 * k, 6, [0.44, 0.33, 0.22, 0.5]);
      tops.push(V(x, y + 0.74, z));
    });
    const rope = [];
    for (let i = 0; i + 1 < tops.length; i++) for (let k = 0; k < 6; k++) rope.push(tops[i].clone().lerp(tops[i + 1], k / 6).add(V(0, -0.5 * (k / 6) * (1 - k / 6), 0)));
    rope.push(tops.at(-1));
    g.tube(rope, 0.021, 5, [0.62, 0.5, 0.33, 0.6]);
  }
  const m = casts(new THREE.Mesh(g.build(), wood));
  const group = new THREE.Group();
  group.add(m);
  return group;
}

export const beam = (g, a, b, w, h, c) => {
  const { m, len } = between(a, b);
  return g.box(len, h, w, m, c);
};
