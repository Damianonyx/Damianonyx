import './materials.js';
import * as THREE from 'three';
import { CYL, DEG } from './cycle.js';
import { createInk } from './ink.js';
import { buildCrank } from './crank.js';
import { buildBottom } from './bottom.js';
import { buildTop } from './top.js';
import { buildBelt } from './belt.js';
import { buildManifolds } from './manifolds.js';
import { buildCasing } from './casing.js';
import { buildGas } from './gas.js';

const TARGET = new THREE.Vector3(0.55, 3.6, 0);
const DEFAULT_AZ = -34 * DEG;
const DEFAULT_EL = 15 * DEG;
const FIT_POINTS = [
  new THREE.Vector3(-6.9, -1.6, 0),
  new THREE.Vector3(-6.6, 9.1, 1.6),
  new THREE.Vector3(-6.6, 9.1, -1.6),
  new THREE.Vector3(-6.9, 7.75, 2.9),
  new THREE.Vector3(-6.9, 7.75, -2.9),
  new THREE.Vector3(-4.9, 10.1, -3.6),
  new THREE.Vector3(6.8, 10.2, -3.6),
  new THREE.Vector3(6.8, 8.4, -3.6),
  new THREE.Vector3(5.8, 8.75, 1.5),
  new THREE.Vector3(7.0, 2.4, 0),
  new THREE.Vector3(7.0, -2.4, 0),
  new THREE.Vector3(7.0, 0, 2.75),
  new THREE.Vector3(7.0, 0, -2.75),
  new THREE.Vector3(-4.6, -2.9, 2.62),
  new THREE.Vector3(8.9, -2.95, 2.62),
  new THREE.Vector3(8.9, -2.05, 2.62),
  new THREE.Vector3(-5.75, -1.95, 1.1),
];
const VIEWS = {
  default: { az: -34, el: 15 },
  belt: { az: -82, el: 10 },
  exhaust: { az: 15, el: 10 },
  top: { az: -20, el: 62 },
};

