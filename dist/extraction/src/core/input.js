import { clamp } from './math.js';

const MOUSE_SENS = 0.0022;
/* Touch look is a drag in CSS pixels, not a movementX delta: 0.0055 rad per
   pixel (before the 1.25 look scale of ui/touch.js) is about 0.42 rad for a
   60 px swipe, i.e. a comfortable thumb turn.  Vertical drag is scaled down
   again: people move their thumb further than they want to look up/down. */
const TOUCH_SENS = 0.0055;
const TOUCH_PITCH = 0.6;
const TOUCH_AIM_FACTOR = 0.6;
const TOUCH_LOOK_MAX = 0.35;
const GAMEPAD_LOOK = 2.7;
const DEADZONE = 0.18;

const SCROLL_KEYS = new Set([
  'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Tab', 'PageUp', 'PageDown', 'Home', 'End'
]);

function curve(t) {
  return t * t * (3 - 2 * t);
}

function applyDeadzone(v, dz) {
  const a = Math.abs(v);
  if (a < dz) return 0;
  const s = v < 0 ? -1 : 1;
  return s * curve((a - dz) / (1 - dz));
}

export class Input {
  constructor(G, canvas) {
    this.G = G;
    this.canvas = canvas || (G && G.renderer && G.renderer.domElement) || null;
    this.intent = {
      mx: 0, my: 0, lookX: 0, lookY: 0,
      fire: false, firePressed: false, aim: false, sprint: false,
      crouchPressed: false, jumpPressed: false, reload: false,
      interactPressed: false, interact: false, slot: -1, wheel: 0,
      melee: false, grenade: false, heal: false, light: false,
      pausePressed: false, assist: 0
    };
    this.keys = new Set();
    this.pending = {
      fire: false, jump: false, crouch: false, interact: false,
      reload: false, melee: false, grenade: false, heal: false,
      light: false, pause: false, slot: -1, wheel: 0
    };
    this.mouseDX = 0; this.mouseDY = 0;
    this.touchDX = 0; this.touchDY = 0;
    this.touchMoveX = 0; this.touchMoveY = 0;
    this.touchFire = false; this.touchAim = false;
    this.touchInteract = false; this.touchSprint = false;
    /* The device is owned by the touch layer (ui/touch.js); the input only
       ever reads this flag.  It starts false: a laptop with a touch screen is
       a mouse device until a real finger lands on it. */
    this.touchActive = false;
    this._mouseSeen = false;
    this._interactHeld = false;
    this.mouseFire = false; this.mouseAim = false;
    this.dragging = false; this.dragX = 0; this.dragY = 0;
    this.locked = false;
    this.sensitivity = 1;
    this.invertY = false;
    this.bot = null;
    this.prevFire = false;
    this.gamepadPrev = [];
    this.enabled = true;
    this._bound = [];
    this._bind();
  }

  _on(target, type, fn, opts) {
    if (!target) return;
    target.addEventListener(type, fn, opts);
    this._bound.push([target, type, fn, opts]);
  }

  /* The touch layer owns the device switch.  These two hooks are the single
     place where the pointer lock follows the active device. */
  setTouchActive(b) {
    b = !!b;
    if (b === this.touchActive) return;
    this.touchActive = b;
    if (b) {
      /* A lock freezes clientX / clientY of every pointer event, which kills
         the touch stick and the look zone: drop it the moment touch owns the
         device. */
      this.exitLock();
      this.mouseFire = false;
      this.mouseAim = false;
      this.dragging = false;
      this.mouseDX = 0; this.mouseDY = 0;
    }
  }

  setTouchDevice(b) { this.setTouchActive(b); }

  _isTyping(t) {
    if (!t) return false;
    const tag = t.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || t.isContentEditable;
  }

  _bind() {
    this._on(window, 'keydown', this._onKeyDown);
    this._on(window, 'keyup', this._onKeyUp);
    this._on(window, 'blur', this._onBlur);
    this._on(document, 'visibilitychange', this._onBlur);
    this._on(document, 'mousemove', this._onMouseMove);
    this._on(document, 'mousedown', this._onMouseDown);
    this._on(document, 'mouseup', this._onMouseUp);
    this._on(document, 'contextmenu', this._onContext);
    this._on(document, 'pointerlockchange', this._onLockChange);
    this._on(document, 'pointerlockerror', this._onLockError);
    this._on(this.canvas, 'wheel', this._onWheel, { passive: false });
    // The touch layer listens in the capture phase on window; these only
    // record that a real mouse is in use (the layer itself does the switch).
    this._on(window, 'pointerdown', this._onPointerDown, { capture: true, passive: true });
    this._on(window, 'pointermove', this._onPointerMove, { capture: true, passive: true });
  }

