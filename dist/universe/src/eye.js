// A human eye: wet cornea over a refracted iris, veined sclera, lids of skin
// that turn to gold leaf where they meet the machine, and individual lashes.
import * as THREE from '../vendor/three.module.min.js';
import { U, NOISE_TEX, NOISE_3D, bake } from './shared.js';
import { rng, TAU, lerp, clamp, smooth, smoother, pulse, DEG } from './util.js';
import { CUE } from './timeline.js';

// Proportions follow anatomy: 12 mm eyeball radius, 7.8 mm corneal radius.
const RE = 2.6; // eyeball radius
const RL = 1.12; // limbus radius
const RC = 1.55; // corneal radius of curvature
const ZL = Math.sqrt(RE * RE - RL * RL);
const CC = ZL - Math.sqrt(RC * RC - RL * RL); // corneal centre
const ZI = ZL - 0.12; // iris plane
const RI = 1.09; // iris radius

const smax = (a, b, k) => {
  const h = clamp(0.5 + (0.5 * (a - b)) / k);
  return lerp(b, a, h) + k * h * (1 - h);
};

/** Height of the bare eye surface at distance rho from the axis. */
function eyeZ(rho) {
  const s = Math.sqrt(Math.max(0, RE * RE - rho * rho));
  const c = rho < RC ? CC + Math.sqrt(RC * RC - rho * rho) : -9;
  return smax(s, c, 0.05);
}

/* ---- lid opening, shared by the geometry and the shader ---- */
const AX = 2.36; // half width of the opening
const edge = {
  up: (x) => 1.0 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs((x + 0.16 * (1 - (x / AX) ** 2)) / AX), 2.15)), 0.86) + 0.055 * x,
  low: (x) => -0.98 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs((x - 0.18 * (1 - (x / AX) ** 2)) / AX), 2.5)), 0.92) + 0.055 * x,
  shut: (x) => -0.66 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(x / AX), 2.2)), 0.9) + 0.055 * x,
};
const upper = (x, o) => lerp(edge.shut(x), edge.up(x), o);
const lower = (x, o) => lerp(edge.shut(x), edge.low(x), clamp(o * 1.15));
const EDGE_GLSL = /* glsl */ `
const float AX = ${AX};
float eUp(float x){ return pow(max(0.,1.-pow(abs((x+.16*(1.-(x/AX)*(x/AX)))/AX),2.15)),.86)+.055*x; }
float eLow(float x){ return -.98*pow(max(0.,1.-pow(abs((x-.18*(1.-(x/AX)*(x/AX)))/AX),2.5)),.92)+.055*x; }
float eShut(float x){ return -.66*pow(max(0.,1.-pow(abs(x/AX),2.2)),.9)+.055*x; }`;

