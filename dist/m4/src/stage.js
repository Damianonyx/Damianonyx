import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createEnvironment } from './materials.js';
import { clamp, lerp, smooth } from './geo.js';

const PI = Math.PI;
const TAU = PI * 2;
const DEG = PI / 180;
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const ADAPT_STEPS = [1, 0.85, 0.7, 0.6];

function roundedRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

export function createStage({ canvas, host, record = false }) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    premultipliedAlpha: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: record,
  });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.touchAction = 'none';

  const scene = new THREE.Scene();
  scene.environment = createEnvironment(renderer);
  scene.environmentIntensity = 0.95;

  const key = new THREE.DirectionalLight(0xfff2e0, 2.0);
  key.position.set(3.5, 7, -4);
  key.castShadow = true;
  const initialShadowSize = (host.clientWidth || 0) < 700 ? 1024 : 2048;
  key.shadow.mapSize.set(initialShadowSize, initialShadowSize);
  key.shadow.camera.left = -4.2;
  key.shadow.camera.right = 4.2;
  key.shadow.camera.top = 4.2;
  key.shadow.camera.bottom = -4.2;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 20;
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 5;
  scene.add(key);
  scene.add(key.target);

  const fill = new THREE.DirectionalLight(0xcfe0ff, 0.5);
  fill.position.set(-4, 3.2, 5);
  fill.castShadow = false;
  scene.add(fill);
  scene.add(fill.target);

  const root = new THREE.Group();
  root.name = 'root';
  const sprungRoot = new THREE.Group();
  sprungRoot.name = 'sprungRoot';
  sprungRoot.matrixAutoUpdate = false;
  scene.add(root, sprungRoot);

  function makeContactTexture(aniso) {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 512;
    const ctx = c.getContext('2d');
    const w = c.width;
    const h = c.height;
    ctx.clearRect(0, 0, w, h);

    // Soft rounded-rectangle body shadow.
    ctx.save();
    ctx.filter = 'blur(26px)';
    roundedRectPath(ctx, 42, 42, w - 84, h - 84, Math.min(w, h) * 0.2);
    ctx.fillStyle = 'rgba(0,0,0,0.46)';
    ctx.fill();
    ctx.restore();

    // Extra pressure under the four tyre contact patches. Plane is 5.6 x 2.7 m.
    const sx = w / 5.6;
    const sz = h / 2.7;
    const rad = 0.42 * sx;
    const spots = [
      [1.4285, 0.8085], [1.4285, -0.8085],
      [-1.4285, 0.8025], [-1.4285, -0.8025],
    ];
    for (let i = 0; i < spots.length; i++) {
      const px = (spots[i][0] + 2.8) * sx;
      const py = (spots[i][1] + 1.35) * sz;
      const g = ctx.createRadialGradient(px, py, 0, px, py, rad);
      g.addColorStop(0, 'rgba(0,0,0,0.95)');
      g.addColorStop(0.45, 'rgba(0,0,0,0.55)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, rad, 0, TAU);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.NoColorSpace;
    tex.anisotropy = aniso;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }

  const ground = new THREE.Group();
  ground.name = 'ground';
  const shadowMat = new THREE.ShadowMaterial({
    color: 0x000000, opacity: 0.2, transparent: true, depthWrite: false, side: THREE.FrontSide,
  });
  const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(12, 12, 24, 24), shadowMat);
  shadowPlane.name = 'shadow-plane';
  shadowPlane.rotation.x = -PI / 2;
  shadowPlane.receiveShadow = true;
  shadowPlane.renderOrder = 1;

  const contactMat = new THREE.MeshBasicMaterial({
    map: makeContactTexture(Math.min(8, renderer.capabilities.getMaxAnisotropy())),
    color: 0x000000,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    side: THREE.FrontSide,
    toneMapped: false,
  });
  const contactPlane = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 2.7), contactMat);
  contactPlane.name = 'contact-shadow';
  contactPlane.rotation.x = -PI / 2;
  contactPlane.position.y = 0.001;
  contactPlane.renderOrder = 2;
  ground.add(shadowPlane, contactPlane);
  scene.add(ground);

  function setGround(k, body = 1) {
    const g = clamp(k, 0, 1);
    const b = clamp(body, 0, 1);
    shadowMat.opacity = 0.2 * g;
    contactMat.opacity = 0.55 * g * b;
    contactPlane.visible = b > 0;
    ground.visible = g > 0;
  }
  setGround(1);

  const camera = new THREE.PerspectiveCamera(26, 1, 0.05, 140);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.rotateSpeed = 0.7;
  controls.zoomToCursor = false;
  controls.minDistance = 0.35;
  controls.maxDistance = 48;
  controls.maxPolarAngle = 150 * DEG;
  controls.enablePan = true;
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

  let cssW = 1;
  let cssH = 1;
  const ins = { left: 0, right: 0, top: 0, bottom: 0 };
  const insTo = { left: 0, right: 0, top: 0, bottom: 0 };
  const insFrom = { left: 0, right: 0, top: 0, bottom: 0 };
  let insT = 0;
  const insDur = 0.35;
  let insActive = false;

  const tmpOffset = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();
  const tmpForward = new THREE.Vector3();
  const tmpRight = new THREE.Vector3();
  const tmpUp = new THREE.Vector3();
  const tmpCenter = new THREE.Vector3();
  const tmpCorner = new THREE.Vector3();
  const tmpP = new THREE.Vector3();
  const tmpView = new THREE.Vector3();
  const tmpProj = new THREE.Vector3();
  const glideFromTarget = new THREE.Vector3();
  const glideToTarget = new THREE.Vector3();
  const followOffset = new THREE.Vector3();

  let glideActive = false;
  let glideT = 0;
  let glideDur = 1.2;
  let gFromAz = 0;
  let gAzDelta = 0;
  let gFromEl = 0;
  let gToEl = 0;
  let gFromLog = 0;
  let gToLog = 0;

  let dragging = false;
  let orbitPause = 0;
  let avgMs = 16.7;
  let highMs = 0;
  let lowMs = 0;
  let adaptLevel = 0;
  let raiseCount = 0;

  // Reusable snapshot: no per-frame allocation.
  const camState = { target: new THREE.Vector3(), az: 0, el: 0, dist: 0 };

  function currentPixelRatio() {
    return Math.min(window.devicePixelRatio || 1, 2) * ADAPT_STEPS[adaptLevel];
  }

  function applyViewOffset() {
    if (!(cssW > 0) || !(cssH > 0)) return;
    camera.fov = cssH > cssW ? 34 : 26;
    const dx = (ins.left - ins.right) * 0.5;
    const dy = (ins.top - ins.bottom) * 0.5;
    camera.setViewOffset(cssW, cssH, dx, dy, cssW, cssH);
  }

  function syncShadowMapSize() {
    const want = (host.clientWidth || cssW) < 700 ? 1024 : 2048;
    if (key.shadow.mapSize.x !== want) {
      key.shadow.mapSize.set(want, want);
      if (key.shadow.map) {
        key.shadow.map.dispose();
        key.shadow.map = null;
      }
    }
  }

  function resize() {
    let w = host.clientWidth;
    let h = host.clientHeight;
    if (!(w > 0)) w = canvas.clientWidth || 1;
    if (!(h > 0)) h = canvas.clientHeight || 1;
    cssW = w;
    cssH = h;
    renderer.setPixelRatio(currentPixelRatio());
    renderer.setSize(w, h, false);
    syncShadowMapSize();
    applyViewOffset();
  }

  function setSize(w, h, ratio) {
    cssW = w;
    cssH = h;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    applyViewOffset();
  }

  function setInsets(i, snap = record) {
    insTo.left = i.left ?? 0;
    insTo.right = i.right ?? 0;
    insTo.top = i.top ?? 0;
    insTo.bottom = i.bottom ?? 0;
    if (snap) {
      ins.left = insTo.left;
      ins.right = insTo.right;
      ins.top = insTo.top;
      ins.bottom = insTo.bottom;
      insFrom.left = insTo.left;
      insFrom.right = insTo.right;
      insFrom.top = insTo.top;
      insFrom.bottom = insTo.bottom;
      insActive = false;
      applyViewOffset();
    } else {
      insFrom.left = ins.left;
      insFrom.right = ins.right;
      insFrom.top = ins.top;
      insFrom.bottom = ins.bottom;
      insT = 0;
      insActive = true;
    }
  }

  function stepInsets(dt) {
    if (!insActive) return;
    insT += dt;
    const t = insT >= insDur ? 1 : insT / insDur;
    const e = smooth(0, 1, t);
    ins.left = lerp(insFrom.left, insTo.left, e);
    ins.right = lerp(insFrom.right, insTo.right, e);
    ins.top = lerp(insFrom.top, insTo.top, e);
    ins.bottom = lerp(insFrom.bottom, insTo.bottom, e);
    if (t >= 1) insActive = false;
    applyViewOffset();
  }

  function fitDistance(box, azDeg, elDeg, pad = 1.08) {
    const az = azDeg * DEG;
    const el = elDeg * DEG;
    const ce = Math.cos(el);
    const se = Math.sin(el);
    tmpDir.set(ce * Math.cos(az), se, ce * Math.sin(az));
    tmpForward.copy(tmpDir).negate();
    tmpRight.crossVectors(tmpForward, AXIS_Y);
    if (tmpRight.lengthSq() < 1e-8) tmpRight.set(0, 0, 1);
    tmpRight.normalize();
    tmpUp.crossVectors(tmpRight, tmpForward).normalize();
    box.getCenter(tmpCenter);

    const tanHalf = Math.tan(camera.fov * DEG * 0.5);
    const aspect = cssW > 0 && cssH > 0 ? cssW / cssH : 1;
    const sx = clamp(1 - (ins.left + ins.right) / Math.max(1, cssW), 1e-4, 1);
    const sy = clamp(1 - (ins.top + ins.bottom) / Math.max(1, cssH), 1e-4, 1);
    const ax = sx * tanHalf * aspect;
    const ay = sy * tanHalf;

    let need = 0;
    for (let ix = 0; ix < 2; ix++) {
      for (let iy = 0; iy < 2; iy++) {
        for (let iz = 0; iz < 2; iz++) {
          tmpCorner.set(
            ix ? box.max.x : box.min.x,
            iy ? box.max.y : box.min.y,
            iz ? box.max.z : box.min.z,
          );
          tmpP.subVectors(tmpCorner, tmpCenter);
          const rx = Math.abs(tmpP.dot(tmpRight)) / ax - tmpP.dot(tmpForward);
          const ry = Math.abs(tmpP.dot(tmpUp)) / ay - tmpP.dot(tmpForward);
          if (rx > need) need = rx;
          if (ry > need) need = ry;
        }
      }
    }
    if (need < 1e-4) need = 1e-4;
    return need * (pad > 0 ? pad : 1);
  }

  function clampEl(el) {
    return clamp(el, PI / 2 - controls.maxPolarAngle, PI / 2 - controls.minPolarAngle);
  }

  function writeView(target, az, el, dist) {
    const d = clamp(dist, controls.minDistance, controls.maxDistance);
    const e = clampEl(el);
    const ce = Math.cos(e);
    const se = Math.sin(e);
    tmpOffset.set(ce * Math.cos(az), se, ce * Math.sin(az)).multiplyScalar(d);
    controls.target.copy(target);
    camera.position.copy(controls.target).add(tmpOffset);
    camera.lookAt(controls.target);
  }

  function shortestAngle(from, to) {
    let d = (to - from + PI) % TAU;
    if (d < 0) d += TAU;
    return d - PI;
  }

  function cancelGlide() {
    glideActive = false;
  }

  function place(v) {
    cancelGlide();
    writeView(v.target, v.az * DEG, v.el * DEG, v.dist);
    controls.update();
  }

  function glide(v, seconds = 1.2) {
    if (!(seconds > 0)) {
      place(v);
      return;
    }
    glideFromTarget.copy(controls.target);
    glideToTarget.copy(v.target);
    tmpOffset.copy(camera.position).sub(controls.target);
    let fd = tmpOffset.length();
    if (fd > 1e-9) {
      tmpOffset.multiplyScalar(1 / fd);
    } else {
      fd = 1e-6;
      tmpOffset.set(1, 0, 0);
    }
    const fromAz = Math.atan2(tmpOffset.z, tmpOffset.x);
    const fromEl = Math.atan2(tmpOffset.y, Math.sqrt(tmpOffset.x * tmpOffset.x + tmpOffset.z * tmpOffset.z));
    gFromAz = fromAz;
    gAzDelta = shortestAngle(fromAz, v.az * DEG);
    gFromEl = fromEl;
    gToEl = clampEl(v.el * DEG);
    gFromLog = Math.log(Math.max(fd, 1e-6));
    gToLog = Math.log(Math.max(clamp(v.dist, controls.minDistance, controls.maxDistance), 1e-6));
    glideDur = seconds;
    glideT = 0;
    glideActive = true;
  }

  function stepGlide(dt) {
    glideT += dt;
    const t = glideT >= glideDur ? 1 : glideT / glideDur;
    const e = smooth(0, 1, t);
    controls.target.lerpVectors(glideFromTarget, glideToTarget, e);
    const az = gFromAz + gAzDelta * e;
    const el = lerp(gFromEl, gToEl, e);
    const dist = Math.exp(lerp(gFromLog, gToLog, e));
    writeView(controls.target, az, el, dist);
    if (t >= 1) glideActive = false;
  }

  function glideTo(box, az, el, seconds = 1.2, pad = 1.08) {
    box.getCenter(glideToTarget);
    const dist = fitDistance(box, az, el, pad);
    glide({ target: glideToTarget, az, el, dist }, seconds);
  }

  function follow(ratio, dx, dy, dz) {
    const r = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
    followOffset.set(dx || 0, dy || 0, dz || 0);
    const lr = Math.log(r);
    if (glideActive) {
      glideFromTarget.add(followOffset);
      glideToTarget.add(followOffset);
      gFromLog += lr;
      gToLog += lr;
      const lo = Math.log(controls.minDistance);
      const hi = Math.log(controls.maxDistance);
      if (gToLog < lo) gToLog = lo;
      else if (gToLog > hi) gToLog = hi;
    } else {
      controls.target.add(followOffset);
      camera.position.add(followOffset);
      tmpOffset.copy(camera.position).sub(controls.target);
      const len = tmpOffset.length();
      const dc = clamp(len * r, controls.minDistance, controls.maxDistance);
      if (len > 1e-9) {
        tmpOffset.multiplyScalar(dc / len);
        camera.position.copy(controls.target).add(tmpOffset);
      }
    }
  }

  function cam() {
    camState.target.copy(controls.target);
    tmpOffset.copy(camera.position).sub(controls.target);
    const d = tmpOffset.length();
    camState.dist = d;
    if (d > 1e-9) {
      const inv = 1 / d;
      const x = tmpOffset.x * inv;
      const y = tmpOffset.y * inv;
      const z = tmpOffset.z * inv;
      camState.az = Math.atan2(z, x) / DEG;
      camState.el = Math.atan2(y, Math.sqrt(x * x + z * z)) / DEG;
    } else {
      camState.az = 0;
      camState.el = 0;
    }
    return camState;
  }

  function stepOrbit(dt) {
    const delta = 6 * DEG * dt;
    tmpOffset.copy(camera.position).sub(controls.target);
    tmpOffset.applyAxisAngle(AXIS_Y, -delta); // increase azimuth: +X toward +Z
    camera.position.copy(controls.target).add(tmpOffset);
  }

  function update(dt) {
    if (dt > 0) {
      if (glideActive) {
        stepGlide(dt);
      } else {
        if (dragging) orbitPause = 1.5;
        else orbitPause = Math.max(0, orbitPause - dt);
        if (api.orbit && !dragging && orbitPause <= 0) stepOrbit(dt);
      }
      stepInsets(dt);
    }
    if (!glideActive) controls.update(dt);
  }

  function render() {
    renderer.render(scene, camera);
  }

  function project(v, out) {
    camera.updateMatrixWorld(true);
    tmpView.copy(v).applyMatrix4(camera.matrixWorldInverse);
    const depth = -tmpView.z;
    out.behind = depth <= 0;
    out.depth = depth;
    tmpProj.copy(v).project(camera);
    out.x = (tmpProj.x * 0.5 + 0.5) * cssW;
    out.y = (0.5 - tmpProj.y * 0.5) * cssH;
    return out;
  }

  function setShadowsEnabled(on) {
    if (renderer.shadowMap.enabled === on && key.castShadow === on) return;
    renderer.shadowMap.enabled = on;
    key.castShadow = on;
    scene.traverse((o) => {
      if (!o.isMesh) return;
      const m = o.material;
      if (Array.isArray(m)) {
        for (let i = 0; i < m.length; i++) m[i].needsUpdate = true;
      } else if (m) {
        m.needsUpdate = true;
      }
    });
  }

  function applyAdaptation() {
    renderer.setPixelRatio(currentPixelRatio());
    setShadowsEnabled(adaptLevel < ADAPT_STEPS.length - 1);
  }

  function adapt(ms) {
    if (record) return;
    if (!Number.isFinite(ms) || ms <= 0) return;
    avgMs += (ms - avgMs) * 0.1;
    if (avgMs > 22) {
      highMs += ms;
      lowMs = 0;
      if (highMs >= 1200 && adaptLevel < ADAPT_STEPS.length - 1) {
        adaptLevel++;
        highMs = 0;
        applyAdaptation();
      }
    } else if (avgMs < 12) {
      lowMs += ms;
      highMs = 0;
      if (lowMs >= 4000 && adaptLevel > 0 && raiseCount < 2) {
        adaptLevel--;
        raiseCount++;
        lowMs = 0;
        applyAdaptation();
      }
    } else {
      highMs = 0;
      lowMs = 0;
    }
  }

  controls.addEventListener('start', () => {
    dragging = true;
    cancelGlide();
    orbitPause = 1.5;
  });
  controls.addEventListener('end', () => {
    dragging = false;
    orbitPause = 1.5;
  });

  if (!record && typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(resize);
    ro.observe(host);
  }

  resize();
  controls.target.set(0, 0.55, 0);
  writeView(controls.target, -34, 18, 7.2);
  controls.update();

  const api = {
    renderer,
    scene,
    root,
    sprungRoot,
    camera,
    controls,
    setGround,
    setInsets,
    fitDistance,
    glide,
    glideTo,
    place,
    cam,
    get gliding() {
      return glideActive;
    },
    orbit: false,
    update,
    render,
    resize,
    adapt,
    setSize,
    project,
    follow,
  };
  return api;
}
