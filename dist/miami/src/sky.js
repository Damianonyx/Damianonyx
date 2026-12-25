import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeRng } from './util.js';

export function buildSky(ctx) {
  const { scene, renderer, sun, quality } = ctx;
  const rng = makeRng(90210);
  const sunDir = sun.clone().normalize();
  const _obj = new THREE.Object3D();

  // ---------------------------------------------------------------- fog
  const fogColor = new THREE.Color(0.78, 0.88, 0.94);
  scene.fog = new THREE.FogExp2(fogColor, 0.00085);

  // ---------------------------------------------------------------- sky dome
  const skyGeo = new THREE.SphereGeometry(4500, 48, 24);
  const skyUniforms = {
    uSunDir: { value: sunDir },
    uTime: { value: 0 },
    uSunDisc: { value: 60 },
    uHorizon: { value: fogColor },
    uMid: { value: new THREE.Color(0.26, 0.52, 0.88) },
    uZenith: { value: new THREE.Color(0.13, 0.34, 0.78) }
  };

  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vDir = normalize(wp.xyz - cameraPosition);
        gl_Position = projectionMatrix * viewMatrix * wp;
        gl_Position.z = gl_Position.w;
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uSunDir;
      uniform float uTime;
      uniform float uSunDisc;
      uniform vec3 uHorizon;
      uniform vec3 uMid;
      uniform vec3 uZenith;
      varying vec3 vDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }
      float fbm4(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = m * p;
          a *= 0.5;
        }
        return v;
      }
      float fbm3(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
        for (int i = 0; i < 3; i++) {
          v += a * noise(p);
          p = m * p;
          a *= 0.5;
        }
        return v;
      }
      float fbm2(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 m = mat2(1.624, 1.218, -1.218, 1.624);
        for (int i = 0; i < 2; i++) {
          v += a * noise(p);
          p = m * p;
          a *= 0.5;
        }
        return v;
      }
      float fbm5(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 m = mat2(1.624, 1.218, -1.218, 1.624);
        for (int i = 0; i < 5; i++) {
          v += a * noise(p);
          p = m * p;
          a *= 0.5;
        }
        return v;
      }
      float cloudDensity(vec2 p) {
        vec2 warp = 0.35 * vec2(fbm2(p * 1.7), fbm2(p * 1.7 + 5.2));
        vec2 q = p + warp;
        float shape = fbm5(q);
        float d = smoothstep(0.54, 0.80, shape * (0.86 + 0.28 * noise(p * 0.23)));
        d *= smoothstep(-0.15, 0.5, d - 0.35 * noise(p * 9.0) + 0.1);
        return d;
      }
      void main() {
        vec3 dir = normalize(vDir);
        float y = dir.y;
        float mu = dot(dir, uSunDir);
        float sunAng = acos(clamp(mu, -1.0, 1.0));

        float h = clamp(y, 0.0, 1.0);
        float horizonW = pow(1.0 - h, 4.0);
        vec3 horizonCol = mix(uHorizon, vec3(1.0, 0.72, 0.50), pow(max(mu, 0.0), 3.0) * 0.65);
        vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.36, h));
        col = mix(col, uZenith, smoothstep(0.30, 0.96, h));
        col = mix(col, horizonCol, horizonW);
        float below = smoothstep(0.0, 0.12, -y);
        col = mix(col, uHorizon * 0.85, below);

        float mie = pow(max(mu, 0.0), 6.0) * 0.25 + pow(max(mu, 0.0), 48.0) * 0.6;
        col += vec3(1.0, 0.78, 0.55) * mie;

        float disc = 1.0 - smoothstep(0.0098, 0.0118, sunAng);
        col += vec3(1.0, 0.93, 0.80) * disc * uSunDisc;
        col += vec3(1.0, 0.85, 0.65) * pow(max(mu, 0.0), 1500.0) * 6.0;

        if (y > 0.02) {
          vec2 wind = vec2(0.0035, 0.0022);
          vec2 p = dir.xz / (y + 0.10) * 0.62 + wind * uTime;
          float d = cloudDensity(p);
          if (d > 0.001) {
            vec2 sunXZ = normalize(uSunDir.xz);
            float dl = cloudDensity(p + sunXZ * 0.10);
            float dl2 = cloudDensity(p + sunXZ * 0.28);
            float shadow = exp(-(dl * 1.1 + dl2 * 0.7));
            vec3 cloudShadow = vec3(0.60, 0.68, 0.80);
            vec3 cloudLit = vec3(1.30, 1.24, 1.15);
            vec3 cloudCol = mix(cloudShadow, cloudLit, shadow);
            float alpha = 1.0 - exp(-d * 3.2);
            alpha = min(alpha, 0.96);
            float fade = smoothstep(0.03, 0.12, y);
            cloudCol = mix(horizonCol, cloudCol, fade);
            alpha *= fade;
            alpha *= 1.0 - 0.35 * smoothstep(0.75, 0.95, y);
            col = mix(col, cloudCol, alpha);
          }
        }

        if (y > 0.02) {
          vec2 cuv = dir.xz / (y + 0.25);
          cuv = cuv * 0.9 + vec2(uTime * 0.0015, 0.0);
          vec2 suv = cuv * vec2(0.30, 1.7);
          float c = fbm3(suv);
          float cir = smoothstep(0.52, 0.78, c) * smoothstep(0.02, 0.14, y) * (1.0 - smoothstep(0.45, 0.75, y));
          col = mix(col, vec3(1.0, 0.96, 0.92), cir * 0.096);
        }

        float dith = (hash21(gl_FragCoord.xy) - 0.5) / 255.0;
        col += dith;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false
  });

  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -10;
  scene.add(skyMesh);

  // ---------------------------------------------------------------- environment map
  const envScene = new THREE.Scene();
  const envSkyMat = skyMat.clone();
  envSkyMat.uniforms.uSunDisc.value = 12;
  const envSkyMesh = new THREE.Mesh(skyGeo, envSkyMat);
  envSkyMesh.frustumCulled = false;
  envSkyMesh.renderOrder = -10;
  envScene.add(envSkyMesh);

  const groundGeo = new THREE.CircleGeometry(5000, 64);
  groundGeo.rotateX(-Math.PI / 2);
  const groundMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.32, 0.28, 0.24),
    side: THREE.DoubleSide,
    fog: false
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.position.y = -2;
  envScene.add(ground);

  const seaGeo = new THREE.CircleGeometry(5000, 32, Math.PI - 0.85, 1.7);
  seaGeo.rotateX(-Math.PI / 2);
  const seaMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.04, 0.16, 0.26),
    side: THREE.DoubleSide,
    fog: false
  });
  const sea = new THREE.Mesh(seaGeo, seaMat);
  sea.position.y = -1.5;
  envScene.add(sea);

  const buildingGeo = new THREE.BoxGeometry(1, 1, 1);
  const buildingMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.72, 0.70, 0.66), fog: false });
  const buildings = new THREE.InstancedMesh(buildingGeo, buildingMat, 60);
  for (let i = 0; i < 60; i++) {
    const ang = (i / 60) * Math.PI * 2 + rng.range(-0.03, 0.03);
    const rad = rng.range(2400, 3200);
    const w = rng.range(60, 160);
    const h = rng.range(80, 350);
    const d = rng.range(60, 160);
    _obj.position.set(Math.cos(ang) * rad, h / 2 - 2, Math.sin(ang) * rad);
    _obj.rotation.set(0, rng.range(0, Math.PI), 0);
    _obj.scale.set(w, h, d);
    _obj.updateMatrix();
    buildings.setMatrixAt(i, _obj.matrix);
  }
  buildings.instanceMatrix.needsUpdate = true;
  envScene.add(buildings);

  const trunkGeo = new THREE.CylinderGeometry(1.5, 2.5, 120, 5);
  const crownGeo = new THREE.ConeGeometry(40, 90, 6);
  const palmMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.08, 0.12, 0.08), fog: false });
  const trunks = new THREE.InstancedMesh(trunkGeo, palmMat, 60);
  const crowns = new THREE.InstancedMesh(crownGeo, palmMat, 60);
  for (let i = 0; i < 60; i++) {
    const ang = (i / 60) * Math.PI * 2 + rng.range(-0.05, 0.05);
    const rad = rng.range(2200, 3000);
    const x = Math.cos(ang) * rad;
    const z = Math.sin(ang) * rad;
    const h = rng.range(90, 170);
    _obj.position.set(x, h / 2 - 2, z);
    _obj.rotation.set(0, rng.range(0, Math.PI), 0);
    _obj.scale.set(1, h / 120, 1);
    _obj.updateMatrix();
    trunks.setMatrixAt(i, _obj.matrix);
    _obj.position.set(x, h - 2 + 45, z);
    _obj.scale.set(1, 1, 1);
    _obj.updateMatrix();
    crowns.setMatrixAt(i, _obj.matrix);
  }
  trunks.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  envScene.add(trunks);
  envScene.add(crowns);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(envScene, 0, 1, 6000);
  const envMap = envRT.texture;
  scene.environment = envMap;
  scene.environmentIntensity = 0.75;
  pmrem.dispose();

  groundGeo.dispose(); groundMat.dispose();
  seaGeo.dispose(); seaMat.dispose();
  buildingGeo.dispose(); buildingMat.dispose();
  trunkGeo.dispose(); crownGeo.dispose(); palmMat.dispose();
  envSkyMat.dispose();

  // ---------------------------------------------------------------- sun light
  const sunLight = new THREE.DirectionalLight(0xffe2b8, 4.2);
  sunLight.castShadow = true;
  const shadowSize = quality.shadow === 4096 ? 4096 : quality.shadow === 2048 ? 2048 : 1024;
  sunLight.shadow.mapSize.set(shadowSize, shadowSize);
  sunLight.shadow.camera.left = -75;
  sunLight.shadow.camera.right = 75;
  sunLight.shadow.camera.top = 75;
  sunLight.shadow.camera.bottom = -75;
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 400;
  sunLight.shadow.bias = -0.0004;
  sunLight.shadow.normalBias = 0.085;
  sunLight.shadow.radius = 1.4;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const hemi = new THREE.HemisphereLight(0xa9d4ff, 0xc9a77a, 0.55);
  scene.add(hemi);

  // light-space axes for shadow texel snapping
  const lightDir = sunDir.clone().normalize();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const lightRight = new THREE.Vector3().crossVectors(worldUp, lightDir).normalize();
  const lightUp = new THREE.Vector3().crossVectors(lightDir, lightRight).normalize();
  const texel = 150 / shadowSize;
  const _focus = new THREE.Vector3();
  const _snapped = new THREE.Vector3();

  // ---------------------------------------------------------------- seagulls
  const birdCount = 14;
  const birdBody = new THREE.BoxGeometry(0.18, 0.12, 0.55);
  const wingL = new THREE.PlaneGeometry(0.9, 0.35);
  wingL.translate(0.45, 0, 0);
  wingL.rotateX(-Math.PI / 2);
  const wingR = new THREE.PlaneGeometry(0.9, 0.35);
  wingR.translate(-0.45, 0, 0);
  wingR.rotateX(-Math.PI / 2);
  const birdGeo = mergeGeometries([birdBody, wingL, wingR], false);
  {
    const pos = birdGeo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const ax = Math.abs(pos.getX(i));
      let r = 0.95, g = 0.95, b = 0.95;
      if (ax < 0.1) { r = 0.80; g = 0.80; b = 0.82; }
      if (ax > 0.7) { r = 0.55; g = 0.57; b = 0.60; }
      col[i * 3] = r; col[i * 3 + 1] = g; col[i * 3 + 2] = b;
    }
    birdGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const birdPhases = new Float32Array(birdCount);
  for (let i = 0; i < birdCount; i++) birdPhases[i] = rng.range(0, Math.PI * 2);
  birdGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(birdPhases, 1));

  const birdMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    metalness: 0.0,
    side: THREE.DoubleSide
  });
  birdMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = { value: 0 };
    birdMat.userData.shader = shader;
    shader.vertexShader = 'attribute float aPhase;\nuniform float uTime;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `
      vec3 transformed = vec3( position );
      float wing = smoothstep(0.05, 0.20, abs(transformed.x));
      float flap = sin(uTime * 7.0 + aPhase) * 0.55;
      float ang = flap * wing * sign(transformed.x);
      float c = cos(ang), s = sin(ang);
      transformed.xy = vec2(transformed.x * c - transformed.y * s, transformed.x * s + transformed.y * c);
    `);
  };
  birdMat.customProgramCacheKey = () => 'seagull-flap';

  const birds = new THREE.InstancedMesh(birdGeo, birdMat, birdCount);
  birds.frustumCulled = false;
  birds.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(birds);

  const birdData = [];
  for (let i = 0; i < birdCount; i++) {
    birdData.push({
      cx: -45 + rng.range(-18, 18),
      cz: -260 + rng.range(0, 620),
      r: rng.range(12, 35),
      speed: rng.range(0.15, 0.40) * (rng.chance(0.5) ? 1 : -1),
      phase: rng.range(0, Math.PI * 2),
      y: rng.range(14, 30),
      bob: rng.range(0.5, 2.0),
      scale: rng.range(0.8, 1.3)
    });
  }

  // ---------------------------------------------------------------- advertising plane
  const planeGroup = new THREE.Group();
  scene.add(planeGroup);

  const planeParts = [];
  const fus = new THREE.CylinderGeometry(0.32, 0.45, 4.2, 8);
  fus.rotateX(Math.PI / 2);
  planeParts.push(fus);
  const nose = new THREE.ConeGeometry(0.32, 1.1, 8);
  nose.rotateX(Math.PI / 2);
  nose.translate(0, 0, 2.65);
  planeParts.push(nose);
  const wing = new THREE.BoxGeometry(7.2, 0.12, 1.3);
  wing.translate(0, 0.05, 0.2);
  planeParts.push(wing);
  const tail = new THREE.BoxGeometry(2.6, 0.1, 0.9);
  tail.translate(0, 0.15, -1.9);
  planeParts.push(tail);
  const fin = new THREE.BoxGeometry(0.1, 1.1, 0.9);
  fin.translate(0, 0.6, -1.9);
  planeParts.push(fin);
  const planeGeo = mergeGeometries(planeParts, false);
  {
    const pos = planeGeo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      let r = 0.92, g = 0.92, b = 0.92;
      if (Math.abs(x) > 0.6) { r = 0.85; g = 0.15; b = 0.15; }
      if (z < -1.4) { r = 0.15; g = 0.25; b = 0.75; }
      col[i * 3] = r; col[i * 3 + 1] = g; col[i * 3 + 2] = b;
    }
    planeGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const planeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.3 });
  const planeMesh = new THREE.Mesh(planeGeo, planeMat);
  planeGroup.add(planeMesh);

  const propParts = [];
  propParts.push(new THREE.BoxGeometry(2.0, 0.12, 0.06));
  propParts.push(new THREE.BoxGeometry(0.12, 2.0, 0.06));
  const propGeo = mergeGeometries(propParts, false);
  const propMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.5, metalness: 0.6 });
  const prop = new THREE.Mesh(propGeo, propMat);
  prop.position.set(0, 0, 3.2);
  planeGroup.add(prop);

  const bannerCanvas = document.createElement('canvas');
  bannerCanvas.width = 1024;
  bannerCanvas.height = 256;
  const bctx = bannerCanvas.getContext('2d');
  bctx.fillStyle = '#ffd23f';
  bctx.fillRect(0, 0, 1024, 256);
  bctx.fillStyle = '#0b2a6b';
  bctx.fillRect(0, 0, 1024, 18);
  bctx.fillRect(0, 238, 1024, 18);
  bctx.font = 'bold 110px Arial, Helvetica, sans-serif';
  bctx.textAlign = 'center';
  bctx.textBaseline = 'middle';
  bctx.lineWidth = 8;
  bctx.strokeStyle = '#0b2a6b';
  bctx.strokeText('MIAMI VELOCITY GP', 512, 128);
  bctx.fillStyle = '#c8102e';
  bctx.fillText('MIAMI VELOCITY GP', 512, 128);
  const bannerTex = new THREE.CanvasTexture(bannerCanvas);
  bannerTex.colorSpace = THREE.SRGBColorSpace;
  bannerTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const bannerGeo = new THREE.PlaneGeometry(18, 3.2);
  const bannerMat = new THREE.MeshBasicMaterial({ map: bannerTex, side: THREE.DoubleSide, fog: true });
  const banner = new THREE.Mesh(bannerGeo, bannerMat);
  banner.position.set(0, -1.5, -13);
  banner.rotation.y = Math.PI / 2;
  planeGroup.add(banner);

  // ---------------------------------------------------------------- update
  function update(dt, time, focus) {
    skyUniforms.uTime.value = time;
    skyMesh.position.set(focus.x, 0, focus.z);

    _focus.set(focus.x, 0, focus.z);
    const px = _focus.dot(lightRight);
    const py = _focus.dot(lightUp);
    const sx = Math.round(px / texel) * texel;
    const sy = Math.round(py / texel) * texel;
    _snapped.copy(_focus)
      .addScaledVector(lightRight, sx - px)
      .addScaledVector(lightUp, sy - py);
    sunLight.position.copy(_snapped).addScaledVector(lightDir, 220);
    sunLight.target.position.copy(_snapped);
    sunLight.target.updateMatrixWorld();

    if (birdMat.userData.shader) birdMat.userData.shader.uniforms.uTime.value = time;
    for (let i = 0; i < birdCount; i++) {
      const b = birdData[i];
      const a = b.phase + time * b.speed;
      const x = b.cx + Math.cos(a) * b.r;
      const z = b.cz + Math.sin(a) * b.r;
      const y = b.y + Math.sin(time * 0.7 + b.phase) * b.bob;
      const vx = -Math.sin(a) * b.speed;
      const vz = Math.cos(a) * b.speed;
      const h = Math.atan2(vx, vz);
      _obj.position.set(x, y, z);
      _obj.rotation.set(0, h, 0);
      _obj.scale.setScalar(b.scale);
      _obj.updateMatrix();
      birds.setMatrixAt(i, _obj.matrix);
    }
    birds.instanceMatrix.needsUpdate = true;

    const pa = time * 0.06;
    const ppx = -110 + 40 * Math.cos(pa);
    const ppz = 50 + 450 * Math.sin(pa);
    const ppy = 38 + 5 * Math.sin(pa * 2);
    const pdx = -40 * Math.sin(pa);
    const pdz = 450 * Math.cos(pa);
    const ph = Math.atan2(pdx, pdz);
    planeGroup.position.set(ppx, ppy, ppz);
    planeGroup.rotation.set(0, ph, 0);
    prop.rotation.z = time * 40;
    banner.rotation.set(
      Math.sin(time * 1.5) * 0.06,
      Math.PI / 2,
      Math.sin(time * 1.1) * 0.04
    );
  }

  return { sunLight, hemi, envMap, update, fogColor };
}