function irisTexture(renderer) {
  return bake(renderer, 2048, 2048, /* glsl */ `
  varying vec2 vUv; ${NOISE_3D}
  float hash1(float n){ return fract(sin(n)*43758.5453); }
  void main(){
    vec2 p = vUv*2.-1.; float tr = length(p), a = atan(p.y,p.x);
    float r = clamp((tr-.2)/.8, 0., 1.05);           // 0 at the pupil, 1 at the limbus
    vec2 d = p/max(tr,1e-4);
    // fibres: noise stretched along the radius, bent by slow warps
    float wob = .075*gn(vec3(d*2.0, r*1.5)) + .012*gn(vec3(d*7., r*2.4+3.));
    float ca = cos(a+wob), sa = sin(a+wob); vec2 q = vec2(ca,sa);
    float f1 = 1.-abs(gn(vec3(q*11., r*.9)))*2.3;
    float f2 = 1.-abs(gn(vec3(q*27., r*1.4+7.)))*2.2;
    float f3 = 1.-abs(gn(vec3(q*64., r*2.0+13.)))*2.1;
    float f4 = gn(vec3(q*150., r*3.2+21.))*.5+.5;
    float fib = clamp(f1*.34+f2*.34+f3*.24+f4*.16, 0., 1.2);
    fib = pow(max(fib,0.), 2.3);
    // the collarette, a frayed ring a third of the way out
    float cr = .29 + .05*gn(vec3(d*4.5,2.)) + .022*gn(vec3(d*17.,5.));
    float coll = exp(-pow((r-cr)*17.,2.));
    float inner = 1.-smoothstep(cr-.03, cr+.10, r);
    // crypts: dark lozenges between fibres
    float cry = smoothstep(.16,.5, gn(vec3(q*8.5, r*3.3+40.)) + .35*gn(vec3(q*22., r*5.+9.))) * smoothstep(cr-.02,cr+.08,r) * (1.-smoothstep(.62,.86,r));
    // contraction furrows
    float fur = .5+.5*sin(r*52. + 3.*gn(vec3(d*3.,8.))); fur = smoothstep(.62,1.,fur)*smoothstep(.55,.72,r)*(1.-smoothstep(.86,.95,r));
    vec3 deep = vec3(.002,.016,.075), mid = vec3(.014,.120,.360), pale = vec3(.250,.560,.820), amber = vec3(.400,.150,.018);
    vec3 c = mix(deep, mid, smoothstep(.02,.62,fib));
    c = mix(c, pale, smoothstep(.5,1.12,fib)*(.55+.35*smoothstep(.2,.55,r)));
    // sectoral variation
    c *= .84 + .38*smoothstep(-.4,.5,gn(vec3(d*1.8,31.)));
    // golden heterochromia hugging the pupil
    float am = inner*smoothstep(.15,.8,fib+.25)*(.55+.45*gn(vec3(d*5.,17.)));
    c = mix(c, amber*(.18+fib*1.15), clamp(am*1.25,0.,.96));
    c += coll*vec3(.17,.105,.030)*(.1+fib*1.1);
    float fleck = smoothstep(.52,.62, gn(vec3(d*7.5, r*7.+55.))) * smoothstep(.1,.3,r)*(1.-smoothstep(.7,.9,r));
    c = mix(c, vec3(.30,.15,.035), fleck*.55);
    c *= 1.-.72*cry;
    c *= 1.-.34*fur;
    c *= mix(1., .035, smoothstep(.72,1.0,r));                       // limbal ring
    c *= mix(.28, 1., smoothstep(.0,.075,r));                         // shaded lip of the pupil
    float ruff = (1.-smoothstep(.012,.045,r+.018*sin(a*74.+5.*gn(vec3(d*9.,1.)))));
    c = mix(c, vec3(.030,.014,.006), ruff);
    float h = clamp(.32 + fib*.38 + coll*.26 - cry*.4 - fur*.14, 0., 1.);
    gl_FragColor = vec4(pow(clamp(c,0.,1.), vec3(1./2.2)), h);
  }`, {}, { wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, anisotropy: 16 });
}

