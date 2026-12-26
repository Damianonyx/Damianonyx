import * as THREE from 'three';

const NS = 'http://www.w3.org/2000/svg';
const FADE_OUT = 0.12;
const FADE_IN = 0.18;

const OFFSETS = [0, -18, 18, -36, 36, -54, 54, -72, 72];
const H_OFFSETS = [70, 120, 170];
const PRIORITY = new Set(['lift', 'weight', 'thrust', 'drag', 'red']);
const COMPACT_OK = new Set(['lift', 'weight', 'thrust', 'drag']);
const TAG_HALF_W = 9;
const TAG_HALF_H = 9;
const TAG_SHIFT_TIME = 0.2;

const PARTS = [
  { n: 1, name: 'Wing', anchor: 'wing', text: 'Turns the oncoming air downwards. The air pushes back up: lift.' },
  { n: 2, name: 'Slats', anchor: 'slat', text: 'Droop from the leading edge at low speed and let the wing reach a larger angle before it stalls.' },
  { n: 3, name: 'Flaps', anchor: 'flap', text: 'Slide back and down for take-off and landing. More curve and more area: more lift, and more drag.' },
  { n: 4, name: 'Aileron', anchor: 'aileron', text: 'One goes up as the other goes down, so one wing lifts more and the aeroplane rolls.' },
  { n: 5, name: 'Spoilers', anchor: 'spoiler', text: 'Panels that rise from the wing to spoil lift and add drag in the descent.' },
  { n: 6, name: 'Winglet', anchor: 'winglet', text: 'Weakens the vortex at the wing tip and so saves drag.' },
  { n: 7, name: 'Engine', anchor: 'engine', text: 'The turbofan pushes a large mass of air backwards. The reaction is thrust.' },
  { n: 8, name: 'Landing gear', anchor: 'gear', text: 'Folds away after take-off. Hanging out, it nearly doubles the drag in cruise.' },
  { n: 9, name: 'Fuselage', anchor: 'fuselage', text: 'Carries people and cargo, and holds the tail far behind the wing where it has leverage.' },
  { n: 10, name: 'Tailplane', anchor: 'tailplane', text: 'A small wing at the back that keeps the angle of attack steady.' },
  { n: 11, name: 'Elevator', anchor: 'elevator', text: 'Hinged at the tailplane. Trailing edge up pushes the tail down and the nose up.' },
  { n: 12, name: 'Fin', anchor: 'fin', text: 'Works like the feathers of an arrow and keeps the nose into the wind.' },
  { n: 13, name: 'Rudder', anchor: 'rudder', text: 'Swings the nose left and right and keeps turns clean.' },
];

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
  const tip = dom.tip;

  let W = 0;
  let H = 0;
  let compact = false;
  let needsAssign = true;
  let lastAssignAz = 1e9;
  let lastAssignEl = 1e9;
  let lastInset = -1;
  let lastViewVersion = -1;
  let lastGearOff = null;
  let side = -1;
  let opacity = 1;
  let lastOpacity = -1;
  let textClock = 1;

  let tipItem = null;
  let tipTitle = null;
  let tipBody = null;
  let tipW = 0;
  let tipH = 0;
  let tipSizeDirty = true;
  let lastTipTransform = '';

  key.innerHTML = '';
  balloons.innerHTML = '';
  svg.innerHTML = '';
  tags.innerHTML = '';

  if (tip) {
    tip.innerHTML = '';
    tipTitle = document.createElement('strong');
    tipBody = document.createElement('span');
    tipBody.className = 'tip-text';
    tipBody.style.display = 'block';
    tip.appendChild(tipTitle);
    tip.appendChild(tipBody);
    tip.hidden = true;
    tip.setAttribute('role', 'tooltip');
    tip.style.position = 'absolute';
    tip.style.left = '0px';
    tip.style.top = '0px';
    tip.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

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
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'balloon l';
    el.setAttribute('aria-label', p.name);
    el.dataset.part = String(p.n);
    el.dataset.on = '0';
    el.style.position = 'absolute';
    el.style.left = '0px';
    el.style.top = '0px';
    el.style.display = 'none';
    el.style.flexDirection = 'row-reverse';
    el.style.alignItems = 'center';
    el.style.whiteSpace = 'nowrap';
    el.style.transform = 'translate(-1000px, -1000px)';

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
    g.setAttribute('display', 'none');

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

    const item = {
      p,
      el,
      text,
      g,
      under,
      line,
      dot,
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

    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    el.addEventListener('pointerup', (e) => e.stopPropagation());
    el.addEventListener('dblclick', (e) => e.stopPropagation());
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      showTip(item);
    });
    el.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'touch') showTip(item);
    });
    el.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'touch') hideTip();
    });
    el.addEventListener('focus', () => showTip(item));
    el.addEventListener('blur', () => hideTip());
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        hideTip();
      }
    });
    return item;
  });

  const tagDefs = stage.tags || [];
  const tagItems = tagDefs.map((def) => {
    const el = document.createElement('span');
    el.className = 'tag ' + (def.cls || '');
    el.style.position = 'absolute';
    el.style.left = '0px';
    el.style.top = '0px';
    el.style.opacity = '0';
    el.style.visibility = 'hidden';
    el.style.pointerEvents = 'none';
    el.style.transform = 'translate(-1000px, -1000px) translate(-50%, -50%)';
    el.setAttribute('aria-hidden', 'true');
    tags.appendChild(el);
    return {
      def,
      el,
      cls: def.cls || '',
      priority: PRIORITY.has(def.cls),
      compactOk: COMPACT_OK.has(def.cls),
      opacity: 0,
      lastVis: null,
      lastOp: '',
      lastTransform: '',
      lastText: null,
      hasPos: false,
      x: 0,
      y: 0,
      shift: 0,
      shiftTarget: 0,
      hShift: 0,
      hShiftTarget: 0,
      lastShift: 0,
      textLen: 0,
      hw: TAG_HALF_W,
      baseY: 0,
      placedY: 0,
      placed: false,
    };
  });

  const tmpScreen = { x: 0, y: 0, z: 0 };
  const tagWorldTmp = new THREE.Vector3();
  const tagScreen = { x: 0, y: 0, z: 0 };

  const tagOrder = new Array(tagItems.length);
  for (let i = 0; i < tagItems.length; i++) tagOrder[i] = tagItems[i];
  tagOrder.sort((a, b) => (b.priority ? 1 : 0) - (a.priority ? 1 : 0));

  function currentInset() {
    const v = stage.inset;
    return Number.isFinite(v) ? v : 0;
  }

  function elevation() {
    const cam = stage.camera;
    const dx = cam.position.x + 1.2;
    const dy = cam.position.y + 0.4;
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
    lastInset = -1;
    lastViewVersion = -1;
    lastGearOff = null;
    tipSizeDirty = true;
    tipW = 0;
    tipH = 0;
    lastTipTransform = '';
    hideTip();
  }

  function readAnchor(a, s, out) {
    if (a.isVector3) out.copy(a);
    else {
      const r = a(s, out);
      if (r && r.isVector3) out.copy(r);
    }
    if (Math.abs(out.z) > 1) out.z = side * Math.abs(out.z);
  }

  function evaluate(s) {
    for (const it of items) {
      const a = stage.anchors[it.p.anchor];
      if (!a) {
        it.visible = false;
        continue;
      }
      it.visible = true;
      readAnchor(a, s, it.world);
      stage.bodyToWorld(it.world, it.world);
      stage.project(it.world, tmpScreen);
      it.sx = tmpScreen.x;
      it.sy = tmpScreen.y;
    }
  }

  function spread(arr, x, side) {
    if (arr.length === 0) return;

    const count = arr.length;
    const top = 22;
    const bottom = Math.max(top, H - 30 - currentInset());
    const gap = compact ? 31 : clamp((bottom - top) / (count + 1), 34, 46);
    const ys = new Array(count);

    let mean = 0;
    for (let i = 0; i < count; i++) mean += arr[i].sy;
    mean /= count;
    let lo = mean - gap * (count - 1) / 2;
    let hi = mean + gap * (count - 1) / 2;
    if (lo < top) {
      const shift = top - lo;
      lo += shift;
      hi += shift;
    }
    if (hi > bottom) {
      const shift = hi - bottom;
      lo -= shift;
      hi -= shift;
    }
    if (lo < top) lo = top;
    for (let i = 0; i < count; i++) {
      ys[i] = Math.max(top, Math.min(bottom, lo + i * gap));
    }

    const order = arr.slice();
    const r = compact ? 11 : 13;
    const h = compact ? 8 : 14;
    const sign = side === 'left' ? 1 : -1;
    const elbowX = x + sign * (r + h);

    for (let pass = 0; pass < 80; pass++) {
      let swapped = false;
      for (let i = 0; i < count - 1; i++) {
        const a = order[i];
        const ay = ys[i];
        for (let j = i + 1; j < count; j++) {
          const b = order[j];
          if (segmentsCross(
            elbowX, ay, a.sx, a.sy,
            elbowX, ys[j], b.sx, b.sy,
          )) {
            order[i] = b;
            order[j] = a;
            swapped = true;
            break;
          }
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
    const gearOff = s.gear < 0.05;
    const vis = [];
    for (const it of items) {
      if (it.visible && !(it.p.anchor === 'gear' && gearOff)) vis.push(it);
    }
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
      leftX = clamp(box.left - 34, 118, 400);
      rightX = W - leftX;
    }
    spread(left, leftX, 'left');
    spread(right, rightX, 'right');

    for (const it of items) {
      const show = it.visible && !(it.p.anchor === 'gear' && gearOff);
      it.shown = show;
      if (it.lastShown !== show) {
        it.lastShown = show;
        it.el.style.display = show ? 'flex' : 'none';
        it.g.setAttribute('display', show ? 'inline' : 'none');
      }
    }

    lastAssignAz = stage.azimuth();
    lastAssignEl = elevation();
    lastInset = currentInset();
    lastViewVersion = stage.viewVersion;
    lastGearOff = gearOff;
    needsAssign = false;
    if (tipItem && !tipItem.shown) hideTip();
  }

  function setActive(active) {
    for (const it of items) {
      const on = it === active ? '1' : '0';
      if (it.el.dataset.on !== on) it.el.dataset.on = on;
    }
  }

  function showTip(it) {
    if (!tip || !it) return;
    if (tipItem !== it) {
      tipItem = it;
      tipTitle.textContent = it.p.name;
      tipBody.textContent = it.p.text;
      tipSizeDirty = true;
    }
    tip.hidden = false;
    tip.dataset.on = '1';
    setActive(it);
  }

  function hideTip() {
    tipItem = null;
    if (tip) {
      tip.hidden = true;
      tip.removeAttribute('data-on');
    }
    setActive(null);
  }

  function positionTip() {
    if (!tip || !tipItem) return;
    const it = tipItem;
    if (!it.shown || !it.init || opacity < 0.01) {
      hideTip();
      return;
    }
    if (tipSizeDirty || tipW === 0 || tipH === 0) {
      tipW = tip.offsetWidth || 220;
      tipH = tip.offsetHeight || 70;
      tipSizeDirty = false;
    }
    const r = compact ? 11 : 13;
    let x = it.col === 'left' ? it.curX + r + 12 : it.curX - r - 12 - tipW;
    let y = it.curY - tipH / 2;
    const maxY = Math.max(8, H - currentInset() - 8);
    x = clamp(x, 8, Math.max(8, W - tipW - 8));
    y = clamp(y, 8, Math.max(8, maxY - tipH));
    const tr = `translate(${round1(x)}px, ${round1(y)}px)`;
    if (tr !== lastTipTransform) {
      lastTipTransform = tr;
      tip.style.transform = tr;
    }
  }

  function tagAllowed(it) {
    return !compact || it.compactOk;
  }

  function tagBoxFree(x, y, hw, hh) {
    for (let n = 0; n < items.length; n++) {
      const b = items[n];
      if (!b.shown || b.opacity < 0.05) continue;
      const isLeft = b.col === 'left';
      const bw = compact ? 0 : 7.6 * b.p.name.length + 10;
      const x0 = isLeft ? b.curX - 12 - bw : b.curX - 14;
      const x1 = isLeft ? b.curX + 14 : b.curX + 12 + bw;
      if (x + hw <= x0 || x - hw >= x1) continue;
      if (y + hh <= b.curY - 11 || y - hh >= b.curY + 11) continue;
      return false;
    }
    for (let n = 0; n < tagItems.length; n++) {
      const o = tagItems[n];
      if (!o.placed || o.opacity < 0.05) continue;
      if (Math.abs(x - o.x) >= hw + o.hw) continue;
      if (Math.abs(y - o.placedY) >= hh + TAG_HALF_H) continue;
      return false;
    }
    for (let n = 0; n < items.length; n++) {
      const b = items[n];
      if (!b.shown || b.opacity < 0.05) continue;
      if (Math.abs(x - b.sx) < hw + 8 && Math.abs(y - b.sy) < hh + 8) return false;
    }
    return true;
  }

  function updateTags(s, dt) {
    textClock += dt;
    const refresh = textClock >= 0.125;
    if (refresh) textClock = 0;
    const bottom = H - currentInset();
    const k = 1 - Math.exp(-dt / TAG_SHIFT_TIME);

    for (let i = 0; i < tagOrder.length; i++) {
      const it = tagOrder[i];
      const def = it.def;
      let want = false;
      const visible = typeof def.visible === 'function'
        ? !!def.visible(s)
        : (def.visible === undefined || def.visible === null ? true : !!def.visible);

      if (visible && tagAllowed(it) && def.pos) {
        const p = def.pos;
        let havePos = false;
        if (p.isVector3) {
          tagWorldTmp.copy(p);
          havePos = true;
        } else if (typeof p === 'function') {
          const r = p(s, tagWorldTmp);
          if (r && r.isVector3) tagWorldTmp.copy(r);
          havePos = true;
        }
        if (havePos) {
          const worldFrame = def.frame === 'world' ||
            (def.frame !== 'body' && (def.world === true || def.body === false));
          if (!worldFrame) {
            if (Math.abs(tagWorldTmp.z) > 1) tagWorldTmp.z = side * Math.abs(tagWorldTmp.z);
            stage.bodyToWorld(tagWorldTmp, tagWorldTmp);
          }
          stage.project(tagWorldTmp, tagScreen);
          if (
            tagScreen.z >= -1 && tagScreen.z <= 1 &&
            tagScreen.x > -0.45 * W && tagScreen.x < 1.45 * W
          ) {
            want = true;
            it.hasPos = true;
            it.x = tagScreen.x;
            it.y = tagScreen.y;
          }
        }
      }

      const step = dt / 0.15;
      it.opacity = want ? Math.min(1, it.opacity + step) : Math.max(0, it.opacity - step);
      const vis = it.opacity > 0.001;
      if (it.lastVis !== vis) {
        it.lastVis = vis;
        it.el.style.visibility = vis ? 'visible' : 'hidden';
        it.el.setAttribute('aria-hidden', vis ? 'false' : 'true');
      }
      const op = String(Math.round(it.opacity * 1000) / 1000);
      if (op !== it.lastOp) {
        it.lastOp = op;
        it.el.style.opacity = op;
      }
      if (refresh || it.lastText === null) {
        const value = typeof def.text === 'function' ? def.text(s) : def.text;
        const str = value === undefined || value === null ? '' : String(value);
        if (str !== it.lastText) {
          it.lastText = str;
          it.textLen = str.length;
          it.el.textContent = str;
        }
      }

      it.hw = 3.7 * it.textLen + 6;
      it.placed = false;
      it.baseY = it.y;
      it.placedY = it.y;
      let target = it.shiftTarget;
      let hTarget = it.hShiftTarget;

      if (want && it.opacity > 0.001) {
        const hw = it.hw;
        const hh = TAG_HALF_H;
        const x = clamp(it.x, hw + 8, Math.max(hw + 8, W - hw - 8));
        it.x = x;
        const y = clamp(it.y, 14, Math.max(14, bottom - 12));
        it.y = y;
        it.baseY = y;

        let found = false;
        let best = it.shiftTarget;
        for (let oi = 0; oi < OFFSETS.length; oi++) {
          const off = OFFSETS[oi];
          if (tagBoxFree(x, y + off, hw, hh)) {
            best = off;
            found = true;
            break;
          }
        }
        if (found) {
          target = best;
          hTarget = 0;
          it.placed = true;
          it.placedY = y + best;
        } else if (it.priority) {
          const dir = x < W / 2 ? 1 : -1;
          const hTry = [it.hShiftTarget, 0];
          for (let hi = 0; hi < H_OFFSETS.length; hi++) hTry.push(H_OFFSETS[hi] * dir);
          outer:
          for (let ti = 0; ti < hTry.length; ti++) {
            const h = hTry[ti];
            const hx = clamp(x + h, hw + 8, Math.max(hw + 8, W - hw - 8));
            for (let oi = 0; oi < OFFSETS.length; oi++) {
              const off = OFFSETS[oi];
              if (tagBoxFree(hx, y + off, hw, hh)) {
                target = off;
                hTarget = h;
                it.placed = true;
                it.placedY = y + off;
                break outer;
              }
            }
          }
        }
        if (!it.placed) {
          if (it.priority) {
            target = it.shiftTarget;
            hTarget = it.hShiftTarget;
          } else {
            target = it.shiftTarget;
            it.opacity = Math.max(0, it.opacity - 0.35);
          }
        }
      }
      it.shiftTarget = target;
      it.hShiftTarget = hTarget;
    }

    for (let i = 0; i < tagItems.length; i++) {
      const it = tagItems[i];
      it.shift += (it.shiftTarget - it.shift) * k;
      if (Math.abs(it.shiftTarget - it.shift) < 0.05) it.shift = it.shiftTarget;
      it.hShift += (it.hShiftTarget - it.hShift) * k;
      if (Math.abs(it.hShiftTarget - it.hShift) < 0.05) it.hShift = it.hShiftTarget;
      if (it.hasPos && it.opacity > 0.001) {
        const tr = `translate(${round1(it.x + it.hShift)}px, ${round1(it.baseY + it.shift)}px) translate(-50%, -50%)`;
        if (tr !== it.lastTransform) {
          it.lastTransform = tr;
          it.el.style.transform = tr;
        }
      }
    }
  }

  function update(s, dtArg) {
    if (W === 0) layout();
    const requested = Number.isFinite(s.rdt) ? s.rdt : dtArg;
    const dt = Math.max(0, Number.isFinite(requested) ? requested : 0);

    const target = s.show && s.show.labels ? 1 : 0;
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
    if (target === 0 && tipItem) hideTip();

    const ins = currentInset();
    const gearOff = s.gear < 0.05;
    const az = stage.azimuth();
    const el = elevation();
    const cz = stage.camera.position.z;
    if (cz > 9 && side !== 1) {
      side = 1;
      needsAssign = true;
    } else if (cz < -9 && side !== -1) {
      side = -1;
      needsAssign = true;
    }
    if (
      needsAssign ||
      Math.abs(az - lastAssignAz) > 14 ||
      Math.abs(el - lastAssignEl) > 10 ||
      Math.abs(ins - lastInset) > 0.25 ||
      gearOff !== lastGearOff ||
      stage.viewVersion !== lastViewVersion
    ) {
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
        const isLeft = it.col === 'left';
        it.el.className = isLeft ? 'balloon l' : 'balloon r';
        it.el.style.flexDirection = isLeft ? 'row-reverse' : 'row';
      }

      const bx = round1(it.curX);
      const by = round1(it.curY);
      const isLeft = it.col === 'left';
      const tx = round1(isLeft ? bx + 13 : bx - 13);
      const tr = isLeft
        ? `translate(${tx}px, ${by}px) translate(-100%, -50%)`
        : `translate(${tx}px, ${by}px) translate(0, -50%)`;
      if (tr !== it.lastTransform) {
        it.lastTransform = tr;
        it.el.style.transform = tr;
      }

      const a = stage.anchors[it.p.anchor];
      if (!a) continue;
      readAnchor(a, s, it.world);
      stage.bodyToWorld(it.world, it.world);
      stage.project(it.world, tmpScreen);
      const ax = round1(tmpScreen.x);
      const ay = round1(tmpScreen.y);

      const sign = isLeft ? 1 : -1;
      const r = compact ? 11 : 13;
      const h = compact ? 8 : 14;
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

    updateTags(s, dt);
    positionTip();
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideTip();
  });

  layout();

  return { update, layout };
}
