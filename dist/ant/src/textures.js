// textures.js: six tiling macro materials, painted once by shaders at load time.
// map = sqrt(albedo) + height, nrm = normal xy, roughness, cavity
import * as THREE from 'three';

const LIB = `
uvec3 pcg(uvec3 v){ v = v*1664525u + 1013904223u; v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y; v ^= v >> 16u; v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y; return v; }
vec3 H(ivec2 c, ivec2 P, int s){ c = ((c % P) + P) % P; return vec3(pcg(uvec3(uvec2(c), uint(s))))/4294967295.0; }
float vn(vec2 uv, ivec2 P, int s){ vec2 p = uv*vec2(P), f = fract(p); ivec2 i = ivec2(floor(p)); f = f*f*f*(f*(f*6.0 - 15.0) + 10.0); return mix(mix(H(i, P, s).x, H(i + ivec2(1, 0), P, s).x, f.x), mix(H(i + ivec2(0, 1), P, s).x, H(i + ivec2(1, 1), P, s).x, f.x), f.y); }
float fbm(vec2 uv, ivec2 P, int s){ float a = 0.5, r = 0.0; for(int i=0;i<4;i++){ r += a*vn(uv, P, s + i); P *= 2; a *= 0.5; } return r/0.9375; }
// nearest and second nearest point, cell id, vector to the centre
vec4 wor(vec2 uv, ivec2 P, int s, out vec2 to){ vec2 p = uv*vec2(P), f = fract(p); ivec2 i = ivec2(floor(p)); float a = 9.0, b = 9.0, id = 0.0, id2 = 0.0; for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ ivec2 o = ivec2(x, y); vec3 h = H(i + o, P, s); vec2 r = vec2(o) + 0.12 + 0.76*h.xy - f; float d = dot(r, r); if(d < a){ b = a; a = d; id = h.z; id2 = h.x; to = r; } else if(d < b) b = d; } return vec4(sqrt(a), sqrt(b), id, id2); }
float thread(vec2 uv, int n, float w, int s){ float m = 0.0; for(int k=0;k<n;k++){ vec3 h = H(ivec2(k, 7), ivec2(64), s), g = H(ivec2(k, 9), ivec2(64), s); vec2 q = g.x > 0.5 ? uv : uv.yx; float y = h.x + 0.07*h.y*sin(6.2832*(q.x*floor(1.0 + 2.9*h.z) + g.y)) + 0.02*sin(6.2832*(q.x*5.0 + g.z)), d = abs(fract(q.y - y + 0.5) - 0.5); m = max(m, 1.0 - smoothstep(w*0.5, w, d)); } return m; }
#define sat(x) clamp(x, 0.0, 1.0)
`;
const SPEC = {
  // crumbly earth: clods in three sizes, quartz, humus, fungal threads
  soil: { size: 2048, mm: 34, bump: 1.9, glsl: `vec2 t; vec2 u = uv + 0.010*vec2(vn(uv, ivec2(23), 1) - 0.5, vn(uv, ivec2(23), 2) - 0.5) + 0.0035*vec2(vn(uv, ivec2(90), 3) - 0.5, vn(uv, ivec2(90), 4) - 0.5); float f = fbm(uv, ivec2(5), 11), g = fbm(uv, ivec2(60), 15);
    vec4 a = wor(u, ivec2(14), 21, t), b = wor(u, ivec2(37), 22, t), c = wor(u, ivec2(96), 23, t); float A = sat(1.0 - a.x*a.x*1.5)*step(0.42, a.z)*(0.5 + 0.5*a.w), B = sat(1.0 - b.x*b.x*1.7)*(0.25 + 0.75*b.z), C = sat(1.0 - c.x*c.x*1.8)*(0.3 + 0.7*c.z);
    h = 0.16*f + 0.42*A + 0.30*B*(1.0 - 0.35*A) + 0.15*C + 0.07*g; vec3 lo = vec3(0.046, 0.027, 0.016), hi = vec3(0.185, 0.112, 0.064); float tone = sat(0.10 + 0.30*f + 0.34*mix(b.z, a.z, step(0.05, A)) + 0.22*c.z + 0.18*g); al = mix(lo, hi, tone*tone*1.25); al = mix(al, vec3(0.20, 0.098, 0.040), 0.4*smoothstep(0.62, 0.8, fbm(uv, ivec2(9), 31))); ro = 0.92 - 0.12*c.w;
    al *= 0.45 + 0.75*sat(h*1.7); float hum = smoothstep(0.90, 0.93, c.w)*step(c.x, 0.5); al = mix(al, vec3(0.013, 0.009, 0.006), hum); ro = mix(ro, 0.55, hum);
    vec4 q = wor(u, ivec2(72), 41, t); float Q = step(0.93, q.z)*smoothstep(0.38, 0.31, q.x + 0.08*abs(t.x)); vec3 qc = q.w > 0.6 ? vec3(0.52, 0.47, 0.39) : q.w > 0.3 ? vec3(0.40, 0.25, 0.115) : vec3(0.27, 0.235, 0.195); al = mix(al, qc*(0.75 + 0.5*g), Q); h = mix(h, max(h, 0.5) + 0.17 - 0.45*q.x*q.x + 0.10*dot(t, vec2(q.w - 0.5, 0.4)), Q); ro = mix(ro, 0.24 + 0.2*g, Q);
    float th = thread(uv, 7, 0.0011, 51)*smoothstep(0.35, 0.5, fbm(uv, ivec2(7), 61)); al = mix(al, vec3(0.50, 0.42, 0.31), th*0.85); h += 0.10*th;` },
  // dry sand and dust
  grit: { size: 1024, mm: 22, bump: 0.85, glsl: `vec2 t, t2; vec2 u = uv + 0.006*vec2(vn(uv, ivec2(31), 1) - 0.5, vn(uv, ivec2(31), 2) - 0.5); float f = fbm(uv, ivec2(4), 3), g = fbm(uv, ivec2(70), 5); vec4 a = wor(u, ivec2(34), 7, t), b = wor(u, ivec2(82), 8, t2); float A = sat(1.0 - a.x*a.x*1.9)*step(0.35, a.z), B = sat(1.0 - b.x*b.x*1.8); bool big = A*(0.7 + 0.5*a.w) > B*0.45; float id = big ? a.w : b.z; h = big ? 0.32 + 0.55*A*(0.6 + 0.4*a.z) + 0.12*dot(t, vec2(a.z - 0.5, a.w - 0.5)) : 0.12 + 0.34*B*(0.4 + 0.6*b.w); h += 0.05*g;
    vec3 c = id > 0.86 ? vec3(0.60, 0.55, 0.47) : id > 0.62 ? vec3(0.40, 0.285, 0.165) : id > 0.45 ? vec3(0.30, 0.165, 0.085) : id > 0.12 ? vec3(0.27, 0.215, 0.15) : vec3(0.055, 0.045, 0.036); al = c*(0.62 + 0.6*g)*(0.45 + 0.65*sat(h*1.5)); ro = 0.42 + 0.4*fract(id*7.0); float d = smoothstep(0.45, 0.75, f)*smoothstep(0.75, 0.25, h); al = mix(al, vec3(0.135, 0.095, 0.060), d*0.8); ro = mix(ro, 0.95, d); float th = thread(uv, 4, 0.0014, 21); al = mix(al, vec3(0.36, 0.29, 0.19), th*0.8); h += 0.12*th;` },
  bark: { size: 1024, mm: 26, bump: 1.5, glsl: `vec2 u = uv + vec2(0.03*(fbm(uv, ivec2(6), 1) - 0.5), 0.0); float a = abs(vn(u, ivec2(11, 2), 2)*2.0 - 1.0), b = abs(vn(u, ivec2(27, 5), 3)*2.0 - 1.0), c = fbm(uv, ivec2(60, 24), 4), f = fbm(uv, ivec2(4), 6); float fis = 1.0 - smoothstep(0.0, 0.22, a), fi2 = 1.0 - smoothstep(0.0, 0.20, b); h = 0.72 - 0.55*fis - 0.22*fi2 + 0.20*(c - 0.5) + 0.12*f; al = mix(vec3(0.045, 0.030, 0.020), vec3(0.235, 0.170, 0.110), sat(h*1.1))*(0.7 + 0.6*c); ro = 0.88;
    vec2 t; vec4 w = wor(uv + 0.02*c, ivec2(17), 9, t); float l = step(0.72, w.z)*smoothstep(0.46, 0.30, w.x + 0.25*(c - 0.5))*smoothstep(0.4, 0.55, f); al = mix(al, vec3(0.30, 0.355, 0.235)*(0.7 + 0.6*c), l); h += 0.12*l;` },
  chitin: { size: 1024, mm: 1.6, bump: 0.55, glsl: `vec2 t; vec4 w = wor(uv + 0.004*vec2(vn(uv, ivec2(20), 1), vn(uv, ivec2(20), 2)), ivec2(34, 19), 3, t); float e = smoothstep(0.02, 0.20, w.y - w.x), g = fbm(uv, ivec2(40), 4), f = fbm(uv, ivec2(3), 5); h = 0.42 + 0.20*e*(1.0 - 0.6*w.x) + 0.10*(g - 0.5) + 0.05*w.z; al = vec3(0.70 + 0.16*w.z + 0.14*e + 0.22*(f - 0.5)); ro = 0.30 + 0.24*g + 0.14*(1.0 - e); vec4 p = wor(uv, ivec2(13), 8, t); float pit = step(0.55, p.z)*smoothstep(0.17, 0.09, p.x); h -= 0.30*pit; al *= 1.0 - 0.45*pit; float s = thread(uv, 6, 0.0016, 31); h -= 0.07*s; ro += 0.12*s;` },
  // bread: thin shiny walls around bubbles inside bubbles
  crumb: { size: 1024, mm: 24, bump: 1.7, glsl: `vec2 t; vec2 u = uv + 0.016*vec2(vn(uv, ivec2(13), 1) - 0.5, vn(uv, ivec2(13), 2) - 0.5); float g = fbm(uv, ivec2(80), 5), f = fbm(uv, ivec2(5), 6), d = 0.0; vec4 a = wor(u, ivec2(8), 3, t), b = wor(u, ivec2(19), 4, t), c = wor(u, ivec2(47), 5, t); float ra = 0.30 + 0.30*a.z, rb = 0.28 + 0.26*b.z, rc = 0.25 + 0.25*c.z; d = max(d, step(0.25, a.w)*sqrt(sat(1.0 - a.x*a.x/(ra*ra)))); d = max(d, 0.62*step(0.2, b.w)*sqrt(sat(1.0 - b.x*b.x/(rb*rb)))); d = max(d, 0.30*sqrt(sat(1.0 - c.x*c.x/(rc*rc)))); h = 0.90 - 0.78*d + 0.09*(g - 0.5); al = mix(vec3(0.86, 0.735, 0.525), vec3(0.62, 0.435, 0.235), sat(d*0.95))*(0.86 + 0.22*g + 0.10*f); ro = mix(0.48, 0.68, d) + 0.2*(g - 0.5);` },
  // dead leaf: vein net, blotches
  leaf: { size: 1024, mm: 40, bump: 0.8, glsl: `vec2 t; vec2 u = uv + 0.010*vec2(vn(uv, ivec2(17), 1) - 0.5, vn(uv, ivec2(17), 2) - 0.5); vec4 a = wor(u, ivec2(7), 3, t), b = wor(u, ivec2(21), 4, t), c = wor(u, ivec2(62), 5, t); float va = 1.0 - smoothstep(0.02, 0.07, a.y - a.x), vb = 1.0 - smoothstep(0.03, 0.12, b.y - b.x), vc = 1.0 - smoothstep(0.04, 0.22, c.y - c.x), v = max(va, max(vb*0.7, vc*0.38)), f = fbm(uv, ivec2(4), 6), g = fbm(uv, ivec2(50), 7); h = 0.36 + 0.26*v + 0.12*c.z*(1.0 - v) + 0.14*f + 0.06*g; al = mix(vec3(0.165, 0.075, 0.028), vec3(0.40, 0.205, 0.070), sat(f*1.5 - 0.3))*(0.72 + 0.5*g); al = mix(al, vec3(0.40, 0.25, 0.11), max(va, vb*0.45)*0.28); ro = 0.62 + 0.2*g; float d = smoothstep(0.60, 0.70, fbm(uv, ivec2(6), 8) + 0.12*(g - 0.5)); al = mix(al, vec3(0.050, 0.030, 0.017), d*0.85); h -= 0.08*d; ro = mix(ro, 0.9, d);` },
};