export function createStage(canvas, holder) {
  const renderer = new THREE.WebGLRenderer({
    canvas, alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setClearAlpha(0);
  renderer.autoClear = true;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(24, 1, 0.1, 500);
  const ink = createInk(renderer);

  const parts = [];
  const anchors = {};
  function add(part) {
    scene.add(part.group);
    parts.push(part);
    if (part.anchors) Object.assign(anchors, part.anchors);
  }

  add(buildCrank());
  add(buildBottom());
  add(buildTop());
  add(buildBelt());
  const manifolds = buildManifolds();
  add(manifolds);
  const casing = buildCasing();
  add(casing);
  const gas = buildGas(manifolds.paths);
  add(gas);

  let W = 1, H = 1;
  let baseDist = 40;
  let fitBoxCss = { left: 0, right: 0, top: 0, bottom: 0 };
  let az = DEFAULT_AZ, el = DEFAULT_EL;
  let targetAz = az, targetEl = el;
  let zoom = 1, targetZoom = 1;
  let orbitWeight = 0;
  let tween = null;
  let inertiaAz = 0, inertiaEl = 0;
  let viewVersion = 0;
  let lastVerAz = az, lastVerEl = el;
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
  let lastTapTime = 0, lastTapX = 0, lastTapY = 0;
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
  }

  const fitTmp = new THREE.Vector3();
  function fit() {
    const side = W >= 640 ? 150 : 22;
    const safeX = Math.max(0.05, 1 - (2 * side) / W);
    const safeY = Math.max(0.05, (H - 34) / H);
    camera.clearViewOffset();
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    const dir = new THREE.Vector3(
      Math.sin(DEFAULT_AZ) * Math.cos(DEFAULT_EL),
      Math.sin(DEFAULT_EL),
      Math.cos(DEFAULT_AZ) * Math.cos(DEFAULT_EL),
    );
    let lo = 1, hi = 400;
    const fits = (d) => {
      camera.position.copy(TARGET).addScaledVector(dir, d);
      camera.lookAt(TARGET);
      camera.updateMatrixWorld();
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const c of FIT_POINTS) {
        fitTmp.copy(c).project(camera);
        if (fitTmp.x < minX) minX = fitTmp.x;
        if (fitTmp.x > maxX) maxX = fitTmp.x;
        if (fitTmp.y < minY) minY = fitTmp.y;
        if (fitTmp.y > maxY) maxY = fitTmp.y;
      }
      return (maxX - minX) / 2 <= safeX && (maxY - minY) / 2 <= safeY;
    };
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid; else lo = mid;
    }
    baseDist = hi;
    camera.position.copy(TARGET).addScaledVector(dir, baseDist);
    camera.lookAt(TARGET);
    camera.updateMatrixWorld();
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const c of FIT_POINTS) {
      fitTmp.copy(c).project(camera);
      if (fitTmp.x < minX) minX = fitTmp.x;
      if (fitTmp.x > maxX) maxX = fitTmp.x;
      if (fitTmp.y < minY) minY = fitTmp.y;
      if (fitTmp.y > maxY) maxY = fitTmp.y;
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    camera.setViewOffset(W, H, cx * W / 2, -cy * H / 2, W, H);

    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const c of FIT_POINTS) {
      fitTmp.copy(c).project(camera);
      const px = (fitTmp.x * 0.5 + 0.5) * W;
      const py = (-fitTmp.y * 0.5 + 0.5) * H;
      if (px < left) left = px;
      if (px > right) right = px;
      if (py < top) top = py;
      if (py > bottom) bottom = py;
    }
    fitBoxCss = { left, right, top, bottom };
  }

  function resize() {
    W = Math.max(1, holder.clientWidth);
    H = Math.max(1, holder.clientHeight);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    fit();
    applyPixelRatio();
    renderer.setSize(W, H, false);
    const pr = renderer.getPixelRatio();
    ink.setSize(W, H, pr);
    if (casing.setSize) casing.setSize(W, H, pr);
    if (gas.setSize) gas.setSize(W, H, pr);
    viewVersion++;
  }

  const dirTmp = new THREE.Vector3();
  function update(s) {
    const dt = Math.min(Math.max(s.dt || 0, 0), 0.1);
    if (s.show && s.show.orbit && !drag) {
      orbitWeight += (1 - orbitWeight) * (1 - Math.exp(-dt / 0.28));
      targetAz += 9 * DEG * orbitWeight * dt;
    } else {
      orbitWeight += (0 - orbitWeight) * (1 - Math.exp(-dt / 0.28));
    }
    if (tween) {
      tween.t += dt;
      const u = Math.min(1, tween.t / tween.dur);
      const e = u * u * (3 - 2 * u);
      targetAz = tween.fromAz + (tween.toAz - tween.fromAz) * e;
      targetEl = tween.fromEl + (tween.toEl - tween.fromEl) * e;
      if (u >= 1) tween = null;
    }
    if (!drag && !tween) {
      targetAz += inertiaAz * dt;
      targetEl += inertiaEl * dt;
      const damp = Math.exp(-dt / 0.25);
      inertiaAz *= damp;
      inertiaEl *= damp;
    }
    targetEl = Math.max(-8 * DEG, Math.min(62 * DEG, targetEl));
    const k = 1 - Math.exp(-dt / 0.09);
    az += (targetAz - az) * k;
    el += (targetEl - el) * k;
    zoom += (targetZoom - zoom) * (1 - Math.exp(-dt / 0.12));
    dirTmp.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    camera.position.copy(TARGET).addScaledVector(dirTmp, baseDist * zoom);
    camera.lookAt(TARGET);
    camera.updateMatrixWorld();
    if (Math.abs(az - lastVerAz) > 0.01 * DEG || Math.abs(el - lastVerEl) > 0.01 * DEG) {
      viewVersion++;
      lastVerAz = az;
      lastVerEl = el;
    }
    for (const p of parts) p.update(s);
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

  const pickTmp = new THREE.Vector3();
  const pickOut = { x: 0, y: 0, z: 0 };
  function pickCylinder(clientX, clientY) {
    const rect = holder.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    let best = -1, bestD = Infinity;
    for (let i = 0; i < CYL.length; i++) {
      for (const y of [4.2, 2.9]) {
        pickTmp.set(CYL[i].x, y, 0.9);
        project(pickTmp, pickOut);
        const d = Math.hypot(pickOut.x - px, pickOut.y - py);
        if (d < bestD) { bestD = d; best = i; }
      }
    }
    return bestD <= 0.055 * W ? best : -1;
  }

  function azimuth() {
    return az * 180 / Math.PI;
  }

  function setView(name, seconds) {
    const v = VIEWS[name] || VIEWS.default;
    const toAz = v.az * DEG;
    const toEl = Math.max(-8 * DEG, Math.min(62 * DEG, v.el * DEG));
    const fromAz = targetAz;
    let delta = (toAz - fromAz) % (2 * Math.PI);
    if (delta > Math.PI) delta -= 2 * Math.PI;
    if (delta < -Math.PI) delta += 2 * Math.PI;
    const toAzAdj = fromAz + delta;
    const dur = Math.max(0, seconds || 0);
    if (dur <= 0.001) {
      targetAz = toAzAdj;
      targetEl = toEl;
      tween = null;
    } else {
      tween = { t: 0, dur, fromAz, toAz: toAzAdj, fromEl: targetEl, toEl };
    }
    inertiaAz = 0;
    inertiaEl = 0;
    if (name === 'default') targetZoom = 1;
  }

  function quality(level) {
    qLevel = Math.max(0, Math.min(2, level));
    applyPixelRatio();
    if (W > 0 && H > 0) renderer.setSize(W, H, false);
    const pr = renderer.getPixelRatio();
    ink.setSize(W, H, pr);
    if (casing.setSize) casing.setSize(W, H, pr);
    if (gas.setSize) gas.setSize(W, H, pr);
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
        startX: e.clientX, startY: e.clientY,
        lastX: e.clientX, lastY: e.clientY,
        startTime: performance.now(),
        lastTime: performance.now(),
        moved: 0,
        velAz: 0, velEl: 0,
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
      if (d > 0) targetZoom = Math.max(0.55, Math.min(1.5, pinch.z0 * pinch.d0 / d));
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
    targetEl = Math.max(-8 * DEG, Math.min(62 * DEG, targetEl + dEl));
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
    const idx = pickCylinder(clientX, clientY);
    if (idx >= 0) holder.dispatchEvent(new CustomEvent('pickcylinder', { detail: { index: idx } }));
    if (now - lastTapTime < 320 && Math.hypot(clientX - lastTapX, clientY - lastTapY) < 30) {
      setView('default', 0.8);
      targetZoom = 1;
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
    targetZoom = 1;
  }

  function onWheel(e) {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * 0.0015);
    targetZoom = Math.max(0.55, Math.min(1.5, targetZoom * factor));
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
    renderer, scene, camera, parts, anchors,
    resize, update, render, project, setView, pickCylinder, azimuth, quality,
    fitBox: () => ({ left: fitBoxCss.left, right: fitBoxCss.right, top: fitBoxCss.top, bottom: fitBoxCss.bottom }),
    get viewVersion() { return viewVersion; },
  };
}
