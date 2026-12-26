import * as THREE from 'three';
import { createInk } from './ink.js';
import { INK } from './materials.js';
import { buildWorld } from './world.js';
import { buildFuselage } from './fuselage.js';
import { buildWing } from './wing.js';
import { buildTail } from './tail.js';
import { buildEngines } from './engines.js';
import { buildGear } from './gear.js';
import { buildAirflow } from './airflow.js';
import { buildPressure } from './pressure.js';
import { buildForces } from './forces.js';

const DEG = Math.PI / 180;
const DEFAULT_AZ = 36 * DEG;
const DEFAULT_EL = 13 * DEG;
const TARGET = new THREE.Vector3(-1.2, -0.4, 0);
const DEFAULT_DIR = new THREE.Vector3(
  Math.sin(DEFAULT_AZ) * Math.cos(DEFAULT_EL),
  Math.sin(DEFAULT_EL),
  -Math.cos(DEFAULT_AZ) * Math.cos(DEFAULT_EL),
);

const FIT_POINTS = [
  new THREE.Vector3(17.0, -0.5, 0),
  new THREE.Vector3(-20.6, 1.1, 0),
  new THREE.Vector3(-18.6, 7.8, 0),
  new THREE.Vector3(-4.6, 2.3, 17.2),
  new THREE.Vector3(-4.6, 2.3, -17.2),
  new THREE.Vector3(-1.6, -3.9, 4),
  new THREE.Vector3(-1.6, -3.9, -4),
  new THREE.Vector3(11.4, -3.9, 0),
  new THREE.Vector3(0, 13.5, 0),
  new THREE.Vector3(0, -13.5, 0),
];

const VIEWS = {
  default: { az: 36, el: 13, zoom: 1, target: [-1.2, -0.4, 0] },
  side: { az: 0, el: 4, zoom: 1, target: [-1.2, -0.4, 0] },
  front: { az: 78, el: 8, zoom: 1, target: [-1.2, -0.4, 0] },
  top: { az: 35, el: 62, zoom: 1, target: [-1.2, -0.4, 0] },
  rear: { az: 150, el: 14, zoom: 1, target: [-1.2, -0.4, 0] },
  wing: { az: 62, el: 20, zoom: 0.62, target: [-2, 0, -9] },
  engine: { az: 55, el: 6, zoom: 0.45, target: [3, -1.5, -5.75] },
};

