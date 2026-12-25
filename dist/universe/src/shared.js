// Uniforms that many materials read. Updated once per frame by the director.
import * as THREE from '../vendor/three.module.min.js';

export const U = {
  uTime: { value: 0 },
  // Clockwise angle from twelve up to which the case exists (reassembly sweep).
  uReveal: { value: 10 },
  // 1 while the movement sits deep inside the case, 0 once it has opened.
  uRecess: { value: 1 },
  // View-space distortion inside the tunnel.
  uWarp: { value: 0 },
  // Light level of everything inside the tunnel.
  uTunnel: { value: 0 },
  uNoise: { value: null },
  uSun: { value: new THREE.Vector3(0.75, -0.25, 0.42).normalize() },
};

/** Tileable-noise helpers for shaders that declare uNoise. */
export const NOISE_TEX = /* glsl */ `
uniform sampler2D uNoise;
float nz(vec2 p){ return texture2D(uNoise, p).r; }
float nfbm(vec2 p){
  // each octave is turned, so the lattice never lines up with itself
  const mat2 R = mat2(.8,.6,-.6,.8);
  vec2 q = R*p*2.03+.17, w = R*q*2.03+.53;
  return texture2D(uNoise, p).r * .55 + texture2D(uNoise, q).g * .28 + texture2D(uNoise, w).r * .17;
}`;

/** Arithmetic 3D gradient noise, used when baking textures. */
export const NOISE_3D = /* glsl */ `
vec3 h33(vec3 p){
  p = fract(p * vec3(.1031,.1030,.0973)); p += dot(p, p.yxz+33.33);
  return -1. + 2.*fract((p.xxy+p.yxx)*p.zyx);
}
float gn(vec3 p){
  vec3 i=floor(p), f=fract(p), u=f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(mix(dot(h33(i),f), dot(h33(i+vec3(1,0,0)),f-vec3(1,0,0)),u.x),
                 mix(dot(h33(i+vec3(0,1,0)),f-vec3(0,1,0)), dot(h33(i+vec3(1,1,0)),f-vec3(1,1,0)),u.x),u.y),
             mix(mix(dot(h33(i+vec3(0,0,1)),f-vec3(0,0,1)), dot(h33(i+vec3(1,0,1)),f-vec3(1,0,1)),u.x),
                 mix(dot(h33(i+vec3(0,1,1)),f-vec3(0,1,1)), dot(h33(i+vec3(1,1,1)),f-vec3(1,1,1)),u.x),u.y),u.z);
}
float fbm(vec3 p){ float a=.5, s=0.; for(int i=0;i<6;i++){ s+=a*gn(p); p=p*2.03+vec3(1.7,9.2,3.1); a*=.5; } return s; }
float ridge(vec3 p){ float a=.5, s=0.; for(int i=0;i<5;i++){ s+=a*(1.-abs(gn(p))*2.2); p=p*2.07+vec3(5.7,1.2,7.1); a*=.5; } return s; }
`;

const VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }`;

/** Renders a full-screen shader once into a texture. */
export function bake(renderer, w, h, fragment, uniforms = {}, opts = {}) {
  const rt = new THREE.WebGLRenderTarget(w, h, {
    type: opts.type ?? THREE.UnsignedByteType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: opts.wrapS ?? THREE.RepeatWrapping,
    wrapT: opts.wrapT ?? THREE.RepeatWrapping,
    depthBuffer: false,
    anisotropy: opts.anisotropy ?? 8,
  });
  const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: fragment, uniforms, depthTest: false });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  renderer.setRenderTarget(rt);
  renderer.render(scene, new THREE.Camera());
  renderer.setRenderTarget(null);
  mat.dispose();
  quad.geometry.dispose();
  return rt.texture;
}
