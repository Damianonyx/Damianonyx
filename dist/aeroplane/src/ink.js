import * as THREE from 'three';
import { idMaterial, INK, INK_FAR, LAYER_SOLID } from './materials.js';

export function createInk(renderer) {
  let width = 2;
  let height = 2;
  let pixelRatio = 1;
  let samples = 4;

  function makeColourTarget() {
    const rt = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      samples,
      depthBuffer: true,
      stencilBuffer: false,
    });
    rt.texture.generateMipmaps = false;
    rt.texture.minFilter = THREE.LinearFilter;
    rt.texture.magFilter = THREE.LinearFilter;
    return rt;
  }

  let colour = makeColourTarget();

  const solid = new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    depthBuffer: true,
    stencilBuffer: false,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    generateMipmaps: false,
  });
  solid.texture.generateMipmaps = false;
  solid.texture.minFilter = THREE.NearestFilter;
  solid.texture.magFilter = THREE.NearestFilter;

  const composite = new THREE.ShaderMaterial({
    uniforms: {
      tColour: { value: colour.texture },
      tSolid: { value: solid.texture },
      uTexel: { value: new THREE.Vector2(0.5, 0.5) },
      uPx: { value: 1 },
      uInk: { value: new THREE.Color(INK) },
      uFar: { value: INK_FAR },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = position.xy * 0.5 + 0.5;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D tColour;
      uniform sampler2D tSolid;
      uniform vec2 uTexel;
      uniform float uPx;
      uniform vec3 uInk;
      uniform float uFar;
      varying vec2 vUv;

      void normalOf(vec4 s, out vec3 n) {
        n.xy = s.rg * 2.0 - 1.0;
        n.z = sqrt(max(0.0, 1.0 - dot(n.xy, n.xy)));
      }

      float depthOf(vec4 s) {
        if (s.b < 0.5 / 255.0) return 1.0;
        return s.a;
      }

      void probe(sampler2D t, vec2 uv, vec2 off, float cid, vec3 cn, float cd, inout float hits, inout float chits) {
        vec4 s = texture2D(t, uv + off);
        vec3 sn;
        normalOf(s, sn);
        float sid = s.b;
        float sd = depthOf(s);
        float diff = abs(sid - cid);
        float dd = abs(sd - cd);
        float nz = abs(cn.z);
        float depthM = cd * uFar;
        float thresh = 0.45 + 0.02 * (1.0 - nz) * depthM;
        if (diff > 0.5 / 255.0) {
          hits += 1.0;
        } else if (dd * uFar > thresh) {
          hits += 1.0;
        }
        if (diff <= 0.5 / 255.0 && dot(sn, cn) < 0.80) {
          chits += 1.0;
        }
      }

      void main() {
        vec4 c = texture2D(tColour, vUv);
        vec4 s = texture2D(tSolid, vUv);
        vec3 cn;
        normalOf(s, cn);
        float cid = s.b;
        float cd = depthOf(s);
        float hits = 0.0;
        float chits = 0.0;
        if (cid > 0.5 / 255.0) {
          vec2 r = vec2(0.75) * uPx * uTexel;
          vec2 rd = r * 0.70710678;
          probe(tSolid, vUv, vec2(r.x, 0.0), cid, cn, cd, hits, chits);
          probe(tSolid, vUv, vec2(-r.x, 0.0), cid, cn, cd, hits, chits);
          probe(tSolid, vUv, vec2(0.0, r.y), cid, cn, cd, hits, chits);
          probe(tSolid, vUv, vec2(0.0, -r.y), cid, cn, cd, hits, chits);
          probe(tSolid, vUv, vec2(rd.x, rd.y), cid, cn, cd, hits, chits);
          probe(tSolid, vUv, vec2(-rd.x, rd.y), cid, cn, cd, hits, chits);
          probe(tSolid, vUv, vec2(rd.x, -rd.y), cid, cn, cd, hits, chits);
          probe(tSolid, vUv, vec2(-rd.x, -rd.y), cid, cn, cd, hits, chits);
        }
        float edge = smoothstep(0.05, 0.45, hits / 8.0);
        float crease = smoothstep(0.05, 0.45, chits / 8.0);
        float e = 1.0 - (1.0 - edge * 0.95) * (1.0 - crease * 0.55);
        float depthM = cd * uFar;
        float fade = 1.0;
        if (depthM > 150.0) fade = mix(1.0, 0.45, clamp((depthM - 150.0) / 110.0, 0.0, 1.0));
        if (depthM > 260.0) fade = mix(0.45, 0.0, clamp((depthM - 260.0) / 160.0, 0.0, 1.0));
        e *= fade;
        float a = c.a + e * (1.0 - c.a);
        vec3 rgb = uInk * e + c.rgb * (1.0 - e);
        gl_FragColor = vec4(rgb, a);
      }
    `,
    side: THREE.DoubleSide,
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  });

  const triGeo = new THREE.BufferGeometry();
  triGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const triScene = new THREE.Scene();
  const triCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const triMesh = new THREE.Mesh(triGeo, composite);
  triMesh.frustumCulled = false;
  triScene.add(triMesh);

  const savedClear = new THREE.Color();
  const idClear = new THREE.Color(0.5, 0.5, 0);

  function setSize(w, h, dpr) {
    pixelRatio = Math.max(1, dpr || 1);
    width = Math.max(2, Math.floor(w * pixelRatio));
    height = Math.max(2, Math.floor(h * pixelRatio));
    colour.setSize(width, height);
    solid.setSize(width, height);
    composite.uniforms.uTexel.value.set(1 / width, 1 / height);
    composite.uniforms.uPx.value = pixelRatio;
  }

  function setSamples(n) {
    samples = n;
    colour.dispose();
    colour = makeColourTarget();
    colour.setSize(width, height);
    composite.uniforms.tColour.value = colour.texture;
  }

  function render(scene, camera) {
    const mask = camera.layers.mask;
    const prevAutoClear = renderer.autoClear;
    renderer.getClearColor(savedClear);
    const prevAlpha = renderer.getClearAlpha();

    renderer.autoClear = true;

    camera.layers.set(0);
    scene.overrideMaterial = null;
    renderer.setRenderTarget(colour);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, true);
    renderer.render(scene, camera);

    scene.overrideMaterial = idMaterial;
    renderer.setClearColor(idClear, 1);
    camera.layers.set(LAYER_SOLID);
    renderer.setRenderTarget(solid);
    renderer.clear(true, true, true);
    renderer.render(scene, camera);

    scene.overrideMaterial = null;
    camera.layers.mask = mask;
    renderer.setRenderTarget(null);
    renderer.setClearColor(savedClear, prevAlpha);
    renderer.autoClear = false;
    renderer.render(triScene, triCam);
    renderer.autoClear = prevAutoClear;
  }

  function dispose() {
    colour.dispose();
    solid.dispose();
    composite.dispose();
    triGeo.dispose();
  }

  return { setSize, setSamples, render, dispose };
}