export function buildEye(renderer) {
  const group = new THREE.Group();
  const ball = new THREE.Group();
  group.add(ball);

  /* ---- eyeball ---- */
  const prof = [];
  for (let i = 0; i <= 150; i++) {
    const rho = 2.52 * Math.pow(i / 150, 0.9);
    prof.push(new THREE.Vector2(rho + 1e-4, eyeZ(rho)));
  }
  const geo = new THREE.LatheGeometry(prof.reverse(), 220);
  geo.rotateX(Math.PI / 2);
  // point the lathe's outside towards +z
  const nrm = geo.attributes.normal;
  let flip = 0;
  for (let i = 0; i < nrm.count; i += 97) flip += nrm.getZ(i);
  if (flip < 0) {
    for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, -nrm.getX(i), -nrm.getY(i), -nrm.getZ(i));
  }
  const E = {
    tIris: { value: irisTexture(renderer) },
    uPupil: { value: 0.32 },
    uPortal: { value: 0 },
    uLid: { value: 0 },
    uGaze: { value: new THREE.Matrix3() },
    uNoise: U.uNoise,
  };
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, roughness: 0.42, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.025, ior: 1.38, transparent: true, side: THREE.DoubleSide,
    envMapIntensity: 0.55,
  });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, E);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vOp; varying vec3 vOn; varying vec3 vOv; uniform mat3 uGaze; varying vec3 vGp;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vOp = position; vOn = normal; vGp = uGaze*position;
        vOv = position - (inverse(modelMatrix)*vec4(cameraPosition,1.)).xyz;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vOp; varying vec3 vOn; varying vec3 vOv; varying vec3 vGp;
        uniform sampler2D tIris; uniform float uPupil, uPortal, uLid;
        ${NOISE_TEX}${EDGE_GLSL}
        float thread(float n, float w){ return 1.-smoothstep(0., w, abs(n-.5)); }
        float gIris, gPupil, gH; vec2 gT;`)
      .replace('#include <map_fragment>', `
        vec3 on = normalize(vOn), ov = normalize(vOv);
        if (dot(on, ov) > 0.) discard;
        float rho = length(vOp.xy);
        // refract through the cornea onto the iris plane
        vec3 rd = refract(ov, on, 1./1.336);
        float tt = (vOp.z - ${ZI.toFixed(4)})/max(-rd.z, .08);
        vec2 q = vOp.xy + rd.xy*tt;
        float ir = length(q)/${RI.toFixed(3)};
        float limb = smoothstep(${(RL + 0.045).toFixed(3)}, ${(RL - 0.075).toFixed(3)}, rho + .02*(nz(vOp.xy*.8)-.5));
        gIris = limb;
        float pr = (ir - uPupil)/(1.-uPupil);
        vec2 tq = q/max(length(q),1e-4)*(.2 + .8*clamp(pr,0.,1.05));
        gT = tq*.5+.5;
        vec4 it = texture2D(tIris, gT, -.6);
        vec3 iris = pow(it.rgb, vec3(2.2));
        gH = it.a;
        float aw = fwidth(ir)*1.2;
        gPupil = 1.-smoothstep(uPupil-aw-.006, uPupil+aw+.004, ir);
        // light entering the cornea gathers on the side away from the lamp
        vec2 ld = normalize(vec2(-.55,.75));
        iris *= .62 + .95*smoothstep(-.9,.95, -dot(q/${RI.toFixed(3)}, ld)) ;
        iris *= 1.7;
        // sclera: warm white, bluish near the limbus, veined to the corners
        float co = smoothstep(1.05, 2.3, abs(vGp.x));
        vec2 vq = vGp.xy*vec2(.085,.21) + .035*vec2(nz(vGp.xy*.5),nz(vGp.yx*.5+.4));
        float v1 = thread(nfbm(vq), .010), v2 = thread(nfbm(vq*1.9+.31), .013), v3 = thread(nfbm(vq*3.7+.77), .020);
        float vein = (v1*.75 + v2*.6 + v3*.4)*(.35+.9*nz(vGp.xy*.23+.6));
        vec3 scl = mix(vec3(.74,.72,.70), vec3(.70,.50,.44), co*.55);
        scl = mix(scl, vec3(.52,.10,.075), clamp(vein*(.10+.62*co)*smoothstep(1.15,1.5,rho),0.,.7));
        scl = mix(scl, vec3(.50,.56,.62), .5*smoothstep(1.42,1.1,rho));
        scl *= .93+.12*nfbm(vOp.xy*.7);
        vec3 base = mix(scl, iris, limb);
        base *= 1.-gPupil*limb;
        // occlusion where the lids rest on the eye
        float up = mix(eShut(vGp.x), eUp(vGp.x), uLid), lo = mix(eShut(vGp.x), eLow(vGp.x), clamp(uLid*1.15,0.,1.));
        float du = up - vGp.y, dl = vGp.y - lo;
        float occ = smoothstep(-.06,.62,du)*.80+.20; occ *= smoothstep(-.05,.26,dl)*.55+.45;
        occ *= .42+.58*smoothstep(2.32,1.5,abs(vGp.x));
        base *= occ;
        diffuseColor.rgb = base;
        diffuseColor.a = 1. - uPortal*gPupil*limb;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(.38, .62, gIris);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { // iris relief replaces the corneal normal for the base layer
          vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
          float hx = texture2D(tIris, gT+dFdx(gT), -.6).a-gH, hy = texture2D(tIris, gT+dFdy(gT), -.6).a-gH;
          vec3 nn = normalize(normalMatrixI(vec3(0.,0.,1.)));
          vec3 r1 = cross(py, nn), r2 = cross(nn, px); float dt = dot(px, r1);
          vec3 g = sign(dt)*(hx*r1 + hy*r2);
          vec3 bn = normalize(abs(dt)*nn - g*.055);
          normal = normalize(mix(normal, bn, gIris)); }`)
      .replace('void main() {', `uniform mat3 uNm; vec3 normalMatrixI(vec3 v){ return uNm*v; }
        void main() {`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        { float w = .35 + .65*occ;
          reflectedLight.indirectSpecular *= mix(w, .12, gIris);
          reflectedLight.directSpecular *= mix(1., .25, gIris);
          clearcoatSpecularIndirect *= 1.9*smoothstep(-.02,.2,min(du,dl))*(.55+.45*occ); }`);
    s.uniforms.uNm = E.uNm;
  };
  E.uNm = { value: new THREE.Matrix3() };
  const eyeball = new THREE.Mesh(geo, mat);
  eyeball.receiveShadow = true;
  eyeball.renderOrder = 10;
  eyeball.onBeforeRender = (r, sc, cam) => {
    E.uNm.value.getNormalMatrix(new THREE.Matrix4().multiplyMatrices(cam.matrixWorldInverse, eyeball.matrixWorld));
  };
  ball.add(eyeball);

  /* ---- lids ---- */
  const NT = 200, NS = 46, RO = 3.95;
  const lidPos = new Float32Array((NT + 1) * (NS + 1) * 3);
  const lidS = new Float32Array((NT + 1) * (NS + 1) * 3);
  const idx = [];
  for (let i = 0; i < NT; i++)
    for (let j = 0; j < NS; j++) {
      const a = i * (NS + 1) + j, b = a + NS + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  const lidGeo = new THREE.BufferGeometry();
  lidGeo.setAttribute('position', new THREE.BufferAttribute(lidPos, 3));
  lidGeo.setAttribute('aS', new THREE.BufferAttribute(lidS, 3));
  lidGeo.setIndex(idx);
  // margin rows: [outward offset, height above the eye]
  const margin = [[0.0, 0.0], [0.004, 0.055], [0.022, 0.092], [0.05, 0.112], [0.085, 0.122]];
  const outerZ = (th) => 0.82 + 0.34 * Math.pow(Math.max(0, Math.sin(th)), 1.5) - 0.05 * Math.cos(th);

  function lidPoint(th, j, o, out) {
    const c = Math.cos(th), s = Math.sin(th);
    const up = s >= 0;
    const x0 = AX * c;
    const y0 = up ? upper(x0, o) : lower(x0, o);
    const ox = RO * c, oy = RO * s;
    let dx = ox - x0, dy = oy - y0;
    const L = Math.hypot(dx, dy) || 1;
    dx /= L;
    dy /= L;
    let d, h;
    if (j < margin.length) [d, h] = margin[j];
    else {
      const k = (j - margin.length + 1) / (NS - margin.length + 1);
      d = margin[4][0] + (L - margin[4][0]) * Math.pow(k, 1.55);
      h = 0.122;
    }
    const x = x0 + dx * d, y = y0 + dy * d;
    const rho = Math.hypot(x, y);
    const bare = eyeZ(Math.min(rho, 2.5)) + h - Math.max(0, rho - 2.5) * 1.6;
    // skin drapes over the globe, then runs out to the rim
    let z = smax(lerp(bare, outerZ(th), smooth(2.05, 3.0, rho)), bare, 0.12);
    const mid = Math.max(0, 1 - Math.pow(Math.abs(x0) / (AX * 1.04), 2.4));
    if (up) {
      // tarsal plate, crease and the fold above it
      const cd = lerp(0.95, 0.50, o) + 0.08 * (1 - mid);
      z += mid * (0.045 * Math.exp(-(((d - cd * 0.45) / 0.2) ** 2)) - lerp(0.045, 0.15, o) * Math.exp(-(((d - cd) / 0.065) ** 2)) + lerp(0.05, 0.2, o) * smooth(cd - 0.02, cd + 0.14, d) * (1 - smooth(cd + 0.35, cd + 1.25, d)));
    } else {
      // lower lid roll and the tear trough
      z += mid * (0.05 * Math.exp(-(((d - 0.24) / 0.15) ** 2)) - 0.03 * Math.exp(-(((d - 0.60) / 0.16) ** 2)) + 0.03 * Math.exp(-(((d - 1.05) / 0.3) ** 2)));
    }
    z += 0.16 * smooth(RO - 0.42, RO, rho) ** 2;
    return out.set(x, y, z);
  }

  const lidNormalFix = () => {
    lidGeo.computeVertexNormals();
    const n = lidGeo.attributes.normal;
    for (let j = 0; j <= NS; j++) {
      const a = j, b = NT * (NS + 1) + j;
      const x = n.getX(a) + n.getX(b), y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b), l = Math.hypot(x, y, z) || 1;
      n.setXYZ(a, x / l, y / l, z / l);
      n.setXYZ(b, x / l, y / l, z / l);
    }
    n.needsUpdate = true;
  };

  const skin = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0, clearcoat: 0.0, side: THREE.DoubleSide, sheen: 0.35, sheenRoughness: 0.5, sheenColor: new THREE.Color(0.9, 0.45, 0.3) });
  skin.onBeforeCompile = (s) => {
    s.uniforms.uNoise = U.uNoise;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aS; varying vec3 vS; varying vec3 vOp;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvS = aS; vOp = position;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vS; varying vec3 vOp; ${NOISE_TEX} float gLeaf, gWet, gPore;
        const mat2 TW = mat2(.8,.6,-.6,.8);
        float pores(vec2 s){ vec2 c = s*vec2(1.6,3.4);
          return texture2D(uNoise, TW*c*1.7).b*.6 + texture2D(uNoise, c*4.3+.4).b*.4 + texture2D(uNoise, TW*s*9.).g*.35; }
        float relief(vec2 s){
          return (1.-pores(s))*.011*(1.-gWet)*(1.-gLeaf*.45) + gLeaf*(.014 + .02*nfbm(s*1.3) + .006*nfbm(s*5.)); }`)
      .replace('#include <map_fragment>', /* glsl */ `
        float rh = length(vOp.xy);
        float mot = nfbm(vS.xy*.42), fine = nfbm(vS.xy*2.1+.3);
        vec3 sk = mix(vec3(.50,.245,.155), vec3(.62,.36,.25), mot);
        sk = mix(sk, vec3(.42,.135,.095), .55*exp(-vS.z*3.2));                     // blood near the lashes
        sk = mix(sk, vec3(.33,.16,.13), .35*exp(-pow((vS.z-.55)/.22,2.)));          // shadowed crease
        sk = mix(sk, vec3(.36,.19,.20), .25*smoothstep(1.2,2.4,-vOp.x));            // cool inner corner
        sk *= .9+.2*fine;
        gWet = 1.-smoothstep(.0,.055,vS.z);
        sk = mix(sk, vec3(.60,.22,.185), gWet*.85);
        // pores and the diamond creases of thin skin
        gPore = pores(vS.xy);
        // gold leaf creeping in from the rim, in torn flakes and hairline veins
        float torn = nfbm(vS.xy*.31+.2)*1.15 + texture2D(uNoise, TW*vS.xy*.8).b*.3 + nfbm(vS.xy*2.7)*.16;
        float front = smoothstep(2.35, 3.45, rh);
        gLeaf = smoothstep(.0,.03, front*1.7 - torn);
        float vn = abs(nfbm(vS.xy*.16+.12)-.5);
        float vein = (1.-smoothstep(.004,.009,vn))*smoothstep(1.75,2.4,rh)*smoothstep(.15,.4,vS.z);
        gLeaf = max(gLeaf, vein);
        diffuseColor.rgb = mix(sk*.92, vec3(1.,.66,.27), gLeaf);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(mix(.46+.16*gPore*.6, .12, gWet), .24+.25*fine*mot, gLeaf);`)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = gLeaf;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { vec2 sx = dFdx(vS.xy), sy = dFdy(vS.xy);
          float h0 = relief(vS.xy), hx = relief(vS.xy+sx)-h0, hy = relief(vS.xy+sy)-h0;
          vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
          vec3 r1 = cross(py, normal), r2 = cross(normal, px); float dt = dot(px, r1);
          vec3 g = sign(dt)*(hx*r1 + hy*r2);
          normal = normalize(abs(dt)*normal - g); }`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        // light bleeding through thin skin
        totalEmissiveRadiance += (1.-gLeaf)*vec3(.050,.012,.007)*(.5+.5*exp(-vS.z*2.));`);
  };
  const lids = new THREE.Mesh(lidGeo, skin);
  lids.castShadow = lids.receiveShadow = true;
  lids.frustumCulled = false;
  group.add(lids);

  // the pink corner
  const car = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 24),
    new THREE.MeshPhysicalMaterial({ color: new THREE.Color(0.52, 0.17, 0.14), roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 0.6 }),
  );
  car.scale.set(0.27, 0.12, 0.2);
  car.position.set(-1.98, -0.12, eyeZ(1.98) - 0.13);
  car.receiveShadow = true;
  group.add(car);

  /* ---- lashes ---- */
  const lashGeo = (() => {
    const n = 9, k = 5, p = [], ix = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n, a = u * 1.28;
      const z = Math.sin(a) / 1.28, y = (1 - Math.cos(a)) / 1.28;
      const w = 0.0165 * Math.pow(1 - u, 0.7) + 0.0008;
      for (let j = 0; j < k; j++) {
        const b = (j / k) * TAU;
        p.push(Math.cos(b) * w, y + Math.sin(b) * w * Math.cos(a), z - Math.sin(b) * w * Math.sin(a));
        if (i < n) {
          const q = i * k + j, q2 = i * k + ((j + 1) % k);
          ix.push(q, q2, q + k, q2, q2 + k, q + k);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setIndex(ix);
    g.computeVertexNormals();
    return g;
  })();
  const rand = rng(404);
  const lash = [];
  const addLash = (up, n, rows) => {
    for (let i = 0; i < n; i++) {
      const u = (i + rand.range(-0.35, 0.35)) / (n - 1);
      const x = lerp(-0.86, 0.985, clamp(u)); // none in the inner corner
      const cluster = Math.sin(i * 2.1) * 0.09;
      const mid = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(x - 0.18) / 1.05, 2.2)), 0.6);
      lash.push({
        up, x: clamp(x, -0.99, 0.99), row: rand.int(rows),
        // longest just outside the middle, with new short hairs in between
        len: (up ? 0.40 + 0.36 * mid + 0.12 * x : 0.2 + 0.15 * mid) * (rand() < 0.16 ? rand.range(0.45, 0.7) : rand.range(0.82, 1.16)),
        yaw: x * (up ? 0.95 : 0.8) + cluster * 1.3 + rand.range(-0.17, 0.17),
        pitch: rand.range(-0.22, 0.16), thick: up ? rand.range(0.7, 1.15) : rand.range(0.5, 0.8),
      });
    }
  };
  addLash(true, 112, 3);
  addLash(false, 62, 2);
  const lashes = new THREE.InstancedMesh(lashGeo, new THREE.MeshStandardMaterial({ color: new THREE.Color(0.016, 0.011, 0.009), roughness: 0.42, metalness: 0 }), lash.length);
  lashes.frustumCulled = false;
  lashes.castShadow = true;
  lashes.receiveShadow = true;
  group.add(lashes);

  const P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), M4 = new THREE.Matrix4(), EU = new THREE.Euler();
  let last = -1;
  function shapeLids(o) {
    if (Math.abs(o - last) < 1e-5) return;
    last = o;
    for (let i = 0; i <= NT; i++) {
      const th = (i / NT) * TAU;
      for (let j = 0; j <= NS; j++) {
        lidPoint(th, j, o, P);
        const k = (i * (NS + 1) + j) * 3;
        lidPos[k] = P.x;
        lidPos[k + 1] = P.y;
        lidPos[k + 2] = P.z;
        // skin coordinates travel with the skin: laid out as if the eye were open
        const c = Math.cos(th), s = Math.sin(th);
        const jj = j / NS;
        const ey = s >= 0 ? edge.up(AX * c) : edge.low(AX * c);
        lidS[k] = lerp(AX * c, RO * c, Math.pow(jj, 1.5));
        lidS[k + 1] = lerp(ey, RO * s, Math.pow(jj, 1.5));
        lidS[k + 2] = j < margin.length ? margin[j][0] : margin[4][0] + Math.pow((j - margin.length + 1) / (NS - margin.length + 1), 1.55) * 2.6;
      }
    }
    lidGeo.attributes.position.needsUpdate = true;
    lidGeo.attributes.aS.needsUpdate = true;
    lidNormalFix();
    lash.forEach((l, i) => {
      const x = l.x * AX, y = l.up ? upper(x, o) : lower(x, o);
      const off = 0.03 + l.row * 0.018;
      const yy = y + (l.up ? off : -off);
      const rho = Math.hypot(x, yy);
      const z = eyeZ(Math.min(rho, 2.42)) + 0.1;
      P.set(x, yy, z);
      const sgn = l.up ? 1 : -1;
      // lashes ride the curve of the lid and drop as it closes
      const drop = l.up ? lerp(0.95, -0.02, o) : 0.12;
      EU.set(sgn * (drop - 0.12 + l.pitch), l.yaw, -sgn * l.yaw * 0.55, 'ZYX');
      Q.setFromEuler(EU);
      S.set(l.thick, sgn * l.len, l.len);
      lashes.setMatrixAt(i, M4.compose(P, Q, S));
    });
    lashes.instanceMatrix.needsUpdate = true;
  }

  /* ---- performance ---- */
  const m3 = new THREE.Matrix4();
  function update(t) {
    group.visible = t > CUE.eyeRise - 0.1 && t < CUE.cross + 0.25;
    if (!group.visible) return;
    const rise = smoother(CUE.eyeRise, CUE.eyeRise + 2.1, t);
    group.position.z = lerp(-9, -1.2, rise);
    group.scale.setScalar(lerp(0.4, 1.28, rise));
    // waking: a flutter, then fully open; one blink before the plunge
    const open = smoother(CUE.lidsOpen, CUE.lidsOpen + CUE.lidsOpenDur, t);
    const flutter = 0.22 * pulse(CUE.lidsOpen - 0.42, CUE.lidsOpen - 0.3, CUE.lidsOpen - 0.25, CUE.lidsOpen - 0.06, t);
    const blink = pulse(CUE.blink, CUE.blink + 0.11, CUE.blink + 0.15, CUE.blink + 0.42, t);
    const wide = 0.05 * smooth(16, 17.6, t);
    const o = clamp(Math.max(open, flutter) * (1 - blink) + wide * open, 0, 1.06);
    shapeLids(o);
    E.uLid.value = o;
    // gaze: finds its bearings, then locks on to the lens
    const step = (a, d = 0.07) => smooth(a, a + d, t);
    let gx = 0.24 - 0.44 * step(12.45) + 0.30 * step(13.05) - 0.10 * step(13.55);
    let gy = -0.10 + 0.20 * step(12.45) - 0.05 * step(13.05) - 0.05 * step(13.55);
    const jit = 0.006 * (1 - smooth(16, 17, t));
    gx += jit * Math.sign(Math.sin(t * 9.1)) * smooth(0.2, 0.6, Math.abs(Math.sin(t * 9.1)));
    gy += jit * Math.sin(t * 5.3);
    const lock = 1 - smooth(15.4, 16.6, t);
    ball.rotation.set(-gy * lock, gx * lock, 0, 'YXZ');
    ball.updateMatrix();
    E.uGaze.value.setFromMatrix4(m3.makeRotationFromEuler(ball.rotation));
    // pupil: tightens as light arrives, then opens wide to let us in
    const react = 0.46 - 0.19 * smooth(CUE.lidsOpen + 0.25, CUE.lidsOpen + 1.5, t);
    const hippus = 0.012 * Math.sin(t * 2.4) + 0.008 * Math.sin(t * 3.9 + 1);
    E.uPupil.value = lerp(react + hippus, 0.64, smoother(15.6, 17.9, t));
    E.uPortal.value = smooth(CUE.portal - 0.35, CUE.portal + 0.6, t);
  }

  return { group, update, uniforms: E };
}