export function bakeTextures(renderer) {
  const T = {}, cam = new THREE.Camera(), geo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)), scene = new THREE.Scene(), quad = new THREE.Mesh(geo); quad.frustumCulled = false; scene.add(quad);
  const V = 'out vec2 uv0; void main(){ uv0 = position.xy*0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }', body = (g, tail) => `precision highp float; precision highp int; in vec2 uv0; out vec4 o; uniform sampler2D tH; uniform float uSize, uBump;\n${LIB}\nvoid paint(vec2 uv, out vec3 al, out float h, out float ro){ ${g} }\nvoid main(){ vec3 al; float h, ro; paint(uv0, al, h, ro); ${tail} }`;
  const old = renderer.getRenderTarget();
  for (const [name, s] of Object.entries(SPEC)) {
    const rt = (type, mip) => new THREE.WebGLRenderTarget(s.size, s.size, { type, depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: mip, minFilter: mip ? THREE.LinearMipmapLinearFilter : THREE.NearestFilter, magFilter: mip ? THREE.LinearFilter : THREE.NearestFilter, anisotropy: 2 }), raw = rt(THREE.HalfFloatType, false), map = rt(THREE.UnsignedByteType, true), nrm = rt(THREE.UnsignedByteType, true);
    const run = (tail, target) => { const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: V, fragmentShader: body(s.glsl, tail), uniforms: { tH: { value: raw.texture }, uSize: { value: s.size }, uBump: { value: s.bump * s.size / 1024 * 5.5 } }, depthTest: false, depthWrite: false }); if (target === raw) m.uniforms.tH.value = null; quad.material = m; renderer.setRenderTarget(target); renderer.render(scene, cam); m.dispose(); };
    run('o = vec4(al, h);', raw); run('o = vec4(sqrt(clamp(al, 0.0, 1.0)), sat(h));', map);
    run('float e = 1.0/uSize; vec4 n = vec4(texture(tH, uv0 + vec2(e, 0.0)).a, texture(tH, uv0 - vec2(e, 0.0)).a, texture(tH, uv0 + vec2(0.0, e)).a, texture(tH, uv0 - vec2(0.0, e)).a); float w = 0.0; for(int i=0;i<12;i++){ float a = float(i)*2.4, r = (2.0 + 1.6*float(i))*uSize/1024.0*e; w += max(texture(tH, uv0 + vec2(cos(a), sin(a))*r).a - h, 0.0); } vec2 d = vec2(n.y - n.x, n.w - n.z)*uBump; d /= sqrt(1.0 + dot(d, d)); o = vec4(d*0.5 + 0.5, clamp(ro, 0.04, 1.0), exp(-w/12.0*6.5));', nrm); raw.dispose(); T[name] = { map: map.texture, nrm: nrm.texture, mm: s.mm };
  }
  renderer.setRenderTarget(old); return T;
}

