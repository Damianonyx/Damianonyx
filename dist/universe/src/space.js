// Saturn, its rings, its moons, and the jewel it becomes.
import * as THREE from '../vendor/three.module.min.js';
import { U, NOISE_TEX } from './shared.js';
import { boulder } from './geometry.js';
import { CUE } from './timeline.js';
import { cameraAt, toLocal } from './camera.js';
import { rng, TAU, smooth, smoother, lerp, clamp } from './util.js';

const RP = 1.95; // equatorial radius, so ring A lands on the watch's chapter ring
const FLAT = 0.902; // Saturn is the most oblate planet
const JEWEL = 0.36; // radius it shrinks to at the hub of the hands
const R_IN = 1.2 * RP, R_OUT = 2.36 * RP;

/** Ring optical depth and tint by radius, after the Cassini occultation profile. */
function ringTexture() {
  const W = 4096;
  const data = new Uint8Array(W * 4);
  const r = rng(61);
  const oct = [18, 60, 190, 620, 1900].map((f) => ({ f, v: Float32Array.from({ length: f + 2 }, () => r()) }));
  const n = (x, i) => {
    const o = oct[i], p = x * o.f, k = Math.floor(p), u = p - k, s = u * u * (3 - 2 * u);
    return o.v[k] * (1 - s) + o.v[k + 1] * s;
  };
  const st = (a, b, x) => smooth(a, b, x);
  for (let i = 0; i < W; i++) {
    const x = i / (W - 1);
    const q = lerp(1.2, 2.36, x); // planetary radii
    const g = n(x, 0) * 0.25 + n(x, 1) * 0.25 + n(x, 2) * 0.22 + n(x, 3) * 0.17 + n(x, 4) * 0.11;
    let d = 0;
    const C = st(1.235, 1.26, q) * (1 - st(1.515, 1.527, q));
    d += C * (0.07 + 0.10 * st(1.25, 1.5, q) + 0.18 * Math.pow(n(x, 2), 4) + 0.08 * (g - 0.5));
    const B = st(1.522, 1.532, q) * (1 - st(1.946, 1.952, q));
    d += B * clamp(0.62 + 0.30 * st(1.62, 1.8, q) + 0.75 * (g - 0.5), 0.25, 1);
    const Cas = st(1.95, 1.956, q) * (1 - st(2.02, 2.027, q));
    d += Cas * (0.05 + 0.10 * Math.pow(n(x, 2), 3));
    const Ar = st(2.022, 2.03, q) * (1 - st(2.266, 2.27, q));
    d += Ar * clamp(0.52 + 0.45 * (g - 0.5) - 0.06 * st(2.1, 2.2, q), 0.1, 1);
    d *= 1 - (st(2.2105, 2.2125, q) - st(2.2165, 2.2185, q)) * 0.96; // Encke
    d *= 1 - (st(2.262, 2.2628, q) - st(2.2642, 2.265, q)) * 0.9; // Keeler
    d += Math.exp(-(((q - 2.326) / 0.0035) ** 2)) * 0.30; // the F ring
    const tone = 0.62 + 0.38 * n(x, 1) * 0.6 + 0.2 * (n(x, 3) - 0.5) + 0.12 * B;
    const warm = clamp(0.35 + 0.65 * B * st(1.55, 1.8, q) + 0.3 * (n(x, 0) - 0.5));
    data[i * 4] = clamp(d) * 255;
    data[i * 4 + 1] = clamp(tone) * 255;
    data[i * 4 + 2] = warm * 255;
    data[i * 4 + 3] = clamp(g) * 255;
  }
  const t = new THREE.DataTexture(data, W, 1);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 16;
  t.needsUpdate = true;
  return t;
}