function buildCutLine() {
  const group = new THREE.Group();
  const positions = new Float32Array([
    -7.4, 2.36, -9, 3.2, 2.36, -9,
    -7.4, 2.02, -9, -7.4, 2.70, -9,
    3.2, 2.02, -9, 3.2, 2.70, -9,
  ]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.LineBasicMaterial({
    color: INK,
    transparent: true,
    opacity: 0.65,
    depthTest: false,
    depthWrite: false,
  });
  const lines = new THREE.LineSegments(geometry, material);
  lines.renderOrder = 5;
  group.add(lines);
  group.visible = false;
  return {
    group,
    update(s) {
      group.visible = !!(s.show && s.show.section);
    },
  };
}

export function createStage(canvas, holder) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: false,
    premultipliedAlpha: true,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setClearAlpha(0);
  renderer.autoClear = true;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(24, 1, 1, 1400);
  const ink = createInk(renderer);

  const parts = [];
  const anchors = {};
  const tags = [];

  function addPart(name, factory, parent) {
    try {
      const part = factory();
      if (!part || !part.group) throw new Error('part has no group');
      parent.add(part.group);
      parts.push(part);
      if (part.anchors) Object.assign(anchors, part.anchors);
      if (Array.isArray(part.tags)) {
        for (const tag of part.tags) tags.push(tag);
      }
      return part;
    } catch (err) {
      console.error('Could not build ' + name, err);
      return null;
    }
  }

  const worldPart = addPart('world', buildWorld, scene);
  const body = new THREE.Group();
  body.rotation.order = 'ZXY';
  scene.add(body);

  addPart('fuselage', buildFuselage, body);
  const wing = addPart('wing', buildWing, body);
  addPart('tail', buildTail, body);
  addPart('engines', buildEngines, body);
  addPart('gear', buildGear, body);
  const airflowPart = addPart('airflow', buildAirflow, body);
  if (wing) addPart('pressure', () => buildPressure(wing.skins), body);
  addPart('cut line', buildCutLine, body);
  addPart('forces', buildForces, scene);
  body.updateMatrixWorld(true);

  let W = 1;
  let H = 1;
  let baseDist = 80;
  let fitBoxCss = { left: 0, right: 0, top: 0, bottom: 0 };
  let az = DEFAULT_AZ;
  let el = DEFAULT_EL;
  let targetAz = az;
  let targetEl = el;
  let zoom = 1;
  let targetZoom = 1;
  let orbitWeight = 0;
  let tween = null;
  let inertiaAz = 0;
  let inertiaEl = 0;
  let viewVersion = 0;
  let lastVerAz = az;
  let lastVerEl = el;
  let lastVerZoom = zoom;
  const lastVerTarget = TARGET.clone();
  const camTarget = TARGET.clone();

  let inset = 0;
  let insetTarget = 0;
  let insetFrom = 0;
  let insetT = 0;
  let insetAnim = false;

  let qLevel = 2;
  const params = new URLSearchParams(location.search);
  const record = params.has('record');
  let ssParam = null;
  if (params.has('ss')) {
    const v = parseFloat(params.get('ss'));
    if (isFinite(v) && v > 0) ssParam = v;
  }

  const pointers = new Map();
  let drag = null;
  let pinch = null;
  let lastTapTime = 0;
  let lastTapX = 0;
  let lastTapY = 0;
  let lastDbl = 0;

  function baseRatio() {
    return Math.min(2, Math.max(1.5, window.devicePixelRatio || 1));
  }

  function applyPixelRatio() {
    let r;
    if (ssParam !== null) r = ssParam;
    else if (qLevel === 2) r = baseRatio();
    else if (qLevel === 1) r = Math.min(baseRatio(), 1.25);
    else r = 1;
    renderer.setPixelRatio(r);
    return r;
  }

  const fitTmp = new THREE.Vector3();

  function fit() {
    const side = W >= 640 ? 132 : 14;
    const ins = Math.max(0, Math.min(inset, Math.max(0, H - 24)));
    const top = 12;
    const bottom = 12 + ins;
    const availW = Math.max(1, W - 2 * side);
    const availH = Math.max(1, H - top - bottom);

    camera.clearViewOffset();
    camera.aspect = W / H;
    camera.updateProjectionMatrix();

    const fits = (d) => {
      camera.position.copy(TARGET).addScaledVector(DEFAULT_DIR, d);
      camera.lookAt(TARGET);
      camera.updateMatrixWorld();
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const c of FIT_POINTS) {
        fitTmp.copy(c).project(camera);
        if (fitTmp.x < minX) minX = fitTmp.x;
        if (fitTmp.x > maxX) maxX = fitTmp.x;
        if (fitTmp.y < minY) minY = fitTmp.y;
        if (fitTmp.y > maxY) maxY = fitTmp.y;
      }
      return (maxX - minX) / 2 <= availW / W && (maxY - minY) / 2 <= availH / H;
    };

    let lo = 1;
    let hi = 1000;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    baseDist = hi;

    camera.position.copy(TARGET).addScaledVector(DEFAULT_DIR, baseDist);
    camera.lookAt(TARGET);
    camera.updateMatrixWorld();
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const c of FIT_POINTS) {
      fitTmp.copy(c).project(camera);
      if (fitTmp.x < minX) minX = fitTmp.x;
      if (fitTmp.x > maxX) maxX = fitTmp.x;
      if (fitTmp.y < minY) minY = fitTmp.y;
      if (fitTmp.y > maxY) maxY = fitTmp.y;
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const desiredY = (bottom - top) / H;
    camera.setViewOffset(W, H, cx * W / 2, (desiredY - cy) * H / 2, W, H);
    camera.updateProjectionMatrix();

    minX = Infinity;
    maxX = -Infinity;
    minY = Infinity;
    maxY = -Infinity;
    for (const c of FIT_POINTS) {
      fitTmp.copy(c).project(camera);
      const px = (fitTmp.x * 0.5 + 0.5) * W;
      const py = (-fitTmp.y * 0.5 + 0.5) * H;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    fitBoxCss = { left: minX, right: maxX, top: minY, bottom: maxY };
  }

  function resize() {
    W = Math.max(1, holder.clientWidth);
    H = Math.max(1, holder.clientHeight);
    const maxInset = Math.max(0, H - 24);
    if (insetTarget > maxInset) {
      insetTarget = maxInset;
      inset = Math.min(inset, maxInset);
      insetAnim = false;
    }
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    fit();
    applyPixelRatio();
    renderer.setSize(W, H, false);
    const pr = renderer.getPixelRatio();
    ink.setSize(W, H, pr);
    syncView();
    viewVersion++;
  }

  function syncView() {
    const pr = renderer.getPixelRatio();
    const scale = W < 640 ? 0.7 : 1;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p && typeof p.setView === 'function') p.setView(W, H, pr, scale);
    }
  }

  function setInset(px) {
    const value = Number(px);
    const maxInset = Math.max(0, H - 24);
    const v = Math.max(0, Math.min(Number.isFinite(value) ? value : 0, maxInset));
    if (Math.abs(v - insetTarget) < 0.001) return;
    insetFrom = inset;
    insetTarget = v;
    insetT = 0;
    insetAnim = true;
  }

  const dirTmp = new THREE.Vector3();

  function update(s) {
    const rdt = Math.max(0, Math.min(0.1, s.rdt || 0));

    if (insetAnim && rdt > 0) {
      insetT += rdt;
      const u = Math.min(1, insetT / 0.5);
      const e = u * u * (3 - 2 * u);
      inset = insetFrom + (insetTarget - insetFrom) * e;
      fit();
      viewVersion++;
      if (u >= 1) {
        inset = insetTarget;
        insetAnim = false;
      }
    }

    if (s.show && s.show.orbit && !drag) {
      orbitWeight += (1 - orbitWeight) * (1 - Math.exp(-rdt / 0.28));
      targetAz += 7 * DEG * orbitWeight * rdt;
    } else {
      orbitWeight += (0 - orbitWeight) * (1 - Math.exp(-rdt / 0.28));
    }

    if (tween) {
      tween.t += rdt;
      const u = Math.min(1, tween.t / tween.dur);
      const e = u * u * (3 - 2 * u);
      targetAz = tween.fromAz + (tween.toAz - tween.fromAz) * e;
      targetEl = tween.fromEl + (tween.toEl - tween.fromEl) * e;
      targetZoom = tween.fromZoom + (tween.toZoom - tween.fromZoom) * e;
      camTarget.lerpVectors(tween.fromTarget, tween.toTarget, e);
      if (u >= 1) tween = null;
    }

    if (!drag && !tween) {
      targetAz += inertiaAz * rdt;
      targetEl += inertiaEl * rdt;
      const damp = Math.exp(-rdt / 0.25);
      inertiaAz *= damp;
      inertiaEl *= damp;
    }

    const h = Number.isFinite(s.h) ? s.h : 0;
    const hu = Math.max(0, Math.min(1, (h - 20) / 130));
    const he = hu * hu * (3 - 2 * hu);
    const minEl = (3 - 28 * he) * DEG;
    targetEl = Math.max(minEl, Math.min(80 * DEG, targetEl));

    const k = 1 - Math.exp(-rdt / 0.09);
    az += (targetAz - az) * k;
    el += (targetEl - el) * k;
    el = Math.max(minEl, Math.min(80 * DEG, el));
    zoom += (targetZoom - zoom) * (1 - Math.exp(-rdt / 0.12));

    dirTmp.set(
      Math.sin(az) * Math.cos(el),
      Math.sin(el),
      -Math.cos(az) * Math.cos(el),
    );
    camera.position.copy(camTarget).addScaledVector(dirTmp, baseDist * zoom);
    camera.lookAt(camTarget);
    camera.updateMatrixWorld();

    const targetMoved = camTarget.distanceToSquared(lastVerTarget) > 1e-8;
    if (
      Math.abs(az - lastVerAz) > 0.01 * DEG ||
      Math.abs(el - lastVerEl) > 0.01 * DEG ||
      Math.abs(zoom - lastVerZoom) > 0.0001 ||
      targetMoved
    ) {
      viewVersion++;
      lastVerAz = az;
      lastVerEl = el;
      lastVerZoom = zoom;
      lastVerTarget.copy(camTarget);
    }

    body.rotation.z = s.theta;
    body.rotation.x = s.phi;
    body.updateMatrixWorld(true);
    for (const p of parts) {
      if (p.update) p.update(s);
    }
    syncView();
  }

  function render() {
    ink.render(scene, camera);
  }

  const projTmp = new THREE.Vector3();
  function project(v, out) {
    projTmp.copy(v).project(camera);
    out.x = (projTmp.x * 0.5 + 0.5) * W;
    out.y = (-projTmp.y * 0.5 + 0.5) * H;
    out.z = projTmp.z;
    return out;
  }

  function bodyToWorld(v, out) {
    out.copy(v).applyMatrix4(body.matrixWorld);
    return out;
  }

  function azimuth() {
    return az * 180 / Math.PI;
  }

  function setView(name, seconds) {
    const v = VIEWS[name] || VIEWS.default;
    const toAz = v.az * DEG;
    const toEl = Math.max(-25 * DEG, Math.min(80 * DEG, v.el * DEG));
    const fromAz = targetAz;
    let delta = (toAz - fromAz) % (2 * Math.PI);
    if (delta > Math.PI) delta -= 2 * Math.PI;
    if (delta < -Math.PI) delta += 2 * Math.PI;
    const toAzAdj = fromAz + delta;
    const dur = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
    const toZoom = Math.max(0.35, Math.min(1.8, v.zoom === undefined ? 1 : v.zoom));
    const t = v.target || [-1.2, -0.4, 0];
    const toTarget = new THREE.Vector3(t[0], t[1], t[2]);

    if (dur <= 0.001) {
      targetAz = toAzAdj;
      targetEl = toEl;
      targetZoom = toZoom;
      camTarget.copy(toTarget);
      tween = null;
    } else {
      tween = {
        t: 0,
        dur,
        fromAz,
        toAz: toAzAdj,
        fromEl: targetEl,
        toEl,
        fromZoom: targetZoom,
        toZoom,
        fromTarget: camTarget.clone(),
        toTarget,
      };
    }
    inertiaAz = 0;
    inertiaEl = 0;
  }

  function quality(level) {
    qLevel = Math.max(0, Math.min(2, level));
    applyPixelRatio();
    if (W > 0 && H > 0) renderer.setSize(W, H, false);
    const pr = renderer.getPixelRatio();
    ink.setSize(W, H, pr);
    syncView();
  }

  function setQualityParts(level) {
    if (worldPart) {
      if (worldPart.setQuality) worldPart.setQuality(level);
      else if (worldPart.group && worldPart.group.setQuality) worldPart.group.setQuality(level);
    }
    if (airflowPart) {
      if (airflowPart.setQuality) airflowPart.setQuality(level);
      else if (airflowPart.group && airflowPart.group.setQuality) airflowPart.group.setQuality(level);
    }
  }

  function onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    holder.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const pts = [...pointers.values()];
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      pinch = { d0: Math.max(1, d), z0: targetZoom };
      drag = null;
    } else if (pointers.size === 1) {
      drag = {
        id: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        startTime: performance.now(),
        lastTime: performance.now(),
        moved: 0,
        velAz: 0,
        velEl: 0,
        touch: e.pointerType === 'touch',
        orbitBegun: e.pointerType !== 'touch',
      };
    }
  }

  function onPointerMove(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size >= 2) {
      const pts = [...pointers.values()];
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (d > 0) targetZoom = Math.max(0.35, Math.min(1.8, pinch.z0 * pinch.d0 / d));
      return;
    }
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.lastX;
    const dy = e.clientY - drag.lastY;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    if (drag.touch && !drag.orbitBegun) {
      if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 4) {
        drag.orbitBegun = true;
      } else {
        drag.lastX = e.clientX;
        drag.lastY = e.clientY;
        return;
      }
    }
    if (!drag.orbitBegun) return;
    const now = performance.now();
    const dtm = Math.max(1, now - drag.lastTime) / 1000;
    const dAz = -dx * 0.35 * DEG;
    const dEl = dy * 0.25 * DEG;
    targetAz += dAz;
    targetEl = Math.max(-25 * DEG, Math.min(80 * DEG, targetEl + dEl));
    const vAz = Math.max(-3000, Math.min(3000, dAz / dtm));
    const vEl = Math.max(-3000, Math.min(3000, dEl / dtm));
    drag.velAz = drag.velAz * 0.7 + vAz * 0.3;
    drag.velEl = drag.velEl * 0.7 + vEl * 0.3;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    drag.lastTime = now;
    if (drag.moved > 5) holder.classList.add('touched');
    tween = null;
  }

  function handleTap(clientX, clientY, now) {
    if (now - lastTapTime < 320 && Math.hypot(clientX - lastTapX, clientY - lastTapY) < 30) {
      setView('default', 0.8);
      lastTapTime = 0;
    } else {
      lastTapTime = now;
      lastTapX = clientX;
      lastTapY = clientY;
    }
  }

  function onPointerUp(e) {
    pointers.delete(e.pointerId);
    if (pinch && pointers.size < 2) pinch = null;
    if (drag && e.pointerId === drag.id) {
      const now = performance.now();
      const dur = now - drag.startTime;
      if (e.type === 'pointerup' && drag.moved < 5 && dur < 300 && !pinch) {
        handleTap(e.clientX, e.clientY, now);
      } else if (drag.orbitBegun) {
        inertiaAz = record ? 0 : drag.velAz;
        inertiaEl = record ? 0 : drag.velEl;
      }
      drag = null;
    }
  }

  function onDblClick(e) {
    e.preventDefault();
    const now = performance.now();
    if (now - lastDbl < 500) return;
    lastDbl = now;
    setView('default', 0.8);
  }

  function onWheel(e) {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * 0.0015);
    targetZoom = Math.max(0.35, Math.min(1.8, targetZoom * factor));
  }

  holder.addEventListener('pointerdown', onPointerDown);
  holder.addEventListener('pointermove', onPointerMove);
  holder.addEventListener('pointerup', onPointerUp);
  holder.addEventListener('pointercancel', onPointerUp);
  holder.addEventListener('dblclick', onDblClick);
  holder.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());

  resize();

  return {
    renderer,
    scene,
    camera,
    parts,
    anchors,
    body,
    tags,
    world: worldPart,
    resize,
    update,
    render,
    project,
    bodyToWorld,
    setView,
    azimuth,
    quality,
    setQualityParts,
    setInset,
    get inset() {
      return inset;
    },
    fitBox: () => ({ left: fitBoxCss.left, right: fitBoxCss.right, top: fitBoxCss.top, bottom: fitBoxCss.bottom }),
    get viewVersion() {
      return viewVersion;
    },
  };
}
