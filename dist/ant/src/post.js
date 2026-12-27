// post.js: linear HDR frame -> finished picture. Half-size work buffer (colour + circle of confusion), ambient occlusion,
// light shafts, lens blur, bloom, then one full-size pass that puts everything together.
import * as THREE from 'three';
import { MOUTH_GLSL } from './light.js';

const GEO = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const VERT = 'out vec2 vUv; void main(){ vUv = position.xy*0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const HEAD = `precision highp float; precision highp sampler2DShadow; in vec2 vUv; out vec4 o;
uniform vec2 uRes, uTan; uniform float uNear, uFar, uTime, uScale;
#define sat(x) clamp(x, 0.0, 1.0)
float ign(vec2 p){ return fract(52.9829189*fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float linZ(float d){ return uNear*uFar/(uFar - d*(uFar - uNear)); }
float lum(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;
const COC = `uniform float uFocus, uAper;
float coc(float z){ float c = clamp(150.0*uAper*(1.0/uFocus - 1.0/z), -9.0, 13.0); if(z < 8.0) c = max(c, -3.2); return c*uScale; }
`;

export function createPost(renderer, width, height, opts = {}) {
  let W = width, H = height, R = {};
  const U = { uRes: { value: new THREE.Vector2() }, uTan: { value: new THREE.Vector2() }, uNear: { value: 0.25 }, uFar: { value: 4000 }, uTime: { value: 0 }, uScale: { value: 1 }, uFocus: { value: 20 }, uAper: { value: 1 }, uExp: { value: 1 }, uIn: { value: 0 }, uCam: { value: new THREE.Matrix4() }, uShafts: { value: 0 },
    tScene: { value: null }, tDepth: { value: null }, tHalf: { value: null }, tAO: { value: null }, tVol: { value: null }, tDof: { value: null }, tBloom: { value: null } };
  const mat = (frag, extra = {}) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: HEAD + frag, uniforms: { ...U, tSrc: { value: null }, tAdd: { value: null }, uPx: { value: new THREE.Vector2() }, ...extra }, depthTest: false, depthWrite: false });
  const rt = (w, h, type = THREE.HalfFloatType) => new THREE.WebGLRenderTarget(Math.max(2, Math.round(w)), Math.max(2, Math.round(h)), { type, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter });
  function setSize(w, h) {
    W = w; H = h; for (const k in R) [R[k]].flat().forEach((t) => t.dispose()); const h2 = [W / 2, H / 2], h4 = [W / 4, H / 4];
    R = { scene: new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: opts.samples ?? 4, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter }), half: rt(...h2), aoA: rt(...h2, THREE.UnsignedByteType), aoB: rt(...h2, THREE.UnsignedByteType), dofA: rt(...h2), dofB: rt(...h2), volA: rt(...h4), volB: rt(...h4), down: [], up: [] };
    R.scene.depthTexture = new THREE.DepthTexture(W, H, THREE.UnsignedIntType); for (let i = 0; i < 5; i++) { R.down.push(rt(W / (4 << i), H / (4 << i))); if (i < 4) R.up.push(rt(W / (4 << i), H / (4 << i))); }
    U.uRes.value.set(W, H); U.uScale.value = H / 1080;
  }
  setSize(W, H);

  // half size: colour (very bright dots tamed) and signed circle of confusion of the nearest of four pixels
  const mHalf = mat(COC + `uniform sampler2D tScene, tDepth; void main(){ vec2 p = 0.5/uRes; vec3 c = vec3(0.0); float w = 0.0, z = 1e9;
    for(int i=0;i<4;i++){ vec2 q = vUv + p*vec2(i&1, i>>1)*2.0 - p; vec3 a = texture(tScene, q).rgb; float k = 1.0/(1.0 + max(lum(a) - 24.0, 0.0)); c += a*k; w += k; if((i&1) == (i>>1)) z = min(z, linZ(texture(tDepth, q).r)); } o = vec4(c/w, coc(z)); }`);
  // contact shadows
  const mAO = mat(`uniform sampler2D tDepth; vec3 P(vec2 u){ return vec3((u*2.0 - 1.0)*uTan, -1.0)*linZ(texture(tDepth, u).r); }
    void main(){ vec3 p = P(vUv); float z = -p.z; if(z > 130.0){ o = vec4(1.0); return; } vec2 e = 2.0/uRes;
    vec3 a = P(vUv + vec2(e.x, 0.0)) - p, b = p - P(vUv - vec2(e.x, 0.0)), c = P(vUv + vec2(0.0, e.y)) - p, d = p - P(vUv - vec2(0.0, e.y));
    vec3 n = normalize(cross(abs(a.z) < abs(b.z) ? a : b, abs(c.z) < abs(d.z) ? c : d)); float rw = 0.45 + 0.075*z; rw = min(rw, 2.4); float r = clamp(rw/z/uTan.y*0.5, 0.004, 0.075), rot = ign(gl_FragCoord.xy)*6.2832, s = 0.0;
    for(int i=0;i<9;i++){ float f = (float(i) + 0.6)/9.0, t = rot + float(i)*2.399963; vec3 v = P(vUv + vec2(cos(t)*uTan.y/uTan.x, sin(t))*r*f) - p; float l = length(v) + 1e-4; s += max(dot(v/l, n) - 0.12, 0.0)*sat(1.6 - l/rw); }
    o = vec4(mix(1.0, pow(sat(1.0 - s/9.0*1.9), 1.35), sat((130.0 - z)/50.0))); }`);
  const mAOblur = mat(`uniform sampler2D tSrc, tDepth; uniform vec2 uPx; void main(){ float z = linZ(texture(tDepth, vUv).r), s = 0.0, w = 0.0; for(int i=-2;i<=1;i++){ vec2 q = vUv + uPx*(float(i) + 0.5); float k = 1.0/(0.04 + abs(linZ(texture(tDepth, q).r) - z)/z*4.0); s += texture(tSrc, q).r*k; w += k; } o = vec4(s/w); }`);
  // sun shafts through the grass, quarter size
  const mVol = mat(`uniform sampler2D tDepth; uniform sampler2DShadow uShadowNearTex, uShadowFarTex; uniform mat4 uShadowNear, uShadowFar, uCam; uniform vec3 uSunDir, uSunCol;
    ${MOUTH_GLSL}
    void main(){ float z = linZ(texture(tDepth, vUv).r); vec3 v = vec3((vUv*2.0 - 1.0)*uTan, -1.0); float L = min(z*length(v), 300.0); vec3 d = normalize(mat3(uCam)*v), e = uCam[3].xyz; float j = ign(gl_FragCoord.xy), s = 0.0, prev = 0.0;
    for(int i=0;i<16;i++){ float f = (float(i) + j)/16.0, t = L*f*f, dt = t - prev; prev = t; vec3 p = e + d*t; vec3 q = (uShadowNear*vec4(p, 1.0)).xyz; float k; if(max(abs(q.x - 0.5), abs(q.y - 0.5)) < 0.48) k = texture(uShadowNearTex, q); else { q = (uShadowFar*vec4(p, 1.0)).xyz; k = max(abs(q.x - 0.5), abs(q.y - 0.5)) < 0.49 ? texture(uShadowFarTex, vec3(q.xy, q.z - 0.001)) : 1.0; }
      s += k*mouthSun(p)*dt*exp(-max(p.y, 0.0)/70.0)*(0.75 + 0.5*sin(p.x*0.07 + p.z*0.05 + uTime*0.2)*sin(p.y*0.11 - p.z*0.06)); }
    float c = dot(d, uSunDir), g = 0.62, ph = (1.0 - g*g)/pow(1.0 + g*g - 2.0*g*c, 1.5)*0.0796; o = vec4(uSunCol*vec3(1.0, 0.95, 0.82)*s*ph*0.0042, z); }`, {});
  const mVolBlur = mat(`uniform sampler2D tSrc; uniform vec2 uPx; void main(){ vec4 c = texture(tSrc, vUv); vec3 s = c.rgb; float w = 1.0; for(int i=-2;i<=2;i++){ if(i == 0) continue; vec4 a = texture(tSrc, vUv + uPx*float(i)*1.3); float k = 1.0/(1.0 + abs(a.a - c.a)/c.a*8.0); s += a.rgb*k; w += k; } o = vec4(s/w, c.a); }`);
  // lens: every sample that is blurred widely enough to reach us counts
  const mDof = mat(`uniform sampler2D tHalf; void main(){ vec4 c = texture(tHalf, vUv); float R = 0.0; vec2 px = 2.0/uRes; { float m = abs(c.a); for(int i=0;i<4;i++){ vec2 d = vec2((i&1)*2 - 1, (i>>1)*2 - 1)*3.0*uScale; m = max(m, -texture(tHalf, vUv + d*px).a); } R = min(m, 13.0*uScale)*0.5; }
    if(R < 0.35){ o = vec4(c.rgb, 0.0); return; } vec3 s = c.rgb; float w = 1.0, rot = ign(gl_FragCoord.xy)*0.9, nearW = 0.0;
    for(int i=0;i<26;i++){ float f = sqrt((float(i) + 0.5)/26.0), t = float(i)*2.399963 + rot, r = f*R; vec4 a = texture(tHalf, vUv + vec2(cos(t), sin(t))*r*px); float ca = a.a > c.a + 0.6 ? min(a.a, abs(c.a)*1.6 + 0.4) : abs(a.a); float k = smoothstep(r - 0.7, r + 0.7, ca*0.5); k *= 1.0 + 0.35*smoothstep(2.0, 18.0, lum(a.rgb))*f; s += a.rgb*k; w += k; if(a.a < 0.0) nearW += k; }
    o = vec4(s/w, sat(max(smoothstep(0.5, 1.7, abs(c.a)), nearW/26.0*2.0*step(1.2*uScale, R*2.0)))); }`);
  const mFill = mat(`uniform sampler2D tSrc; void main(){ vec2 p = 1.0/uRes; vec4 c = texture(tSrc, vUv); vec4 s = (texture(tSrc, vUv + p) + texture(tSrc, vUv - p) + texture(tSrc, vUv + vec2(p.x, -p.y)) + texture(tSrc, vUv - vec2(p.x, -p.y)))*0.25; o = vec4(mix(c.rgb, s.rgb, sat(c.a*1.2)*0.75), c.a); }`);
  const mDown = mat(`uniform sampler2D tSrc; uniform vec2 uPx; void main(){ vec3 s = texture(tSrc, vUv).rgb*0.25; for(int i=0;i<4;i++){ vec2 d = vec2((i&1)*2 - 1, (i>>1)*2 - 1)*uPx; s += texture(tSrc, vUv + d).rgb*0.125 + texture(tSrc, vUv + d*vec2(2.0*float(i&1), 2.0*float(1 - (i&1)))).rgb*0.0625; } o = vec4(min(s/0.9375, 60.0), 1.0); }`);
  const mUp = mat(`uniform sampler2D tSrc, tAdd; uniform vec2 uPx; void main(){ vec3 s = vec3(0.0); for(int i=0;i<4;i++) s += texture(tSrc, vUv + vec2((i&1)*2 - 1, (i>>1)*2 - 1)*uPx*0.75).rgb*0.25; o = vec4(texture(tAdd, vUv).rgb*0.55 + s*vec3(1.0, 0.97, 0.92)*0.75, 1.0); }`);
  // AgX tone curve (Troy Sobotka's look, polynomial fit) keeps bright greens and golds from turning into neon
  const mFinal = mat(COC + `uniform sampler2D tScene, tDepth, tAO, tVol, tDof, tBloom; uniform float uExp, uIn;
    vec3 agx(vec3 c){ c = mat3(0.842479, 0.042328, 0.042376, 0.078434, 0.878469, 0.078434, 0.079224, 0.079166, 0.879143)*c; c = sat((log2(max(c, 1e-10)) + 12.47393)/16.5); vec3 a = c*c, b = a*a;
      c = 15.5*b*a - 40.14*b*c + 31.96*b - 6.868*a*c + 0.4298*a + 0.1191*c - 0.00232; c = pow(max(c, 0.0), vec3(1.24)); c = mix(vec3(lum(c)), c, 1.34);
      return mat3(1.196879, -0.052897, -0.052972, -0.098021, 1.151903, -0.098043, -0.09903, -0.098961, 1.151074)*c; }
    void main(){ vec2 p = 1.0/uRes, c0 = vUv - 0.5; float r2 = dot(c0, c0)*2.0; vec2 ca = c0*r2*1.6/uRes.x; float z = linZ(texture(tDepth, vUv).r);
      vec3 s = texture(tScene, vUv).rgb; s = min(s, 40.0); vec3 nb = min(texture(tScene, vUv + vec2(p.x, p.y)).rgb, 40.0) + min(texture(tScene, vUv - vec2(p.x, p.y)).rgb, 40.0); float ls = lum(s), ln = lum(nb)*0.5; s *= clamp(1.0 + 0.32*(ls - ln)/(ls + ln + 0.02), 0.75, 1.35);
      vec4 d = texture(tDof, vUv); d.r = texture(tDof, vUv + ca).r; d.b = texture(tDof, vUv - ca).b; vec3 c = mix(s, d.rgb, max(d.a, smoothstep(0.5, 1.7, abs(coc(z)))));
      c *= mix(1.0, texture(tAO, vUv).r, 0.9); c += texture(tVol, vUv).rgb; c = mix(c, texture(tBloom, vUv).rgb, 0.075); c *= uExp*mix(vec3(1.0), vec3(1.03, 1.0, 0.95), uIn);
      float v = 1.0/(1.0 + r2*0.42); c *= v*v; c = agx(c); float n = fract(sin(dot(gl_FragCoord.xy + floor(uTime*60.0 + 0.5)*vec2(3.17, 7.31), vec2(12.9898, 78.233)))*43758.5453) - 0.5; c += n*0.020*(0.35 + 0.65*(1.0 - sat(lum(c)))) ; o = vec4(sat(c), 1.0); }`);

  const quad = new THREE.Mesh(GEO, mHalf), stage = new THREE.Scene(), cam = new THREE.Camera(); quad.frustumCulled = false; stage.add(quad);
  const run = (m, target) => { quad.material = m; renderer.setRenderTarget(target); renderer.render(stage, cam); };
  const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); black.needsUpdate = true;
  function render(scene, camera, F, light) {
    const L = light.U; U.uTime.value = F.t; U.uExp.value = F.exposure; U.uFocus.value = F.focus; U.uAper.value = F.aperture; U.uIn.value = F.indoor; U.uNear.value = camera.near; U.uFar.value = camera.far; const ty = Math.tan(camera.fov * Math.PI / 360); U.uTan.value.set(ty * camera.aspect, ty); U.uCam.value.copy(camera.matrixWorld);
    renderer.setClearColor(0x000000, 1); renderer.setRenderTarget(R.scene); renderer.clear(); const undo = []; scene.traverseVisible((o) => { if (!o.isMesh) return; const p = o.material.userData?.pre; if (o.userData.shadowOnly) undo.push([o, null, 1]); else undo.push([o, o.material, p || 0]); });
    for (const [o, m, p] of undo) if (m && p) o.material = p; else o.visible = false; renderer.render(scene, camera); for (const [o, m] of undo) { if (m) { o.material = m; o.visible = true; } }
    renderer.render(scene, camera); for (const [o] of undo) o.visible = true; U.tScene.value = R.scene.texture; U.tDepth.value = R.scene.depthTexture;
    run(mHalf, R.half); U.tHalf.value = R.half.texture; run(mAO, R.aoA); mAOblur.uniforms.tSrc.value = R.aoA.texture; mAOblur.uniforms.uPx.value.set(2 / W, 0); run(mAOblur, R.aoB); mAOblur.uniforms.tSrc.value = R.aoB.texture; mAOblur.uniforms.uPx.value.set(0, 2 / H); run(mAOblur, R.aoA); U.tAO.value = R.aoA.texture;
    if (L.uSunOn.value > 0.5) { for (const k of ['uShadowNearTex', 'uShadowFarTex', 'uShadowNear', 'uShadowFar', 'uSunDir', 'uSunCol']) mVol.uniforms[k] = L[k]; run(mVol, R.volA); mVolBlur.uniforms.tSrc.value = R.volA.texture; mVolBlur.uniforms.uPx.value.set(4 / W, 0); run(mVolBlur, R.volB); mVolBlur.uniforms.tSrc.value = R.volB.texture; mVolBlur.uniforms.uPx.value.set(0, 4 / H); run(mVolBlur, R.volA); U.tVol.value = R.volA.texture; } else U.tVol.value = black;
    run(mDof, R.dofA); mFill.uniforms.tSrc.value = R.dofA.texture; run(mFill, R.dofB); U.tDof.value = R.dofB.texture;
    let src = R.dofB; for (let i = 0; i < 5; i++) { mDown.uniforms.tSrc.value = src.texture; mDown.uniforms.uPx.value.set(1 / src.width, 1 / src.height); run(mDown, R.down[i]); src = R.down[i]; }
    for (let i = 3; i >= 0; i--) { mUp.uniforms.tSrc.value = src.texture; mUp.uniforms.tAdd.value = R.down[i].texture; mUp.uniforms.uPx.value.set(1 / src.width, 1 / src.height); run(mUp, R.up[i]); src = R.up[i]; } U.tBloom.value = src.texture;
    run(mFinal, null);
  }
  return { render, setSize, targets: () => R };
}
