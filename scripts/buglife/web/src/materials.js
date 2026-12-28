// The film's materials, rebuilt for real time. Colours come from the meshes, texture detail is projected
// in world space, and leaves, wings and wax let the sun through.
import * as THREE from 'three';
const T = {};                                             // textures by name
export async function loadTextures(base) {
  const L = new THREE.TextureLoader(), get = (n, srgb, wrap = true) => L.loadAsync(`${base}/${n}.webp`).then(t => { t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.wrapS = t.wrapT = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping; t.anisotropy = 4; T[n] = t; });
  await Promise.all([...['soil', 'crack', 'bark', 'clay', 'wax', 'moss'].flatMap(n => [get(n, true), get(n + '_h', false)]), ...['grass', 'grass_dry', 'leaf_dry', 'leaf_green'].map(n => get(n, true, false)), get('wing', false, false), get('smoke', false, false)]);
  return T;
}
const P = {                                               // [roughness, metalness, options]
  chitin: [.33, 0, { env: 1.15 }], shell: [.30, .5, { irid: 1 }], leaf: [.55, 0, { trans: .32, tcol: [1.7, 1.25, .8] }], wood: [.72, 0, {}], clay: [.9, 0, { detail: .25, ds: 9 }], soft: [.42, 0, { glow: .05 }], gold: [.28, .92, { env: 1.3 }], hair: [.8, 0, { trans: .38 }], fur: [.85, 0, { trans: .38 }], glow: [1, 0, { emit: 1 }], eye: [.16, 0, { eye: 1, env: 1.2 }], wing: [.2, 0, { wing: 1, trans: .5 }],
  ground: [.93, 0, { flat: ['soil', .11, 'crack', .052], bump: .075, detail: .30, ds: 5 }], bark: [.9, 0, { box: ['bark', .085], bump: .28, detail: .22, ds: 2 }], bigbark: [.95, 0, { box: ['bark', .012], bump: 1.5 }], mud: [.93, 0, { box: ['clay', .13], bump: .08, detail: .35, ds: 2.4 }], cave: [.86, 0, { box: ['clay', .17], bump: .081, detail: .35, ds: 4 }], rock: [.78, 0, { detail: .45, ds: 3.2 }],
  grass: [.55, 0, { uv: 'grass', trans: .42, tcol: [1.5, 1.5, .55] }], grassdry: [.65, 0, { uv: 'grass_dry', trans: .38, tcol: [1.45, 1.15, .6] }], leafdry: [.62, 0, { uv: 'leaf_dry', trans: .30, tcol: [1.7, 1.05, .45] }], leafgreen: [.48, 0, { uv: 'leaf_green', trans: .42, tcol: [1.6, 1.7, .5] }],
  wax: [.42, 0, { box: ['wax', .16], bump: .0125, trans: .35, tcol: [1.5, .95, .35], glow: .05 }], honey: [.06, 0, { trans: .55, tcol: [1.9, 1.1, .35], glow: .22, env: 1.4 }], moss: [.9, 0, { box: ['moss', .5], bump: .1 }], petal: [.6, 0, { trans: .45, tcol: [1.3, 1.2, 1] }], cap: [.38, 0, { detail: .25, ds: 1.2 }], plain: [.75, 0, { detail: .22, ds: 5 }], lamp: [.3, 0, { emit: 3.2 }], cloth: [.8, 0, { trans: .35, tcol: [1.4, 1, .9], detail: .2, ds: 7 }],
};
const f = x => Number(x).toFixed(4), v3 = a => `vec3(${a.map(f).join(',')})`;
const cache = {};
export function material(name) {
  if (cache[name]) return cache[name];
  const [rough, metal, o] = P[name] || P.plain, m = new THREE.MeshStandardMaterial({ roughness: rough, metalness: metal, side: THREE.DoubleSide, envMapIntensity: o.env ?? 1 }); m.name = name;
  if (o.wing) { m.transparent = true; m.depthWrite = false; }
  const u = {}; const tex = n => { u['t_' + n] = { value: T[n] }; u['t_' + n + '_h'] = { value: T[n + '_h'] }; };
  if (o.box) tex(o.box[0]); if (o.flat) { tex(o.flat[0]); tex(o.flat[2]); } if (o.uv) u['t_' + o.uv] = { value: T[o.uv] }; if (o.wing) u.t_wing = { value: T.wing };
  const decl = Object.keys(u).filter(k => u[k].value).map(k => `uniform sampler2D ${k};`).join('\n');
  let col = '', hf = '';
  if (o.box) col = `vec3 bw = pow(abs(normalize(vN0)), vec3(5.)); bw /= bw.x+bw.y+bw.z; vec3 bp = vO*${f(o.box[1])}; vec3 tx = texture2D(t_${o.box[0]}, bp.yz).rgb*bw.x+texture2D(t_${o.box[0]}, bp.xz).rgb*bw.y+texture2D(t_${o.box[0]}, bp.xy).rgb*bw.z; cc *= tx;`, hf = `float hgt(vec3 p){ vec3 bw = pow(abs(normalize(vN0)), vec3(5.)); bw /= bw.x+bw.y+bw.z; p *= ${f(o.box[1])}; return texture2D(t_${o.box[0]}_h, p.yz).r*bw.x+texture2D(t_${o.box[0]}_h, p.xz).r*bw.y+texture2D(t_${o.box[0]}_h, p.xy).r*bw.z; }`;
  if (o.flat) col = `vec2 g1 = vO.xy*${f(o.flat[1])}, g2 = vO.xy*${f(o.flat[3])}; float mk = vC.a; cc *= mix(texture2D(t_${o.flat[0]}, g1).rgb, texture2D(t_${o.flat[2]}, g2).rgb, mk);`, hf = `float hgt(vec3 p){ return mix(texture2D(t_${o.flat[0]}_h, p.xy*${f(o.flat[1])}).r, texture2D(t_${o.flat[2]}_h, p.xy*${f(o.flat[3])}).r*1.5, vC.a); }`;
  if (o.uv) col = `cc *= texture2D(t_${o.uv}, vU).rgb;`;
  if (o.detail) col += `cc *= ${f(1 - o.detail)}+${f(2 * o.detail)}*vnoise(vO*${f(o.ds)});`;
  if (o.irid) col += `{ float fz = pow(1.-abs(dot(normalize(vNormal), normalize(vViewPosition))), 1.6); cc = mix(cc, cc*vec3(2.4,1.2,3.2), fz); }`;
  if (o.eye) col = `{ vec3 e = normalize(vO); float an = acos(min(e.x, .9999)); vec3 q = e*13.; float cell = smoothstep(.0,.16,facet(q))*.86+.14; vec3 ti = 2.*vT.rgb; vec3 ir = mix(ti, ti*vec3(.06,.03,.035), smoothstep(.46,1.12,an))*cell; float rg = smoothstep(.30,.42,an)*smoothstep(.80,.44,an); ir = mix(ir, ir*vec3(1.7,1.55,1.3), rg); cc = mix(vec3(.004,.003,.004), ir, smoothstep(.30,.36,an)); em += cc*2.*vT.a*smoothstep(.34,.5,an)*.28; }`;
  if (o.wing) col = `{ float w = smoothstep(.25,.8,texture2D(t_wing, vU).r); cc = mix(cc, cc*vec3(.10,.06,.04), w); diffuseColor.a = mix(.34,1.,w)*min(2.*vT.a,1.); }`;
  if (o.emit) col += `em += cc*${f(o.emit)}${name === 'glow' ? '*2.*vT.a' : ''}; cc *= .0;`;
  if (o.glow) col += `em += cc*${f(o.glow)};`;
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
attribute vec4 aCol; ${o.uv || o.wing ? 'attribute vec2 uv0; varying vec2 vU;' : ''}
#ifdef USE_INSTANCING
attribute vec4 iTint;
#endif
varying vec4 vC, vT; varying vec3 vO, vN0;`).replace('#include <begin_vertex>', `#include <begin_vertex>
vC = aCol; vO = position; vN0 = normal; ${o.uv || o.wing ? 'vU = uv0;' : ''}
#ifdef USE_INSTANCING
vT = iTint;
#else
vT = vec4(.5);
#endif`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
varying vec4 vC, vT; varying vec3 vO, vN0; ${o.uv || o.wing ? 'varying vec2 vU;' : ''}
${decl}
float h3(vec3 p){ p = fract(p*.3183099+.1); p *= 17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float vnoise(vec3 x){ vec3 i = floor(x), g = fract(x); g = g*g*(3.-2.*g); return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),g.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),g.x),g.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),g.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),g.x),g.y),g.z); }
${o.eye ? 'float facet(vec3 p){ vec3 i = floor(p), g = p-i; float a = 9., b = 9.; for(int k = 0; k < 27; k++){ vec3 o = vec3(float(k%3), float((k/3)%3), float(k/9))-1.; vec3 r = i+o; vec3 c = o+.5+.62*(vec3(h3(r), h3(r+31.7), h3(r+77.1))-.5)-g; float d = length(c); if(d < a){ b = a; a = d; } else if(d < b) b = d; } return b-a; }' : ''}
${hf}`)
      .replace('#include <map_fragment>', `vec3 cc = 2.*vC.rgb*vC.rgb*2.*vT.rgb, em = vec3(0.); ${col} diffuseColor.rgb = cc;`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += em;')
      .replace('#include <normal_fragment_maps>', o.bump ? `{ vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx); float dt = dot(sx, r1); float h0 = hgt(vO), hx = hgt(vO+dFdx(vO))-h0, hy = hgt(vO+dFdy(vO))-h0; vec3 gr = sign(dt)*(hx*r1+hy*r2)*${f(o.bump)}; vec3 nb = abs(dt)*normal-gr; float fl = length(nb); normal = fl > 0. ? normalize(mix(normal, nb/fl, .85)) : normal; }` : '')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
${o.trans ? `
#if NUM_DIR_LIGHTS > 0
{ float bk = max(-dot(normal, directionalLights[0].direction), 0.), sh = 1.;
#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
sh = receiveShadow ? getShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize, directionalLightShadows[0].shadowIntensity, directionalLightShadows[0].shadowBias, directionalLightShadows[0].shadowRadius, vDirectionalShadowCoord[0]) : 1.;
#endif
reflectedLight.directDiffuse += ${f(o.trans)}*RECIPROCAL_PI*diffuseColor.rgb*${v3(o.tcol || [1, 1, 1])}*directionalLights[0].color*bk*sh; }
#endif` : ''}`);
  };
  m.customProgramCacheKey = () => 'bl_' + name; return cache[name] = m;
}