// ------------------------------------------------------------------ triplanar (contract signature)
export const TRIPLANAR_GLSL = `
// texture from the one or two directions that matter: 2 or 4 fetches
void triplanar(sampler2D map, sampler2D nrm, vec3 p, vec3 n, float tileMM, out vec3 albedo, out float h, out vec3 wn, out float rough, out float cav){
  vec3 w = pow(abs(n), vec3(5.0)); float lo = min(w.x, min(w.y, w.z)); w = max(w - lo - 0.10*(w.x + w.y + w.z), 0.0); w /= max(w.x + w.y + w.z, 1e-5);
  vec3 q = p/tileMM, qx = dFdx(q), qy = dFdy(q); vec4 a = vec4(0.0), b = vec4(0.0); vec3 off = vec3(0.0);
  if(w.x > 0.0){ a += w.x*textureGrad(map, q.zy, qx.zy, qy.zy); vec4 t = textureGrad(nrm, q.zy, qx.zy, qy.zy); b += w.x*t; off += w.x*vec3(0.0, t.y - 0.5, t.x - 0.5); }
  if(w.y > 0.0){ a += w.y*textureGrad(map, q.xz + 0.37, qx.xz, qy.xz); vec4 t = textureGrad(nrm, q.xz + 0.37, qx.xz, qy.xz); b += w.y*t; off += w.y*vec3(t.x - 0.5, 0.0, t.y - 0.5); }
  if(w.z > 0.0){ a += w.z*textureGrad(map, q.xy + 0.71, qx.xy, qy.xy); vec4 t = textureGrad(nrm, q.xy + 0.71, qx.xy, qy.xy); b += w.z*t; off += w.z*vec3(t.x - 0.5, t.y - 0.5, 0.0); }
  albedo = a.rgb*a.rgb; h = a.a; rough = b.z; cav = b.a; wn = normalize(n + off*2.0);
}
#define triplanarFar triplanar
`;