  _onKeyDown = (e) => {
    if (this._isTyping(e.target)) return;
    const c = e.code;
    if (SCROLL_KEYS.has(c)) e.preventDefault();
    if (e.repeat) return;
    // A game key is a deliberate switch back to the mouse / keyboard device.
    if (this.touchActive) this._releaseTouchDevice();
    this.keys.add(c);
    switch (c) {
      case 'Space': this.pending.jump = true; break;
      case 'KeyC': case 'ControlLeft': case 'ControlRight': this.pending.crouch = true; break;
      case 'KeyR': this.pending.reload = true; break;
      case 'KeyE': this.pending.interact = true; break;
      case 'KeyV': this.pending.melee = true; break;
      case 'KeyG': this.pending.grenade = true; break;
      case 'KeyH': this.pending.heal = true; break;
      case 'KeyF': case 'KeyL': this.pending.light = true; break;
      case 'Escape': case 'KeyP': this.pending.pause = true; break;
      case 'Digit1': case 'Numpad1': this.pending.slot = 0; break;
      case 'Digit2': case 'Numpad2': this.pending.slot = 1; break;
      case 'Digit3': case 'Numpad3': this.pending.slot = 2; break;
    }
  };

  _onKeyUp = (e) => {
    this.keys.delete(e.code);
  };

  _onBlur = () => {
    this.keys.clear();
    this.mouseFire = false; this.mouseAim = false;
    this.dragging = false;
    this.touchFire = false; this.touchAim = false;
    this.touchInteract = false; this.touchSprint = false;
    this.touchMoveX = 0; this.touchMoveY = 0;
    this.mouseDX = 0; this.mouseDY = 0; this.touchDX = 0; this.touchDY = 0;
    this._interactHeld = false;
    const t = this.G && this.G.touch;
    if (t && typeof t._reset === 'function') { try { t._reset(); } catch (e) {} }
  };

  _onMouseDown = (e) => {
    if (this.touchActive) return;
    if (e.target !== this.canvas && !this.locked) return;
    if (e.button === 0) {
      this.mouseFire = true;
      this.pending.fire = true;
      if (!this.locked) this.requestLock();
      this.dragging = true;
      this.dragX = e.clientX; this.dragY = e.clientY;
    } else if (e.button === 2) {
      this.mouseAim = true;
    }
  };

  _onMouseUp = (e) => {
    if (e.button === 0) { this.mouseFire = false; this.dragging = false; }
    else if (e.button === 2) { this.mouseAim = false; }
  };

  /* A real mouse: hand the device back from the touch layer.  This runs in the
     capture phase, before the canvas handler below can request pointer lock,
     so the lock is never taken while a finger owns the screen. */
  _onPointerDown = (e) => {
    if (e.pointerType === 'mouse') {
      this._mouseSeen = true;
      if (this.touchActive) this._releaseTouchDevice();
    }
  };

  _onPointerMove = (e) => {
    if (e.pointerType === 'mouse' && (e.movementX || e.movementY)) {
      this._mouseSeen = true;
      if (this.touchActive) this._releaseTouchDevice();
    }
  };

  _releaseTouchDevice() {
    const t = this.G && this.G.touch;
    if (t && typeof t._deactivateTouch === 'function') {
      try { t._deactivateTouch(); return; } catch (e) { /* fall through */ }
    }
    this.setTouchActive(false);
  }

  _onMouseMove = (e) => {
    if (this.touchActive) return;
    if (this.locked) {
      this.mouseDX += e.movementX || 0;
      this.mouseDY += e.movementY || 0;
    } else if (this.dragging) {
      this.mouseDX += e.clientX - this.dragX;
      this.mouseDY += e.clientY - this.dragY;
      this.dragX = e.clientX; this.dragY = e.clientY;
    }
  };

  _onWheel = (e) => {
    e.preventDefault();
    this.pending.wheel = e.deltaY > 0 ? 1 : -1;
  };

  _onContext = (e) => { e.preventDefault(); };

  _onLockChange = () => {
    this.locked = document.pointerLockElement === this.canvas;
    if (this.locked) this.dragging = false;
    /* Never report a lock loss while touch owns the device: the pause that
       hangs off the 'lock' event must not fire because a finger landed (or
       because the lock was dropped to make room for the stick). */
    if (this.G && this.G.events) this.G.events.emit('lock', this.locked && !this.touchActive);
  };

