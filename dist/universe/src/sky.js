// Everything far away: the smoky studio dark of the watch scenes, the star
// field of the space scenes, and the dust that hangs in the light.
import * as THREE from '../vendor/three.module.min.js';
import { U, NOISE_TEX, NOISE_3D } from './shared.js';
import { rng, TAU } from './util.js';

export function buildSky(renderer) {
  const group = new THREE.Group();

  /* nebula, baked once into a cube map */
  const cube = new THREE.WebGLCubeRenderTarget(1024, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  {
    const m = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthTest: false,
      vertexShader: `varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: /* glsl */ `varying vec3 d; ${NOISE_3D}
      void main(){
        vec3 p = normalize(d);
        vec3 ax = normalize(vec3(.35,.5,.79));
        float lat = dot(p, ax);
        vec3 w = p*2.1 + .55*vec3(fbm(p*2.+3.), fbm(p*2.+17.), fbm(p*2.+31.));
        float band = exp(-pow(lat*3.1 + .5*fbm(p*1.7),2.));
        float dust = smoothstep(.02,.55, ridge(w*1.35+4.)*.8 + fbm(w*3.)*.6 - .18) * exp(-pow(lat*5.5+.35*fbm(p*3.+8.),2.));
        float cl = pow(clamp(.52+fbm(w*1.6),0.,1.),2.2);
        vec3 c = vec3(.0016,.0022,.0048);
        c += band*(vec3(.030,.030,.040)*cl*1.5 + vec3(.040,.026,.016)*pow(cl,2.)*1.6);
        float neb = pow(clamp(fbm(p*1.35+vec3(9.,2.,5.)+.5*fbm(p*3.+2.))*1.9+.30,0.,1.),2.8);
        c += neb*vec3(.008,.024,.060)*1.5*(.5+.8*ridge(p*3.3+1.));
        float neb2 = pow(clamp(fbm(p*1.6+vec3(-4.,7.,1.))*1.8+.18,0.,1.),3.);
        c += neb2*vec3(.060,.022,.026)*1.1*(.45+.9*ridge(p*2.7+7.));
        c *= 1.-.82*dust*band;
        // unresolved star dust
        float g = pow(clamp(gn(p*210.)*.5+.5,0.,1.),9.)*band*.5*(1.-dust*.8);
        c += g*vec3(.9,.92,1.)*.5;
        gl_FragColor = vec4(c,1.);
      }`,
    });
    const s = new THREE.Scene();
    const ball = new THREE.Mesh(new THREE.SphereGeometry(5, 48, 32), m);
    s.add(ball);
    const cam = new THREE.CubeCamera(0.1, 20, cube);
    cam.update(renderer, s);
    m.dispose();
    ball.geometry.dispose();
  }

  const skyU = { uNoise: U.uNoise, uTime: U.uTime, tCube: { value: cube.texture }, uSpace: { value: 0 }, uGlow: { value: 1 }, uGain: { value: 1 } };
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(1, 48, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      uniforms: skyU,
      vertexShader: `varying vec3 d; void main(){ d = position; vec4 p = projectionMatrix*vec4(mat3(viewMatrix)*position,1.); gl_Position = p.xyww; }`,
      fragmentShader: /* glsl */ `varying vec3 d; uniform samplerCube tCube; uniform float uSpace, uGlow, uTime, uGain; ${NOISE_TEX}
      void main(){
        vec3 p = normalize(d);
        vec3 c = vec3(0.);
        if (uSpace < 1.) {
          // smoke, drifting on whole-loop cycles so it closes on itself
          float a = uTime*${(TAU / 45).toFixed(8)};
          vec2 q = p.xy/(abs(p.z)+.55);
          vec2 dr = vec2(cos(a),sin(a))*.045;
          float n = nfbm(q*.42+dr), m = nfbm(q*.9-dr*1.6+n*.35);
          float s = smoothstep(.34,.78,n*.55+m*.5);
          float halo = exp(-dot(q-vec2(.0,.05),q-vec2(.0,.05))*2.1);
          // a shaft from the key window
          vec2 b = q-vec2(-1.3,1.25); float ba = atan(b.y,b.x);
          float shaft = exp(-pow((ba+.86)*3.2,2.))*exp(-length(b)*.55)*(.55+.45*nfbm(vec2(ba*1.4, .3)+dr));
          vec3 k = vec3(.0014,.0024,.0052);
          k += halo*uGlow*(vec3(.030,.018,.008)*(.12+s) + vec3(.001,.006,.018));
          k += s*vec3(.003,.007,.015)*(.25+halo);
          k += shaft*vec3(.060,.046,.032)*(.25+s);
          c += k*(1.-uSpace);
        }
        if (uSpace > 0.) c += textureCube(tCube, p).rgb*uSpace*3.2;
        gl_FragColor = vec4(c*uGain,1.);
      }`,
    }),
  );
  dome.frustumCulled = false;
  dome.renderOrder = -100;
  group.add(dome);

  /* stars */
  const r = rng(99);
  const N = 14000;
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N);
  const ax = new THREE.Vector3(0.35, 0.5, 0.79).normalize();
  const v = new THREE.Vector3();
  for (let i = 0; i < N; i++) {
    do {
      v.set(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1));
    } while (v.lengthSq() > 1 || v.lengthSq() < 0.01 || (v.normalize(), r() > 0.35 + 0.65 * Math.exp(-Math.pow(v.dot(ax) * 3, 2))));
    pos.set([v.x, v.y, v.z], i * 3);
    const mag = Math.pow(r(), 11);
    const k = r();
    const c = k < 0.25 ? [0.65, 0.78, 1] : k < 0.7 ? [0.95, 0.97, 1] : k < 0.9 ? [1, 0.86, 0.66] : [1, 0.65, 0.42];
    const b = 0.16 + 0.5 * Math.pow(r(), 4) + mag * 22;
    col.set([c[0] * b, c[1] * b, c[2] * b], i * 3);
    size[i] = 1.5 + mag * 5;
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  sg.setAttribute('size', new THREE.BufferAttribute(size, 1));
  const starU = { uSpace: skyU.uSpace, uPx: { value: 1 }, uGain: skyU.uGain };
  const stars = new THREE.Points(
    sg,
    new THREE.ShaderMaterial({
      uniforms: starU,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      vertexShader: `attribute vec3 color; attribute float size; varying vec3 c; uniform float uPx, uSpace, uGain;
        void main(){ c = color*uSpace*uGain; vec4 p = projectionMatrix*vec4(mat3(viewMatrix)*position,1.); gl_Position = p.xyww; gl_Position.z = p.w*.999999; gl_PointSize = size*uPx; }`,
      fragmentShader: `varying vec3 c; void main(){ vec2 q = gl_PointCoord*2.-1.; float r = dot(q,q); if (r>1.) discard; gl_FragColor = vec4(c*exp(-r*3.2),1.); }`,
    }),
  );
  stars.frustumCulled = false;
  stars.renderOrder = -90;
  group.add(stars);

  /* dust motes around the watch */
  const DN = 420;
  const dp = new Float32Array(DN * 3), ds = new Float32Array(DN * 4);
  for (let i = 0; i < DN; i++) {
    dp.set([r.range(-15, 15), r.range(-9, 11), r.range(-9, 15)], i * 3);
    ds.set([r(), r(), r.int(4) + 1, r.range(0.4, 1)], i * 4);
  }
  const dg = new THREE.BufferGeometry();
  dg.setAttribute('position', new THREE.BufferAttribute(dp, 3));
  dg.setAttribute('seed', new THREE.BufferAttribute(ds, 4));
  const dustU = { uTime: U.uTime, uAmount: { value: 1 }, uH: { value: 1080 } };
  const dust = new THREE.Points(
    dg,
    new THREE.ShaderMaterial({
      uniforms: dustU,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      vertexShader: /* glsl */ `attribute vec4 seed; uniform float uTime, uH, uAmount; varying float a;
        void main(){ float w = uTime*${(TAU / 45).toFixed(8)}*seed.z; vec3 p = position;
          p += vec3(sin(w+seed.x*6.28)*1.1, sin(w+seed.y*6.28)*.9, cos(w+seed.x*9.)*.8);
          vec4 mv = modelViewMatrix*vec4(p,1.); gl_Position = projectionMatrix*mv;
          float lit = exp(-pow((p.x*.55+p.y*.8-1.)*.16,2.));
          float s = seed.w*.028*uH*projectionMatrix[1][1]*.5/max(.4,-mv.z);
          gl_PointSize = clamp(s, 1.2, 26.); a = uAmount*lit*seed.w*(.55+.45*sin(w*6.+seed.y*40.))*clamp(s/1.2,.15,1.)*smoothstep(.6,2.5,-mv.z)*.55; }`,
      fragmentShader: `varying float a; void main(){ vec2 q = gl_PointCoord*2.-1.; float r = dot(q,q); if(r>1.) discard; gl_FragColor = vec4(vec3(1.,.82,.58)*a*(1.-r)*(1.-r),1.); }`,
    }),
  );
  dust.frustumCulled = false;
  dust.renderOrder = 30;

  return { group, dust, skyU, starU, dustU };
}
