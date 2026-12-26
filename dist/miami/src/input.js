import { clamp, damp } from './util.js';

const HANDLED_KEYS = new Set([
  'KeyW', 'ArrowUp', 'KeyS', 'ArrowDown', 'KeyA', 'ArrowLeft', 'KeyD', 'ArrowRight',
  'Space', 'ShiftLeft', 'ShiftRight', 'KeyN', 'KeyR', 'KeyC', 'KeyP', 'Escape',
  'KeyF', 'KeyM', 'KeyV',
]);

const KEY_ACTION = {
  KeyR: 'restart',
  KeyC: 'camera',
  KeyP: 'pause',
  Escape: 'pause',
  KeyF: 'fullscreen',
  KeyM: 'mute',
  KeyV: 'replay',
};

const READ_OUT = {
  throttle: 0,
  brake: 0,
  steer: 0,
  handbrake: false,
  nitro: false,
  respawn: false,
};

function makeEl(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function arrowSvg(dir) {
  const d = dir === 'left'
    ? 'M15 4.5 L7.5 12 L15 19.5'
    : 'M9 4.5 L16.5 12 L9 19.5';
  return '<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" ' +
    'xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" ' +
    'preserveAspectRatio="xMidYMid meet">' +
    '<path d="' + d + '" stroke="currentColor" stroke-width="2.6" ' +
    'stroke-linecap="round" stroke-linejoin="round"/></svg>';
}

export class Input {
  constructor(el, touchRoot) {
    this.el = el || null;
    this.touchRoot = touchRoot || null;

    this.keys = new Set();
    this.steerK = 0;
    this.steerTouch = 0;
    this.touchSteerTarget = 0;
    this.touchSteerActive = false;
    this.steerPointerId = null;

    this.touchGas = false;
    this.touchBrake = false;
    this.touchDrift = false;
    this.touchNitro = false;
    this.autoThrottle = true;
    this.touchMode = false;
    this.touchVisible = false;

    this.respawnPulse = false;

    this.gpConnected = false;
    this.gpThrottle = 0;
    this.gpBrake = 0;
    this.gpSteer = 0;
    this.gpSteerActive = false;
    this.gpHandbrake = false;
    this.gpNitro = false;

    this._actionCbs = new Set();
    this._holdPointers = new Map();
    this._touchEls = null;

    this._onKeyDown = this._handleKeyDown.bind(this);
    this._onKeyUp = this._handleKeyUp.bind(this);
    this._onWinPointerDown = this._handleWinPointerDown.bind(this);
    this._onWinPointerUp = this._handleWinPointerUp.bind(this);
    this._onWinPointerCancel = this._handleWinPointerCancel.bind(this);
    this._onBlur = this._clear.bind(this);
    this._onVis = this._handleVisibility.bind(this);
    this._onTouchMove = this._handleTouchMove.bind(this);

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('pointerdown', this._onWinPointerDown, true);
    window.addEventListener('pointerup', this._onWinPointerUp);
    window.addEventListener('pointercancel', this._onWinPointerCancel);
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('visibilitychange', this._onVis);

    if (this.el) this.el.style.touchAction = 'none';

    this._buildTouch();
    this._checkCoarse();
  }

  onAction(cb) {
    if (typeof cb === 'function') this._actionCbs.add(cb);
    return this;
  }

  _emit(name) {
    for (const cb of this._actionCbs) cb(name);
  }

  _buildTouch() {
    const root = this.touchRoot;
    if (!root) return;
    root.replaceChildren();
    root.style.touchAction = 'none';
    root.style.userSelect = 'none';
    root.style.webkitUserSelect = 'none';
    root.style.setProperty('-webkit-touch-callout', 'none');

    const steer = makeEl('div', 'tc-steer');
    const left = makeEl('div', 'tc-pad left');
    left.innerHTML = arrowSvg('left');
    const right = makeEl('div', 'tc-pad right');
    right.innerHTML = arrowSvg('right');
    steer.append(left, right);

    const gas = makeEl('div', 'tc-btn gas', 'GAS');
    const brake = makeEl('div', 'tc-btn brake', 'BRAKE');
    const drift = makeEl('div', 'tc-btn drift', 'DRIFT');
    const nitro = makeEl('div', 'tc-btn nitro', 'NITRO');
    const btns = [gas, brake, drift, nitro];
    for (const b of btns) {
      b.setAttribute('role', 'button');
      b.setAttribute('tabindex', '-1');
    }
    gas.setAttribute('aria-label', 'Throttle');
    brake.setAttribute('aria-label', 'Brake');
    drift.setAttribute('aria-label', 'Drift');
    nitro.setAttribute('aria-label', 'Nitro');

    root.append(steer, gas, brake, drift, nitro);
    this._touchEls = { steer, left, right, gas, brake, drift, nitro };

    this._bindSteer(steer, left, right);
    this._bindHold(gas, () => { this.touchGas = true; }, () => { this.touchGas = false; });
    this._bindHold(brake, () => { this.touchBrake = true; }, () => { this.touchBrake = false; });
    this._bindHold(drift, () => { this.touchDrift = true; }, () => { this.touchDrift = false; });
    this._bindHold(nitro, () => { this.touchNitro = true; }, () => { this.touchNitro = false; });

    root.addEventListener('touchmove', this._onTouchMove, { passive: false });
  }

  _bindSteer(steer, left, right) {
    const down = (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (this.steerPointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      try { steer.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      this.steerPointerId = e.pointerId;
      this.touchSteerActive = true;
      this._updateSteer(e, steer, left, right);
    };
    const move = (e) => {
      if (e.pointerId !== this.steerPointerId) return;
      e.preventDefault();
      this._updateSteer(e, steer, left, right);
    };
    const up = (e) => {
      if (e.pointerId !== this.steerPointerId) return;
      this.steerPointerId = null;
      this.touchSteerActive = false;
      this.touchSteerTarget = 0;
      left.classList.remove('on');
      right.classList.remove('on');
    };
    steer.addEventListener('pointerdown', down);
    steer.addEventListener('pointermove', move);
    steer.addEventListener('pointerup', up);
    steer.addEventListener('pointercancel', up);
    steer.addEventListener('lostpointercapture', up);
    steer.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _updateSteer(e, steer, left, right) {
    const rect = steer.getBoundingClientRect();
    if (rect.width < 1) return;
    let t = (e.clientX - rect.left) / rect.width;
    t = clamp(t, 0, 1);
    let v = t * 2 - 1;
    const dz = 0.05;
    if (Math.abs(v) < dz) v = 0;
    else v = Math.sign(v) * (Math.abs(v) - dz) / (1 - dz);
    this.touchSteerTarget = v;
    left.classList.toggle('on', v < -0.1);
    right.classList.toggle('on', v > 0.1);
  }

  _bindHold(node, onDown, onUp) {
    const pointers = new Set();
    node._tcPointers = pointers;
    node._tcOnUp = onUp;
    const down = (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      try { node.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      pointers.add(e.pointerId);
      this._holdPointers.set(e.pointerId, node);
      node.classList.add('on');
      onDown();
    };
    const up = (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      this._holdPointers.delete(e.pointerId);
      if (pointers.size === 0) {
        node.classList.remove('on');
        onUp();
      }
    };
    node.addEventListener('pointerdown', down);
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', up);
    node.addEventListener('lostpointercapture', up);
    node.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _safetyRelease(id) {
    if (id === this.steerPointerId) {
      this.steerPointerId = null;
      this.touchSteerActive = false;
      this.touchSteerTarget = 0;
      if (this._touchEls) {
        this._touchEls.left.classList.remove('on');
        this._touchEls.right.classList.remove('on');
      }
    }
    const node = this._holdPointers.get(id);
    if (node) {
      this._holdPointers.delete(id);
      const set = node._tcPointers;
      if (set) {
        set.delete(id);
        if (set.size === 0) {
          node.classList.remove('on');
          if (typeof node._tcOnUp === 'function') node._tcOnUp();
        }
      }
    }
  }

  _handleWinPointerDown(e) {
    if (e.pointerType === 'touch' || e.pointerType === 'pen') this._revealTouch();
    this._emit('any');
  }

  _handleWinPointerUp(e) {
    this._safetyRelease(e.pointerId);
  }

  _handleWinPointerCancel(e) {
    this._safetyRelease(e.pointerId);
  }

  _handleVisibility() {
    if (document.hidden) this._clear();
  }

  _handleTouchMove(e) {
    e.preventDefault();
  }

  _checkCoarse() {
    let coarse = false;
    try { coarse = window.matchMedia('(pointer: coarse)').matches; } catch (_) { /* ignore */ }
    if (!coarse) {
      try { coarse = window.matchMedia('(any-pointer: coarse)').matches; } catch (_) { /* ignore */ }
    }
    if (coarse) this._revealTouch();
  }

  _revealTouch() {
    this.touchMode = true;
    if (!this.touchVisible) {
      this.touchVisible = true;
      if (this.touchRoot) this.touchRoot.classList.add('visible');
    }
  }

  _handleKeyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (!e.repeat) this._emit('any');
    const code = e.code;
    if (!HANDLED_KEYS.has(code)) return;
    e.preventDefault();
    this.keys.add(code);
    if (e.repeat) return;
    const act = KEY_ACTION[code];
    if (act) {
      if (code === 'KeyR') this.respawnPulse = true;
      this._emit(act);
    }
  }

  _handleKeyUp(e) {
    this.keys.delete(e.code);
  }

  _pollGamepads() {
    this.gpThrottle = 0;
    this.gpBrake = 0;
    this.gpSteer = 0;
    this.gpSteerActive = false;
    this.gpHandbrake = false;
    this.gpNitro = false;
    this.gpConnected = false;
    let pads = null;
    try { pads = navigator.getGamepads ? navigator.getGamepads() : null; } catch (_) { pads = null; }
    if (!pads) return;
    let pad = null;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (p && p.connected) { pad = p; break; }
    }
    if (!pad) return;
    this.gpConnected = true;
    const ax = pad.axes && typeof pad.axes[0] === 'number' ? pad.axes[0] : 0;
    const dz = 0.12;
    let sx = ax;
    if (Math.abs(sx) < dz) sx = 0;
    else sx = Math.sign(sx) * (Math.abs(sx) - dz) / (1 - dz);
    this.gpSteer = clamp(sx, -1, 1);
    this.gpSteerActive = Math.abs(this.gpSteer) > 0.001;
    const btn = (i) => {
      const b = pad.buttons && pad.buttons[i];
      if (!b) return 0;
      return typeof b.value === 'number' ? b.value : (b.pressed ? 1 : 0);
    };
    this.gpThrottle = btn(7);
    this.gpBrake = btn(6);
    this.gpHandbrake = btn(0) > 0.5;
    this.gpNitro = btn(2) > 0.5 || btn(5) > 0.5;
  }

  read(dt) {
    if (!(dt > 0)) dt = 0;
    else if (dt > 0.1) dt = 0.1;

    this._pollGamepads();

    let keyTarget = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) keyTarget -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) keyTarget += 1;

    let rate;
    if (this.steerK === 0) rate = keyTarget !== 0 ? 1 / 0.16 : 1 / 0.10;
    else if (Math.sign(keyTarget) === Math.sign(this.steerK) && Math.abs(keyTarget) > Math.abs(this.steerK)) rate = 1 / 0.16;
    else rate = 1 / 0.10;
    const step = rate * dt;
    if (this.steerK < keyTarget) this.steerK = Math.min(keyTarget, this.steerK + step);
    else if (this.steerK > keyTarget) this.steerK = Math.max(keyTarget, this.steerK - step);

    const touchTarget = this.touchSteerActive ? this.touchSteerTarget : 0;
    this.steerTouch = damp(this.steerTouch, touchTarget, 24, dt);
    if (Math.abs(this.steerTouch) < 0.0005) this.steerTouch = 0;

    let steer;
    if (this.touchSteerActive || Math.abs(this.steerTouch) > 0.002) steer = this.steerTouch;
    else if (this.gpSteerActive) steer = this.gpSteer;
    else steer = this.steerK;
    steer = clamp(steer, -1, 1);

    let throttle = 0;
    let brake = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) throttle = 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) brake = 1;
    if (this.gpThrottle > throttle) throttle = this.gpThrottle;
    if (this.gpBrake > brake) brake = this.gpBrake;

    if (this.touchMode) {
      if (this.touchBrake) brake = 1;
      else if (this.touchGas) throttle = 1;
      else if (this.autoThrottle && brake < 0.01) throttle = 1;
    }
    if (brake > 0.01) throttle = 0;

    const handbrake = this.keys.has('Space') || this.gpHandbrake || this.touchDrift;
    const nitro = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('KeyN') || this.gpNitro || this.touchNitro;
    const respawn = this.respawnPulse;
    this.respawnPulse = false;

    if (this._touchEls) {
      this._touchEls.gas.classList.toggle('on', this.touchGas || (this.touchMode && this.autoThrottle && brake < 0.01));
    }

    READ_OUT.throttle = throttle;
    READ_OUT.brake = brake;
    READ_OUT.steer = steer;
    READ_OUT.handbrake = handbrake;
    READ_OUT.nitro = nitro;
    READ_OUT.respawn = respawn;
    return READ_OUT;
  }

  _clear() {
    this.keys.clear();
    this.steerK = 0;
    this.steerTouch = 0;
    this.touchSteerTarget = 0;
    this.touchSteerActive = false;
    this.steerPointerId = null;
    this.touchGas = false;
    this.touchBrake = false;
    this.touchDrift = false;
    this.touchNitro = false;
    this.respawnPulse = false;
    this._holdPointers.clear();
    const els = this._touchEls;
    if (els) {
      els.left.classList.remove('on');
      els.right.classList.remove('on');
      const btns = [els.gas, els.brake, els.drift, els.nitro];
      for (const b of btns) {
        b.classList.remove('on');
        if (b._tcPointers) b._tcPointers.clear();
      }
    }
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('pointerdown', this._onWinPointerDown, true);
    window.removeEventListener('pointerup', this._onWinPointerUp);
    window.removeEventListener('pointercancel', this._onWinPointerCancel);
    window.removeEventListener('blur', this._onBlur);
    document.removeEventListener('visibilitychange', this._onVis);
    if (this.touchRoot) {
      this.touchRoot.removeEventListener('touchmove', this._onTouchMove);
      this.touchRoot.replaceChildren();
    }
    this._actionCbs.clear();
    this._holdPointers.clear();
  }
}
