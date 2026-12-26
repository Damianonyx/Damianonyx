import * as THREE from 'three';
import { idMaterial, INK } from './materials.js';

export function createInk(renderer) {
  let width = 2;
  let height = 2;
  let pixelRatio = 1;

  const colour = new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    samples: 4,
    depthBuffer: true,
    stencilBuffer: false,
  });
  colour.texture.generateMipmaps = false;
  colour.texture.minFilter = THREE.LinearFilter;
  colour.texture.magFilter = THREE.LinearFilter;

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

  const ghost = new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    depthBuffer: true,
    stencilBuffer: false,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    generateMipmaps: false,
  });
  ghost.texture.generateMipmaps = false;
  ghost.texture.minFilter = THREE.NearestFilter;
  ghost.texture.magFilter = THREE.NearestFilter;

  const composite = new THREE.ShaderMaterial({
    uniforms: {
      tColour: { value: colour.texture },
      tSolid: { value: solid.texture },
      tGhost: { value: ghost.texture },
      uTexel: { value: new THREE.Vector2(0.5, 0.5) },
      uPx: { value: 1 },
      uInk: { value: new THREE.Color(INK) },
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
      uniform sampler2D tGhost;
      uniform vec2 uTexel;
      uniform float uPx;
      uniform vec3 uInk;
      varying vec2 vUv;

      void normalOf(vec4 s, out vec3 n) {
        n.xy = s.rg * 2.0 - 1.0;
        n.z = sqrt(max(0.0, 1.0 - dot(n.xy, n.xy)));
      }

      void probe(sampler2D t, vec2 uv, vec2 off, float cid, vec3 cn, float cd, inout float hits, inout float chits, inout float mind) {
        vec4 s = texture2D(t, uv + off);
        vec3 sn;
        normalOf(s, sn);
        float diff = abs(s.b - cid);
        float dd = abs(s.a - cd);
        float nz = abs(cn.z);
        float thresh = 0.0035 + 0.02 * (1.0 - nz);
        if (diff > 0.5 / 255.0) {
          hits += 1.0;
        } else if (dd > thresh) {
          hits += 1.0;
        }
        if (diff <= 0.5 / 255.0 && dot(sn, cn) < 0.80) {
          chits += 1.0;
        }
        mind = min(mind, s.a);
      }

      float edges(sampler2D t, vec2 uv, out float crease, out float depth) {
        vec4 c = texture2D(t, uv);
        vec3 cn;
        normalOf(c, cn);
        float cid = c.b;
        float cd = c.a;
        float hits = 0.0;
        float chits = 0.0;
        float mind = cd;
        vec2 r = vec2(0.75) * uPx * uTexel;
        vec2 rd = r * 0.70710678;
        probe(t, uv, vec2(r.x, 0.0), cid, cn, cd, hits, chits, mind);
        probe(t, uv, vec2(-r.x, 0.0), cid, cn, cd, hits, chits, mind);
        probe(t, uv, vec2(0.0, r.y), cid, cn, cd, hits, chits, mind);
        probe(t, uv, vec2(0.0, -r.y), cid, cn, cd, hits, chits, mind);
        probe(t, uv, vec2(rd.x, rd.y), cid, cn, cd, hits, chits, mind);
        probe(t, uv, vec2(-rd.x, rd.y), cid, cn, cd, hits, chits, mind);
        probe(t, uv, vec2(rd.x, -rd.y), cid, cn, cd, hits, chits, mind);
        probe(t, uv, vec2(-rd.x, -rd.y), cid, cn, cd, hits, chits, mind);
        float e = smoothstep(0.05, 0.45, hits / 8.0);
        crease = smoothstep(0.05, 0.45, chits / 8.0);
        depth = mind;
        return e;
      }

      void main() {
        vec4 c = texture2D(tColour, vUv);
        float sCre, sDep, gCre, gDep;
        float sEdge = edges(tSolid, vUv, sCre, sDep);
        float gEdge = edges(tGhost, vUv, gCre, gDep);

        float solidD = texture2D(tSolid, vUv).a;
        float gCenter = texture2D(tGhost, vUv).a;
        float hidden = 1.0 - step(gCenter - 0.0005, solidD);

        float sA = 1.0 - (1.0 - sEdge * 0.95) * (1.0 - sCre * 0.60);
        sA *= mix(1.0, 0.62, smoothstep(0.30, 0.44, sDep));
        float gA = gEdge * 0.80;
        gA *= mix(1.0, 0.28, hidden);
        gA *= mix(1.0, 0.62, smoothstep(0.30, 0.44, gDep));

        float e = 1.0 - (1.0 - sA) * (1.0 - gA);
        vec3 rgb = c.rgb * (1.0 - e) + uInk * e;
        float a = c.a + e * (1.0 - c.a);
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
    ghost.setSize(width, height);
    composite.uniforms.uTexel.value.set(1 / width, 1 / height);
    composite.uniforms.uPx.value = pixelRatio;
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
    camera.layers.set(1);
    renderer.setRenderTarget(solid);
    renderer.clear(true, true, true);
    renderer.render(scene, camera);

    camera.layers.set(2);
    renderer.setRenderTarget(ghost);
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
    ghost.dispose();
    composite.dispose();
    triGeo.dispose();
  }

  return { setSize, render, dispose };
}