  _onLockError = () => {
    this.locked = false;
    if (this.G && this.G.events) this.G.events.emit('lock', this.locked && !this.touchActive);
  };

  requestLock() {
    // Pointer lock freezes clientX / clientY of every pointer event, which
    // kills the touch stick and the touch look zone.  While touch is the
    // active device there is nothing to lock.
    if (this.touchActive) return;
    const c = this.canvas;
    if (!c || !c.requestPointerLock) return;
    if (document.pointerLockElement === c) return;
    try {
      const p = c.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (err) { /* drag-to-look fallback */ }
  }

  exitLock() {
    if (document.pointerLockElement) {
      try { document.exitPointerLock(); } catch (err) {}
    }
  }

  setSensitivity(v) { this.sensitivity = clamp(v, 0.1, 5); }
  setInvertY(b) { this.invertY = !!b; }
  setBot(fn) { this.bot = fn; }
  clearBot() { this.bot = null; }

  setTouchMove(x, y) {
    this.touchMoveX = isFinite(x) ? x : 0;
    this.touchMoveY = isFinite(y) ? y : 0;
  }
  addLook(dx, dy) { this.touchDX += dx || 0; this.touchDY += dy || 0; }
  setTouchFire(b) { b = !!b; if (b && !this.touchFire) this.pending.fire = true; this.touchFire = b; }
  setTouchAim(b) { this.touchAim = !!b; }
  setTouchInteract(b) { b = !!b; if (b && !this.touchInteract) this.pending.interact = true; this.touchInteract = b; }
  setTouchSprint(b) { this.touchSprint = !!b; }

  touchPress(name) {
    switch (name) {
      case 'jump': this.pending.jump = true; break;
      case 'crouch': this.pending.crouch = true; break;
      case 'reload': this.pending.reload = true; break;
      case 'interact': this.pending.interact = true; break;
      case 'melee': this.pending.melee = true; break;
      case 'grenade': this.pending.grenade = true; break;
      case 'heal': this.pending.heal = true; break;
      case 'light': this.pending.light = true; break;
      case 'pause': this.pending.pause = true; break;
      case 'next': this.pending.wheel = 1; break;
      case 'prev': this.pending.wheel = -1; break;
      case 'slot0': this.pending.slot = 0; break;
      case 'slot1': this.pending.slot = 1; break;
      case 'slot2': this.pending.slot = 2; break;
    }
  }

  _pollGamepad(dt, it) {
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    if (!nav || !nav.getGamepads) return;
    const pads = nav.getGamepads();
    let pad = null;
    for (let i = 0; i < pads.length; i++) {
      if (pads[i] && pads[i].connected) { pad = pads[i]; break; }
    }
    if (!pad) return;
    const G = this.G;
    const ax = pad.axes || [];
    const lx = applyDeadzone(ax[0] || 0, DEADZONE);
    const ly = applyDeadzone(ax[1] || 0, DEADZONE);
    it.mx += lx;
    it.my += -ly;
    const rx = applyDeadzone(ax[2] || 0, DEADZONE);
    const ry = applyDeadzone(ax[3] || 0, DEADZONE);
    const lookRate = GAMEPAD_LOOK * (G && G.player && G.player.aiming ? 0.6 : 1);
    it.lookX += -rx * lookRate * dt;
    /* player.js does aimPitch -= lookY, so pushing the stick DOWN (ry > 0)
       has to give a positive lookY to look down. */
    it.lookY += ry * lookRate * dt * (this.invertY ? -1 : 1);

    const b = pad.buttons || [];
    const pressed = (i) => !!(b[i] && (b[i].pressed || b[i].value > 0.5));
    const value = (i) => (b[i] ? b[i].value : 0);
    const prev = this.gamepadPrev;
    const edge = (i) => pressed(i) && !prev[i];

    if (edge(0)) it.jumpPressed = true;
    if (edge(1)) it.melee = true;
    if (edge(2)) it.grenade = true;
    if (edge(3)) it.reload = true;
    if (edge(4)) it.wheel = -1;
    if (edge(5)) it.wheel = 1;
    if (edge(8)) it.light = true;
    if (edge(9)) it.pausePressed = true;
    if (edge(10)) it.sprint = true;
    if (edge(11)) it.crouchPressed = true;
    if (edge(12)) it.interactPressed = true;
    if (edge(13)) it.heal = true;
    if (edge(14)) it.wheel = -1;
    if (edge(15)) it.wheel = 1;

    if (value(7) > 0.3) it.fire = true;
    if (value(6) > 0.3) it.aim = true;
    if (pressed(12)) it.interact = true;
    if (pressed(10)) it.sprint = true;

    for (let i = 0; i < b.length; i++) prev[i] = pressed(i);
  }

  sample(dt) {
    if (this.bot) return this.bot(dt);
    const it = this.intent;
    const G = this.G;
    dt = dt || 0;

    /* A held interact button keeps the interact intent asserted for as long
       as the finger is down (long carry / put-down), without re-firing the
       edge every frame. */
    if (this.touchInteract) this._interactHeld = true;
    else this._interactHeld = false;

    it.mx = 0; it.my = 0; it.lookX = 0; it.lookY = 0;
    it.fire = false; it.firePressed = false; it.aim = false; it.sprint = false;
    it.crouchPressed = false; it.jumpPressed = false; it.reload = false;
    it.interactPressed = false; it.interact = false; it.slot = -1; it.wheel = 0;
    it.melee = false; it.grenade = false; it.heal = false; it.light = false;
    it.pausePressed = false; it.assist = 0;

    const k = this.keys;
    if (k.has('KeyW') || k.has('ArrowUp')) it.my += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) it.my -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) it.mx += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) it.mx -= 1;
    if (k.has('ShiftLeft') || k.has('ShiftRight')) it.sprint = true;
    if (k.has('KeyE')) it.interact = true;

    this._pollGamepad(dt, it);

    if (this.touchActive) {
      it.mx += this.touchMoveX;
      it.my += this.touchMoveY;
      if (this.touchFire) it.fire = true;
      if (this.touchAim) it.aim = true;
      if (this.touchInteract || this._interactHeld) it.interact = true;
      if (this.touchSprint) it.sprint = true;
      it.assist = 1;
    }

    if (this.mouseFire) it.fire = true;
    if (this.mouseAim) it.aim = true;

    const ml = Math.hypot(it.mx, it.my);
    if (ml > 1) { it.mx /= ml; it.my /= ml; }

    const p = G && G.player;
    const aiming = !!(p && p.aiming);
    const aimFactor = aiming ? 0.55 : 1;
    const sens = this.sensitivity * MOUSE_SENS * aimFactor;
    /* Touch look is a drag in CSS pixels: 0.0055 rad per pixel (times the
       1.25 look scale of ui/touch.js), not the mouse's movementX scale.
       Vertical drag is scaled by TOUCH_PITCH, aiming slows both axes down,
       and one frame is clamped so a lost/coalesced pointer event can never
       throw the view around. */
    const touchSens = TOUCH_SENS * this.sensitivity * (aiming ? TOUCH_AIM_FACTOR : 1);
    const inv = this.invertY ? -1 : 1;
    it.lookX += -this.mouseDX * sens;
    it.lookY += this.mouseDY * sens * inv;
    let tLX = -this.touchDX * touchSens;
    let tLY = this.touchDY * touchSens * TOUCH_PITCH * inv;
    if (tLX > TOUCH_LOOK_MAX) tLX = TOUCH_LOOK_MAX;
    else if (tLX < -TOUCH_LOOK_MAX) tLX = -TOUCH_LOOK_MAX;
    if (tLY > TOUCH_LOOK_MAX) tLY = TOUCH_LOOK_MAX;
    else if (tLY < -TOUCH_LOOK_MAX) tLY = -TOUCH_LOOK_MAX;
    it.lookX += tLX;
    it.lookY += tLY;
    this.mouseDX = 0; this.mouseDY = 0; this.touchDX = 0; this.touchDY = 0;

    it.firePressed = this.pending.fire || (it.fire && !this.prevFire);
    it.jumpPressed = this.pending.jump;
    it.crouchPressed = this.pending.crouch;
    it.interactPressed = this.pending.interact;
    it.reload = this.pending.reload;
    it.melee = this.pending.melee;
    it.grenade = this.pending.grenade;
    it.heal = this.pending.heal;
    it.light = this.pending.light;
    it.pausePressed = this.pending.pause;
    it.slot = this.pending.slot;
    it.wheel = this.pending.wheel;

    const pd = this.pending;
    pd.fire = false; pd.jump = false; pd.crouch = false; pd.interact = false;
    pd.reload = false; pd.melee = false; pd.grenade = false; pd.heal = false;
    pd.light = false; pd.pause = false; pd.slot = -1; pd.wheel = 0;
    this.prevFire = it.fire;
    return it;
  }

  dispose() {
    for (let i = 0; i < this._bound.length; i++) {
      const b = this._bound[i];
      b[0].removeEventListener(b[1], b[2], b[3]);
    }
    this._bound.length = 0;
    this.keys.clear();
  }
}
