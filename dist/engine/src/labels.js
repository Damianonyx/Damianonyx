import * as THREE from 'three';
import { CYL } from './cycle.js';

const PARTS = [
  { n: 1, name: 'Timing belt', anchor: 'belt' },
  { n: 2, name: 'Intake camshaft', anchor: 'camIntake' },
  { n: 3, name: 'Exhaust camshaft', anchor: 'camExhaust' },
  { n: 4, name: 'Valve and spring', anchor: 'valve' },
  { n: 5, name: 'Spark plug', anchor: 'plug' },
  { n: 6, name: 'Intake manifold', anchor: 'intake' },
  { n: 7, name: 'Throttle', anchor: 'throttle' },
  { n: 8, name: 'Piston', anchor: 'piston' },
  { n: 9, name: 'Connecting rod', anchor: 'rod' },
  { n: 10, name: 'Crankshaft', anchor: 'crankshaft' },
  { n: 11, name: 'Exhaust manifold', anchor: 'exhaust' },
  { n: 12, name: 'Flywheel', anchor: 'flywheel' },
  { n: 13, name: 'Casing', anchor: 'casing' },
];

const NS = 'http://www.w3.org/2000/svg';
const FADE_OUT = 0.12;
const FADE_IN = 0.18;

function round1(v) {
  return Math.round(v * 10) / 10;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function segmentsCross(ax, ay, bx, by, cx, cy, dx, dy) {
  const o1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const o2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  const o3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const o4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  const ab = (o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0);
  const cd = (o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0);
  return ab && cd;
}

export function createLabels(stage, dom) {
  const holder = dom.holder;
  const svg = dom.svg;
  const balloons = dom.balloons;
  const key = dom.key;
  const tags = dom.tags;

  let W = 0;
  let H = 0;
  let compact = false;
  let needsAssign = true;
  let lastAssignAz = 1e9;
  let lastAssignEl = 1e9;
  let lastCasing = null;
  let opacity = 1;
  let lastOpacity = -1;

  key.innerHTML = '';
  balloons.innerHTML = '';
  svg.innerHTML = '';

  for (const p of PARTS) {
    const li = document.createElement('li');
    const n = document.createElement('span');
    n.className = 'n';
    n.textContent = String(p.n);
    li.appendChild(n);
    li.appendChild(document.createTextNode(p.name));
    key.appendChild(li);
  }

  const items = PARTS.map((p) => {
    const el = document.createElement('div');
    el.className = 'balloon l';

    const num = document.createElement('span');
    num.className = 'n';
    num.textContent = String(p.n);

    const text = document.createElement('span');
    text.className = 't';
    text.textContent = p.name;

    el.appendChild(num);
    el.appendChild(text);
    balloons.appendChild(el);

    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', 'lead');

    const under = document.createElementNS(NS, 'path');
    under.setAttribute('class', 'under');
    under.setAttribute('fill', 'none');
    under.setAttribute('stroke', '#fdfdfb');
    under.setAttribute('stroke-width', '3');
    under.setAttribute('stroke-linecap', 'round');
    under.setAttribute('stroke-linejoin', 'round');

    const line = document.createElementNS(NS, 'path');
    line.setAttribute('class', 'line');
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', '#16181c');
    line.setAttribute('stroke-width', '1');
    line.setAttribute('stroke-linecap', 'round');
    line.setAttribute('stroke-linejoin', 'round');

    const dot = document.createElementNS(NS, 'circle');
    dot.setAttribute('class', 'dot');
    dot.setAttribute('r', '2.4');
    dot.setAttribute('fill', '#16181c');

    g.appendChild(under);
    g.appendChild(line);
    g.appendChild(dot);
    svg.appendChild(g);

    return {
      p, el, text, g, under, line, dot,
      world: new THREE.Vector3(),
      sx: 0,
      sy: 0,
      col: 'left',
      desiredCol: 'left',
      targetX: 0,
      targetY: 0,
      desiredX: 0,
      desiredY: 0,
      curX: 0,
      curY: 0,
      init: false,
      visible: true,
      shown: true,
      lastShown: null,
      opacity: 1,
      lastOp: '',
      phase: 'idle',
      phaseT: 0,
      fadeFrom: 1,
      lastTransform: '',
      lastPath: '',
      lastDot: '',
      lastSide: '',
    };
  });

  tags.innerHTML = '';
  const tagEls = CYL.map((c, i) => {
    const t = document.createElement('span');
    t.className = 'cyltag';
    t.textContent = String(c.n);
    t.setAttribute('role', 'button');
    t.setAttribute('aria-hidden', 'true');
    t.setAttribute('tabindex', '-1');
    t.dataset.cyl = String(c.n);
    t.addEventListener('pointerdown', (e) => e.stopPropagation());
    t.addEventListener('click', (e) => {
      e.stopPropagation();
      holder.dispatchEvent(new CustomEvent('pickcylinder', { detail: { index: i } }));
    });
    tags.appendChild(t);
    return { el: t, lastX: null, lastY: null, lastOn: null };
  });

  const tmpScreen = { x: 0, y: 0, z: 0 };
  const tmpWorld = new THREE.Vector3();

  function elevation() {
    const cam = stage.camera;
    const dx = cam.position.x - 0.55;
    const dy = cam.position.y - 3.6;
    const dz = cam.position.z;
    const dist = Math.hypot(dx, dy, dz);
    return Math.asin(Math.max(-1, Math.min(1, dy / dist))) * 180 / Math.PI;
  }

  function layout() {
    W = Math.max(1, holder.clientWidth);
    H = Math.max(1, holder.clientHeight);
    compact = W < 640;
    holder.classList.toggle('compact', compact);
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    for (const it of items) it.text.hidden = compact;
    needsAssign = true;
    lastAssignAz = 1e9;
    lastAssignEl = 1e9;
  }

  function evaluate(s) {
    for (const it of items) {
      const a = stage.anchors[it.p.anchor];
      if (!a) {
        it.visible = false;
        continue;
      }
      it.visible = true;
      if (a.isVector3) it.world.copy(a);
      else a(s, it.world);
      stage.project(it.world, tmpScreen);
      it.sx = tmpScreen.x;
      it.sy = tmpScreen.y;
    }
  }

  function spread(arr, x, side) {
    if (arr.length === 0) return;

    const count = arr.length;
    const top = 22;
    const bottom = Math.max(top, H - 30);
    const gap = compact ? 28 : clamp((H - 60) / (count + 1), 40, 64);
    const ys = new Array(count);

    for (let i = 0; i < count; i++) {
      ys[i] = Math.max(top, Math.min(bottom, arr[i].sy));
    }
    for (let i = 1; i < count; i++) {
      ys[i] = Math.max(ys[i], ys[i - 1] + gap);
    }
    for (let i = count - 2; i >= 0; i--) {
      ys[i] = Math.min(ys[i], ys[i + 1] - gap);
    }
    if (ys[0] < top) {
      const shift = top - ys[0];
      for (let i = 0; i < count; i++) ys[i] += shift;
    }
    if (ys[count - 1] > bottom) {
      const shift = ys[count - 1] - bottom;
      for (let i = 0; i < count; i++) ys[i] -= shift;
    }
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i < count; i++) {
        ys[i] = Math.max(top, Math.min(bottom, ys[i]));
      }
      for (let i = 1; i < count; i++) {
        ys[i] = Math.max(ys[i], ys[i - 1] + gap);
      }
      for (let i = count - 2; i >= 0; i--) {
        ys[i] = Math.min(ys[i], ys[i + 1] - gap);
      }
    }

    const order = arr.slice();
    const r = compact ? 11 : 13;
    const h = compact ? 8 : 14;
    const sign = side === 'left' ? 1 : -1;
    const elbowX = x + sign * (r + h);

    for (let pass = 0; pass < 6; pass++) {
      let swapped = false;
      for (let i = 0; i < count - 1; i++) {
        const a = order[i];
        const b = order[i + 1];
        if (segmentsCross(
          elbowX, ys[i], a.sx, a.sy,
          elbowX, ys[i + 1], b.sx, b.sy,
        )) {
          order[i] = b;
          order[i + 1] = a;
          swapped = true;
        }
      }
      if (!swapped) break;
    }

    for (let i = 0; i < count; i++) {
      const it = order[i];
      const y = ys[i];
      it.desiredX = x;
      it.desiredY = y;
      it.desiredCol = side;

      if (!it.init) {
        it.col = side;
        it.curX = x;
        it.curY = y;
        it.targetX = x;
        it.targetY = y;
        it.init = true;
        it.phase = 'idle';
        it.opacity = 1;
      } else if (it.col === side) {
        it.targetX = x;
        it.targetY = y;
        if (it.phase === 'out') {
          it.phase = 'in';
          it.phaseT = 0;
          it.fadeFrom = it.opacity;
        }
      } else if (it.phase !== 'out') {
        it.phase = 'out';
        it.phaseT = 0;
        it.fadeFrom = it.opacity;
      }
    }
  }

  function assign(s) {
    evaluate(s);
    const vis = items.filter((it) => it.visible && !(it.p.anchor === 'casing' && !s.show.casing));
    vis.sort((a, b) => a.sx - b.sx);

    const leftCount = Math.ceil(vis.length / 2);
    const left = vis.slice(0, leftCount);
    const right = vis.slice(leftCount);
    left.sort((a, b) => a.sy - b.sy);
    right.sort((a, b) => a.sy - b.sy);

    let leftX;
    let rightX;
    if (compact) {
      leftX = 17;
      rightX = W - 17;
    } else {
      const box = stage.fitBox();
      leftX = clamp(box.left - 64, 150, 400);
      rightX = clamp(box.right + 64, W - 400, W - 150);
    }
    spread(left, leftX, 'left');
    spread(right, rightX, 'right');

    for (const it of items) {
      const show = it.visible && !(it.p.anchor === 'casing' && !s.show.casing);
      it.shown = show;
      if (it.lastShown !== show) {
        it.lastShown = show;
        it.el.style.display = show ? '' : 'none';
        it.g.setAttribute('display', show ? 'inline' : 'none');
      }
    }

    lastAssignAz = stage.azimuth();
    lastAssignEl = elevation();
    lastCasing = s.show.casing;
    needsAssign = false;
  }

  function update(s, dtArg) {
    if (W === 0) layout();
    const requestedDt = dtArg === undefined ? s.dt : dtArg;
    const dt = Math.max(0, Number.isFinite(requestedDt) ? requestedDt : 0);

    const target = s.show.labels ? 1 : 0;
    if (opacity < target) opacity = Math.min(target, opacity + 6 * dt);
    else if (opacity > target) opacity = Math.max(target, opacity - 6 * dt);

    if (Math.abs(opacity - lastOpacity) > 0.0001) {
      lastOpacity = opacity;
      balloons.style.opacity = String(opacity);
      svg.style.opacity = String(opacity);
      const vis = opacity > 0.001;
      balloons.hidden = !vis;
      svg.setAttribute('visibility', vis ? 'visible' : 'hidden');
    }

    const az = stage.azimuth();
    const el = elevation();
    if (needsAssign || Math.abs(az - lastAssignAz) > 14 || Math.abs(el - lastAssignEl) > 10 || s.show.casing !== lastCasing) {
      assign(s);
    }

    for (const it of items) {
      if (!it.init) continue;

      if (it.phase === 'out') {
        it.phaseT += dt;
        const u = Math.min(1, it.phaseT / FADE_OUT);
        it.opacity = it.fadeFrom * (1 - u);
        if (u >= 1) {
          it.col = it.desiredCol;
          it.curX = it.desiredX;
          it.curY = it.desiredY;
          it.targetX = it.desiredX;
          it.targetY = it.desiredY;
          it.opacity = 0;
          it.phase = 'in';
          it.phaseT = 0;
          it.fadeFrom = 0;
        }
      } else if (it.phase === 'in') {
        it.phaseT += dt;
        const u = Math.min(1, it.phaseT / FADE_IN);
        it.opacity = it.fadeFrom + (1 - it.fadeFrom) * u;
        if (u >= 1) {
          it.opacity = 1;
          it.phase = 'idle';
        }
      } else {
        it.opacity = 1;
      }

      if (it.phase === 'idle') {
        const k = 1 - Math.exp(-dt / 0.18);
        it.curX += (it.targetX - it.curX) * k;
        it.curY += (it.targetY - it.curY) * k;
      }
    }

    const r = compact ? 11 : 13;
    const h = compact ? 8 : 14;

    for (const it of items) {
      if (!it.shown) continue;

      const op = String(Math.round(it.opacity * 1000) / 1000);
      if (op !== it.lastOp) {
        it.lastOp = op;
        it.el.style.opacity = op;
        it.g.style.opacity = op;
      }

      if (it.lastSide !== it.col) {
        it.lastSide = it.col;
        it.el.className = it.col === 'left' ? 'balloon l' : 'balloon r';
      }

      const bx = round1(it.curX);
      const by = round1(it.curY);
      const isLeft = it.col === 'left';
      const tx = round1(isLeft ? bx + r : bx - r);
      const tr = isLeft
        ? `translate(${tx}px, ${by}px) translate(-100%, -50%)`
        : `translate(${tx}px, ${by}px) translate(0, -50%)`;
      if (tr !== it.lastTransform) {
        it.lastTransform = tr;
        it.el.style.transform = tr;
      }

      const a = stage.anchors[it.p.anchor];
      if (!a) continue;
      if (a.isVector3) it.world.copy(a);
      else a(s, it.world);
      stage.project(it.world, tmpScreen);
      const ax = round1(tmpScreen.x);
      const ay = round1(tmpScreen.y);

      const sign = isLeft ? 1 : -1;
      const x1 = round1(bx + sign * r);
      const x2 = round1(bx + sign * (r + h));
      const d = `M${x1} ${by}L${x2} ${by}L${ax} ${ay}`;
      if (d !== it.lastPath) {
        it.lastPath = d;
        it.under.setAttribute('d', d);
        it.line.setAttribute('d', d);
      }

      const dotKey = `${ax},${ay}`;
      if (dotKey !== it.lastDot) {
        it.lastDot = dotKey;
        it.dot.setAttribute('cx', ax);
        it.dot.setAttribute('cy', ay);
      }
    }

    for (let i = 0; i < CYL.length; i++) {
      const c = CYL[i];
      tmpWorld.set(c.x + 0.0, 2.02, 1.1);
      stage.project(tmpWorld, tmpScreen);
      const x = round1(tmpScreen.x);
      const y = round1(tmpScreen.y);
      const t = tagEls[i];
      if (t.lastX !== x || t.lastY !== y) {
        t.el.style.transform = `translate(${x}px, ${y}px) translate(-50%,-50%)`;
        t.lastX = x;
        t.lastY = y;
      }
      const on = i === s.follow ? '1' : '0';
      if (t.lastOn !== on) {
        t.el.dataset.on = on;
        t.lastOn = on;
      }
    }
  }

  layout();

  return { update, layout };
}