export function buildSpace(M) {
  const group = new THREE.Group();
  const saturn = new THREE.Group();
  group.add(saturn);
  const rand = rng(2024);
  const tRing = ringTexture();
  const S = {
    ...U,
    tRing: { value: tRing },
    uJewel: { value: 0 },
    uRingShadow: { value: 1 },
    uSweep: { value: 0 },
    uRingOn: { value: 1 },
    uFine: { value: 0 },
    uGoldRing: { value: 0 },
  };
  const RINGFN = /* glsl */ `
  uniform sampler2D tRing;
  vec4 ringAt(float r){ return texture2D(tRing, vec2((r-${R_IN.toFixed(4)})/${(R_OUT - R_IN).toFixed(4)}, .5)); }`;

  /* ---- the planet ---- */
  const pGeo = new THREE.SphereGeometry(RP, 160, 100);
  pGeo.rotateX(Math.PI / 2); // poles on z
  pGeo.scale(1, 1, FLAT);
  pGeo.computeVertexNormals();
  {
    // sphere seam normals
    const g = pGeo.attributes, v = new THREE.Vector3();
    for (let i = 0; i < g.position.count; i++) {
      v.fromBufferAttribute(g.position, i);
      v.z /= FLAT * FLAT;
      v.normalize();
      g.normal.setXYZ(i, v.x, v.y, v.z);
    }
  }
  const pMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 1, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03 });
  pMat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, S);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vOp; varying vec3 vWn;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvOp = position; vWn = normalize(mat3(modelMatrix)*normal);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vOp; varying vec3 vWn; uniform float uJewel, uRingShadow, uTime; uniform vec3 uSun; ${NOISE_TEX}${RINGFN}
        float pShade;
        vec3 bands(float la){
          // belts and zones, pale gold to butterscotch, blue-grey towards the pole
          vec3 a = vec3(.86,.70,.47), b = vec3(.70,.50,.30), c = vec3(.93,.83,.64), d = vec3(.54,.38,.24);
          float f = texture2D(uNoise, vec2(la*.55+.13, .37)).r, g = texture2D(uNoise, vec2(la*1.9+.4, .71)).g, h = texture2D(uNoise, vec2(la*6.3, .19)).r;
          vec3 k = mix(b, a, smoothstep(.30,.62,f)); k = mix(k, c, smoothstep(.52,.72,g)*.75);
          k = mix(k, d, smoothstep(.55,.80,h)*.38);
          k = mix(k, c*1.06, exp(-pow(la*7.,2.))*.85);
          float north = smoothstep(.62,.95,la);
          k = mix(k, vec3(.44,.47,.44), north*.55);
          return k; }`)
      .replace('#include <map_fragment>', /* glsl */ `
        vec3 pn = normalize(vec3(vOp.xy, vOp.z/${FLAT}));
        float lat = pn.z, lon = atan(pn.y, pn.x)/6.2831853;
        // jets shear the clouds; the polar jet stands in a hexagon
        float shear = lon*3. + uTime*.012*(1.-lat*lat);
        float ripple = (texture2D(uNoise, vec2(lon*2.+uTime*.0016, lat*1.3)).r-.5)*.040 + (texture2D(uNoise, vec2(lon*7., lat*4.)).g-.5)*.016;
        float hexA = atan(vOp.y, vOp.x), pr = length(vOp.xy)/${RP.toFixed(3)};
        float hx = pr*(1.+.055*cos(hexA*6.)*smoothstep(.05,.2,pr));
        vec3 col = bands(lat + ripple*(1.-smoothstep(.75,.98,lat)));
        float jet = smoothstep(.222,.232,hx) - smoothstep(.246,.262,hx);
        vec3 polar = mix(vec3(.30,.33,.30), vec3(.50,.47,.36), smoothstep(.0,.22,hx)*.8+.25*sin(hx*120.)*.3);
        if (lat > 0.) { col = mix(col, polar, 1.-smoothstep(.20,.262,hx)); col *= 1.-.32*jet; col *= 1.-.6*exp(-pow(hx*26.,2.)); }
        // vortices and festoons
        float st = texture2D(uNoise, vec2(lon*9.+uTime*.004, lat*9.)).b; col *= .955+.09*st;
        // jewel state: engraved gold and lapis bands
        vec3 enamel = mix(vec3(1.,.66,.27), vec3(.010,.050,.26), smoothstep(-.12,.12, sin(lat*21.+1.)));
        gl_FragColor = vec4(0.);
        // ring shadow falling across the clouds
        vec3 pw = vWp0;
        float k = -pw.z/uSun.z; vec3 hit = pw + uSun*k;
        float sh = k > 0. ? ringAt(length(hit.xy)).r : 0.;
        pShade = 1. - uRingShadow*.86*(1.-exp(-sh*2.4))*step(0.,k);
        float mu = max(0., dot(normalize(vWn), uSun));
        diffuseColor.rgb = mix(col*vec3(.98,.94,.90), enamel, uJewel);`)
      .replace('gl_FragColor = vec4(0.);', '')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(1., .2, uJewel);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = uJewel*.9;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directDiffuse *= mix(pShade, 1., uJewel);
        reflectedLight.directSpecular *= uJewel;
        reflectedLight.indirectSpecular *= uJewel; reflectedLight.indirectDiffuse *= uJewel;
        clearcoatSpecularIndirect *= uJewel; clearcoatSpecularDirect *= uJewel;`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        { // haze along the limb, and ringshine on the night side
          float fr = pow(1.-max(0.,dot(normalize(vViewPosition), normalize(vNormal))), 3.);
          totalEmissiveRadiance += (1.-uJewel)*(fr*vec3(.55,.42,.26)*smoothstep(-.05,.55,mu)*pShade*.9 + col*vec3(.020,.017,.013)*(1.-mu)); }`);
    // world position without swing: the planet only shows while the watch hangs still, or as a jewel
    s.vertexShader = s.vertexShader.replace('varying vec3 vWn;', 'varying vec3 vWn; varying vec3 vWp0;').replace('vOp = position;', 'vOp = position; vWp0 = position;');
    s.fragmentShader = s.fragmentShader.replace('varying vec3 vWn;', 'varying vec3 vWn; varying vec3 vWp0;');
  };
  const planet = new THREE.Mesh(pGeo, pMat);
  planet.castShadow = true;
  saturn.add(planet);

  // soft outer atmosphere
  const airU = { ...S, uFadeA: { value: 1 } };
  const air = new THREE.Mesh(pGeo, new THREE.ShaderMaterial({
    uniforms: airU, side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec3 n; varying vec3 v; void main(){ n = normalize(normalMatrix*normal); vec4 mv = modelViewMatrix*vec4(position*1.022,1.); v = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `varying vec3 n; varying vec3 v; uniform vec3 uSun; uniform float uFadeA; void main(){ float d = max(0.,-dot(n,v)); float l = dot(n, normalize(mat3(viewMatrix)*uSun)); gl_FragColor = vec4(vec3(.9,.72,.48)*pow(d,1.6)*1.5*smoothstep(-.25,.6,l)*uFadeA,1.); }`,
  }));
  saturn.add(air);

  /* ---- the rings ---- */
  const rGeo = new THREE.RingGeometry(R_IN, R_OUT, 256, 24);
  const rings = new THREE.Mesh(rGeo, new THREE.ShaderMaterial({
    uniforms: S, side: THREE.DoubleSide, transparent: true, depthWrite: true,
    vertexShader: `varying vec3 vP; varying vec3 vV; void main(){ vP = position; vec4 mv = modelViewMatrix*vec4(position,1.); vV = (inverse(modelMatrix)*vec4(cameraPosition,1.)).xyz - position; gl_Position = projectionMatrix*mv; }`,
    fragmentShader: /* glsl */ `varying vec3 vP; varying vec3 vV; uniform vec3 uSun; uniform float uSweep, uRingOn, uFine, uTime; ${NOISE_TEX}${RINGFN}
      void main(){
        float r = length(vP.xy);
        float ang = atan(vP.x, vP.y); if (ang < 0.) ang += 6.2831853;
        // the golden sweep that turns ice into clockwork
        float behind = ang + (nz(vP.xy*.6)-.5)*.10 - uSweep;
        if (uSweep > 0. && behind < 0.) discard;
        vec4 q = ringAt(r);
        float dist = length(vV); vec3 v = vV/dist;
        // up close the sheet breaks into clumps and wakes
        float close = uFine*(1.-smoothstep(.25,2.6,dist));
        vec2 pol = vec2(r*7., ang*r*2.2 + r*5.);
        float grain = texture2D(uNoise, pol*.9).r*.45 + texture2D(uNoise, pol*4.7).g*.35 + texture2D(uNoise, pol*21.).r*.35;
        float dens = q.r * mix(1., smoothstep(.30,.86,grain)*1.75, close*.85);
        // spokes, faint radial smudges in the B ring
        float mu = abs(v.z)+.02;
        float tau = dens*2.6;
        float a = 1.-exp(-tau/ mix(1., mu, .55) );
        a *= mix(1., smoothstep(.02,.65,dist), uFine);
        // lit face or the face light has to soak through
        float sameSide = step(0., v.z*uSun.z);
        float lit = mix(exp(-tau*1.1)*tau*1.35, .92, sameSide);
        float cosA = dot(-v, uSun);
        float fwd = pow(max(0.,cosA),7.)*1.7;             // dust glows against the Sun
        float back = .82+.28*pow(max(0.,-cosA),10.);
        vec3 ice = mix(vec3(.74,.72,.69), vec3(.90,.73,.52), q.b);
        vec3 c = ice*(.35+.85*q.g)*(lit*back + fwd*(1.-q.r*.7))*(.55+.75*q.a)*1.05;
        // the planet's shadow
        vec3 o = vec3(vP.xy, 0.), s = uSun; o.z /= ${FLAT}; s.z /= ${FLAT};
        float bq = dot(o,s), aq = dot(s,s), cq = dot(o,o);
        float dq = sqrt(max(0., cq - bq*bq/aq));
        float shadow = bq < 0. ? smoothstep(${(RP * 0.985).toFixed(3)}, ${(RP * 1.02).toFixed(3)}, dq) : 1.;
        c *= mix(.012, 1., shadow);
        // the sweep's leading edge burns gold
        float edge = uSweep > 0. ? exp(-behind*9.) : 0.;
        c = mix(c, c*vec3(1.35,.80,.34), clamp(edge*1.4,0.,1.)); c += edge*edge*vec3(5.,2.2,.6)*q.r;
        a = max(a, edge*q.r*.9);
        if (a < .004) discard;
        gl_FragColor = vec4(c, a*uRingOn);
      }`,
  }));
  rings.renderOrder = 5;
  saturn.add(rings);

  /* ---- ring debris around the lens ---- */
  const ice = [];
  const iceMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.86, 0.82, 0.76), roughness: 0.55, metalness: 0, flatShading: true });
  iceMat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, S);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aI; uniform float uTime; varying float vT; varying vec3 vWq;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        { float a = uTime*aI.x + aI.y*6.28; vec3 k = normalize(vec3(sin(aI.y*40.), cos(aI.z*50.), sin(aI.z*23.)+.2));
          transformed = transformed*cos(a) + cross(k, transformed)*sin(a) + k*dot(k,transformed)*(1.-cos(a)); vT = aI.w; }`)
      .replace('#include <project_vertex>', `
        { // boulders exist only near the lens; further off the sheet itself takes over
          float dv = length((modelViewMatrix*instanceMatrix*vec4(0.,0.,0.,1.)).xyz);
          transformed *= 1.-smoothstep(1.2, 3.4, dv); }
        #include <project_vertex>
        vWq = (instanceMatrix*vec4(transformed,1.)).xyz;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vT; varying vec3 vWq; uniform vec3 uSun;')
      .replace('#include <map_fragment>', 'diffuseColor.rgb = mix(vec3(.90,.89,.88), vec3(.80,.60,.42), vT)*.95;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        { vec3 o = vWq, s = uSun; float bq = dot(o,s); float dq = sqrt(max(0., dot(o,o)-bq*bq));
          float sh = bq < 0. ? smoothstep(${(RP * 0.97).toFixed(3)}, ${(RP * 1.03).toFixed(3)}, dq) : 1.;
          reflectedLight.directDiffuse *= sh; reflectedLight.directSpecular *= sh; }`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        // saturnshine from the planet's side, and light scattered through the ice
        { vec3 np = normalize(mat3(viewMatrix)*(-vWq)); float ps = max(0., dot(normalize(normal), np));
          totalEmissiveRadiance += diffuseColor.rgb*(vec3(.16,.115,.07)*ps + vec3(.020,.024,.032));
          float tr = pow(max(0., dot(-normalize(vViewPosition), normalize(mat3(viewMatrix)*uSun))), 4.);
          totalEmissiveRadiance += diffuseColor.rgb*tr*vec3(.9,.8,.66)*.6; }`);
  };
  // chunks line the arc the camera flies: angle measured from -y towards +x
  // keep a clean corridor round the lens: near misses, never a collision
  const lane = Array.from({ length: 90 }, (_, i) => toLocal(cameraAt(34 + i * 0.05).p));
  const clear = (p, min) => lane.every((q) => q.distanceToSquared(p) > min * min);
  const field = (geo, n, s0, s1, a0, a1, r0, r1, h, pow, berth) => {
    const m = new THREE.InstancedMesh(geo, iceMat, n);
    const aI = new Float32Array(n * 4);
    const o = new THREE.Object3D();
    let k = 0;
    while (k < n) {
      const r = lerp(r0, r1, rand()), a = lerp(a0, a1, rand());
      // follow the ring's own density, so the gaps stay open
      const q = (r - R_IN) / (R_OUT - R_IN);
      const d = tRing.image.data[Math.floor(q * 4095) * 4] / 255;
      if (rand() > 0.12 + d) continue;
      const g = (rand() + rand() + rand() - 1.5) / 1.5;
      o.position.set(Math.sin(a) * r, -Math.cos(a) * r, g * h);
      const sz = lerp(s0, s1, Math.pow(rand(), pow));
      if (!clear(o.position, sz * 2.2 + berth)) continue;
      o.scale.set(sz * rand.range(0.8, 1.25), sz, sz * rand.range(0.7, 1.1));
      o.rotation.set(rand() * 6, rand() * 6, rand() * 6);
      o.updateMatrix();
      m.setMatrixAt(k, o.matrix);
      aI.set([rand.range(-0.7, 0.7), rand(), rand(), Math.pow(rand(), 1.6)], k * 4);
      k++;
    }
    m.geometry.setAttribute('aI', new THREE.InstancedBufferAttribute(aI, 4));
    m.frustumCulled = false;
    m.receiveShadow = false;
    group.add(m);
    ice.push(m);
  };
  const A0 = -0.95, A1 = 0.98;
  field(boulder(1, 2), 620, 0.010, 0.052, A0, A1, 2.75, 4.42, 0.05, 4.2, 0.075);
  field(boulder(2, 1), 3000, 0.005, 0.020, A0, A1, 2.7, 4.42, 0.045, 3, 0.05);
  field(boulder(3, 0), 9000, 0.0026, 0.0095, A0, A1, 2.65, 4.42, 0.04, 2.2, 0.06);
  field(new THREE.OctahedronGeometry(1, 0), 26000, 0.0012, 0.0044, A0, A1, 2.6, 4.42, 0.03, 1.8, 0.05);

  /* ---- moons ---- */
  const moons = [];
  const moon = (rad, orbit, phase, speed, z, colA, colB, crater, seed) => {
    const g = new THREE.SphereGeometry(rad, 72, 48);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
    mat.onBeforeCompile = (s) => {
      s.uniforms.uNoise = U.uNoise;
      s.uniforms.cA = { value: new THREE.Color(...colA) };
      s.uniforms.cB = { value: new THREE.Color(...colB) };
      s.uniforms.uK = { value: new THREE.Vector3(1 / rad, crater, seed) };
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vOp;').replace('#include <project_vertex>', '#include <project_vertex>\nvOp = position;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vOp; uniform vec3 cA, cB, uK; ${NOISE_TEX}
          float tri(vec3 p, float f){ vec3 w = pow(abs(p), vec3(4.)); w /= w.x+w.y+w.z; p = p*f + uK.z; return nfbm(p.yz)*w.x + nfbm(p.zx)*w.y + nfbm(p.xy)*w.z; }
          float pits(vec2 p){ float h = 0.; for (int i=0;i<5;i++){ vec2 c = floor(p), f = fract(p)-.5; vec4 r = texture2D(uNoise, (c+.5)/37.+float(i)*.21);
            float d = length(f - (r.xy-.5)*.8), R = .06+.30*r.w*r.w; float on = step(.42, fract(r.w*7.7+r.g*3.1));
            h += on*R*((smoothstep(R*.5,R,d)-1.)*1.5 + .55*exp(-pow((d-R)/(R*.16),2.)))*(1.6/pow(1.75,float(i))); p = mat2(.8,.6,-.6,.8)*p*1.83+3.1; } return h; }
          float relief(vec3 p){ vec3 w = pow(abs(p), vec3(5.)); w /= w.x+w.y+w.z; vec3 q = p*2.6+uK.z; return uK.y*(pits(q.yz)*w.x+pits(q.zx)*w.y+pits(q.xy)*w.z)*.11 + ((tri(p,.9)-.5)*.10 + (tri(p,4.)-.5)*.022)*uK.y; }`)
        .replace('#include <map_fragment>', `vec3 mp = normalize(vOp); float mt = tri(mp, .42);
          diffuseColor.rgb = mix(cA, cB, smoothstep(.36,.64,mt))*(.82+.36*tri(mp,1.7));`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          { vec3 sx = dFdx(mp), sy = dFdy(mp); float h0 = relief(mp), hx = relief(mp+sx)-h0, hy = relief(mp+sy)-h0;
            vec3 px = dFdx(-vViewPosition)*uK.x, py = dFdy(-vViewPosition)*uK.x;
            vec3 r1 = cross(py, normal), r2 = cross(normal, px); float dt = dot(px, r1);
            normal = normalize(abs(dt)*normal - sign(dt)*(hx*r1+hy*r2)); }`)
        .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse *= .05; reflectedLight.indirectSpecular *= 0.; reflectedLight.directSpecular *= .3;');
    };
    mat.customProgramCacheKey = () => 'moon';
    const m = new THREE.Mesh(g, mat);
    group.add(m);
    moons.push({ m, orbit, phase, speed, z });
  };
  // radius, orbit, phase at t=32 (from +x), angular speed, height above the rings, colours, cratering, seed
  moon(0.62, 9.3, -2.28, 0.012, 0.35, [0.72, 0.7, 0.67], [0.46, 0.44, 0.42], 1.0, 0.13); // close pass, frosty and cratered
  moon(0.42, 13.5, 2.1, 0.010, 1.9, [0.82, 0.52, 0.2], [0.66, 0.38, 0.14], 0.08, 0.77); // hazy orange
  moon(0.15, 6.3, 0.35, 0.03, 0.18, [0.92, 0.94, 0.97], [0.74, 0.8, 0.88], 0.5, 0.41); // bright ice
  moon(0.1, 5.5, 2.6, 0.045, -0.12, [0.66, 0.64, 0.6], [0.5, 0.48, 0.46], 1.0, 0.29);
  moon(0.22, 16.5, 1.15, 0.008, -1.4, [0.6, 0.55, 0.48], [0.3, 0.27, 0.25], 1.0, 0.61);
  moon(0.07, 5.05, -0.7, 0.05, 0.05, [0.8, 0.78, 0.74], [0.6, 0.58, 0.55], 0.8, 0.91);

  /* ---- the jewel's own ring, engraved gold, for its life on the dial ---- */
  const miniRing = new THREE.Group();
  const band = (r0, r1) => {
    const s = new THREE.Shape().absarc(0, 0, r1, 0, TAU, false);
    s.holes.push(new THREE.Path().absarc(0, 0, r0, 0, TAU, true));
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2, curveSegments: 90 });
    g.translate(0, 0, -0.015);
    const m = new THREE.Mesh(g, M.gold);
    m.castShadow = m.receiveShadow = true;
    miniRing.add(m);
  };
  band(1.26 * RP, 1.52 * RP);
  band(1.58 * RP, 1.93 * RP);
  band(2.0 * RP, 2.14 * RP);
  saturn.add(miniRing);

  /* ---- animation ---- */
  const v = new THREE.Vector3(), vEnd = new THREE.Vector3(), q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion(), qb = new THREE.Quaternion();
  function update(t, camera, watch) {
    const inSpace = t > CUE.tunnelEnd - 3.4 && t < 42.2;
    const jewelTime = t < CUE.handsGone + 0.9 || t >= 42.2;
    saturn.visible = inSpace || jewelTime;
    const wide = t > CUE.tunnelEnd - 3.4 && t < 41.5;
    for (const m of moons) m.m.visible = wide;
    if (wide) {
      const fade = 1 - smooth(39.8, 41.4, t);
      for (const o of moons) {
        const a = o.phase + (t - 32) * o.speed;
        // they swing outwards into the dark as the machine takes over
        const r = o.orbit * (1 + (1 - fade) * 1.4);
        o.m.position.set(Math.cos(a) * r, Math.sin(a) * r, o.z);
        o.m.rotation.set(0.3, 0.2, t * 0.03 + a);
        o.m.scale.setScalar(Math.max(0.0001, fade));
      }
    }
    const iceOn = t > 32.4 && t < 39.6;
    for (const m of ice) {
      m.visible = iceOn;
      m.rotation.z = (t - 35.7) * 0.004;
    }
    if (!saturn.visible) return;

    // k: 0 planet, 1 jewel at the hub of the hands
    const k = inSpace && t < 42.9 ? smoother(CUE.shrink, CUE.shrinkEnd, t) : t >= 42.2 ? smoother(CUE.shrink, CUE.shrinkEnd, t) : 1;
    const small = JEWEL / RP;
    watch.root.updateMatrixWorld();
    watch.hubAnchor.getWorldPosition(vEnd);
    watch.hubAnchor.getWorldQuaternion(q1);
    v.set(0, 0, 0).lerp(vEnd, k);
    saturn.position.copy(v);
    qb.setFromEuler(new THREE.Euler(-1.12, 0.34, 0, 'YXZ'));
    q1.multiply(qb);
    saturn.quaternion.copy(q0.identity()).slerp(q1, smoother(CUE.shrink + 0.2, CUE.shrinkEnd + 0.2, t > 24 ? t : 99));
    let scale = Math.exp(lerp(0, Math.log(small), k));
    if (t < 24) scale *= 1 - smooth(CUE.handsGone - 0.35, CUE.handsGone + 0.45, t);
    saturn.scale.setScalar(Math.max(1e-4, scale));
    if (t < 24) saturn.position.z -= 1.6 * smooth(CUE.handsGone - 0.4, CUE.handsGone + 0.5, t);
    planet.rotation.z = t < 24 ? t * 0.28 : (t - 45) * 0.28;
    S.uJewel.value = t < 24 ? 1 : smooth(CUE.shrink - 0.5, CUE.shrinkEnd - 0.3, t);
    S.uRingShadow.value = t < 24 ? 0 : 1 - smooth(CUE.sweepStart, CUE.sweepEnd, t);
    airU.uFadeA.value = 1 - S.uJewel.value;
    air.visible = S.uJewel.value < 1;
    rings.visible = t > 24 && t < CUE.sweepEnd;
    S.uSweep.value = t > CUE.sweepStart && t < CUE.sweepEnd ? ((t - CUE.sweepStart) / (CUE.sweepEnd - CUE.sweepStart)) * TAU * 1.02 : 0;
    S.uFine.value = smooth(32.5, 34.2, t) * (1 - smooth(37.6, 39.0, t));
    rings.scale.setScalar(1 / scale);
    const mr = t < 24 ? 1 : smoother(CUE.shrink + 0.5, CUE.shrinkEnd + 0.25, t);
    miniRing.visible = mr > 0.001;
    miniRing.scale.setScalar(Math.max(1e-4, mr));
    miniRing.rotation.z = planet.rotation.z * 0.5;
  }
  return { group, update };
}
