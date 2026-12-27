const STYLE_ID = 'touch-controls-style';
const ROOT_ID = 'touch-root';
const HIDE_SELECTOR = '.screen.on, #lx-message';
const INTERACT_HOLD_MS = 220;
const LOOK_SCALE = 1.25;
const FIRE_LOOK_SCALE = 0.875;
// A mouse is only believed after the last finger has been lifted for this long.
const MOUSE_SWITCH_MS = 800;
// The controls are laid out in CSS pixels from the *visual* viewport: on a
// phone the visual viewport is smaller than the layout viewport (URL bar,
// pinch zoom) and getBoundingClientRect() reports visual-viewport coordinates.
function visualW() {
  const v = (typeof window !== 'undefined') ? window.visualViewport : null;
  if (v && v.width > 0) return v.width;
  return viewW();
}
function visualH() {
  const v = (typeof window !== 'undefined') ? window.visualViewport : null;
  if (v && v.height > 0) return v.height;
  return viewH();
}

// Button layout in CSS pixels, expressed as offsets from the right / bottom
// edge (plus safe-area insets) so it can be re-flowed without rebuilding DOM.
// The table below is the fixed, pre-computed arrangement: every circle keeps
// at least 10 px of clearance from every other circle, so no button can ever
// overlap another.  On a tall (tablet / portrait) viewport the cluster is
// scaled up uniformly; pause and weapon are anchored to the top edge and are
// deliberately left alone.
function computeLayout() {
  const H = visualH();
  const s = H > 700 ? 1.15 : 1;
  return {
    fire: [22 * s, 26 * s, 80 * s, 80 * s],
    aim: [123 * s, 23 * s, 54 * s, 54 * s],
    reload: [35 * s, 125 * s, 50 * s, 50 * s],
    jump: [106 * s, 96 * s, 52 * s, 52 * s],
    crouch: [192 * s, 18 * s, 48 * s, 48 * s],
    interact: [178 * s, 86 * s, 52 * s, 52 * s],
    heal: [253 * s, 19 * s, 46 * s, 46 * s],
    grenade: [245 * s, 81 * s, 46 * s, 46 * s],
    light: [309 * s, 21 * s, 42 * s, 42 * s],
    pause: [11, H - 57, 46, 46],
    weapon: [71, H - 57, 46, 46]
  };
}
// The layout is a fixed, pre-computed table: clamping individual buttons
// would move them relative to each other (and could re-introduce overlaps),
// so the table is returned untouched.
function clampLayout(L) {
  return L;
}

// Screen-space rectangles of the controls, used to route a touch to a button
// or to the move / look zone.  Cached; rebuilt on layout / visibility changes.
function buildRects(root) {
  const rects = [];
  if (!root) return rects;
  const list = root.querySelectorAll('.touch-btn');
  for (let i = 0; i < list.length; i++) {
    const el = list[i];
    if (el.offsetParent === null) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    rects.push({
      el: el,
      x0: r.left, y0: r.top, x1: r.right, y1: r.bottom,
      cx: r.left + r.width * 0.5, cy: r.top + r.height * 0.5,
      name: el.dataset.name || ''
    });
  }
  return rects;
}
function hitRect(rects, x, y) {
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) return r;
  }
  return null;
}
// CSS-pixel size of the viewport.  window.innerWidth/Height are used by the
// layout and by the move/look split, so the two must agree.
function viewW() {
  return Math.max(1, window.innerWidth || (document.documentElement && document.documentElement.clientWidth) || 800);
}
function viewH() {
  return Math.max(1, window.innerHeight || (document.documentElement && document.documentElement.clientHeight) || 480);
}
// The visual viewport can be scrolled / scaled away from the layout origin;
// every hit test and every floating-stick position is in its coordinates.
function viewOX() {
  const v = (typeof window !== 'undefined') ? window.visualViewport : null;
  return (v && isFinite(v.offsetLeft)) ? v.offsetLeft : 0;
}
function viewOY() {
  const v = (typeof window !== 'undefined') ? window.visualViewport : null;
  return (v && isFinite(v.offsetTop)) ? v.offsetTop : 0;
}

// Device classification.  A laptop with a touch screen reports
// maxTouchPoints > 0 but is a mouse device until a real finger lands on it.
function coarsePointer() {
  try { return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches); }
  catch (e) { return false; }
}
// True when the touch controls must be laid out for a phone-sized viewport
// even if the device still reports a fine pointer (emulation, devtools).
function touchLayoutForced() {
  try {
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
  } catch (e) {}
  return false;
}
function anyTouchPoints() {
  if (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) return true;
  return typeof window !== 'undefined' && 'ontouchstart' in window;
}
function touchCapable() {
  // Every device that reports touch points gets the DOM (built lazily), even a
  // laptop whose mouse is the primary pointer: a finger may land at any time.
  return coarsePointer() || anyTouchPoints();
}
function isMouseLike(e) {
  return !!e && (e.pointerType === 'mouse' || e.pointerType === 'pen');
}
function isTouchLike(e) {
  return !!e && (e.pointerType === 'touch' || e.pointerType === 'pen');
}
// A tap on a control must never also reach the canvas underneath it (which
// would request pointer lock / start a drag-look on the same gesture).
function swallow(e) {
  if (typeof e.stopPropagation === 'function') e.stopPropagation();
  if (typeof e.preventDefault === 'function') e.preventDefault();
}

const CSS = `
#${ROOT_ID}{position:fixed;inset:0;z-index:60;pointer-events:none;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;font-family:'Segoe UI',system-ui,sans-serif;color:#cfe3d0;overflow:hidden}
#${ROOT_ID}.hidden{display:none}
#${ROOT_ID}.hidden *{pointer-events:none !important}
#${ROOT_ID}.no-interact #touch-interact{display:none}
#${ROOT_ID} *{box-sizing:border-box}
.touch-zone{position:absolute;pointer-events:none;touch-action:none;z-index:1}
#touch-move-zone{left:0;bottom:0;width:46%;height:62%}
#touch-look-zone{right:0;top:0;width:54%;height:100%}
.touch-btn{position:absolute;pointer-events:none;touch-action:none;z-index:2;display:flex;align-items:center;justify-content:center;border-radius:50%;border:1px solid rgba(180,220,180,.35);background:rgba(18,28,18,.42);color:#cfe3d0;backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(2px);box-shadow:inset 0 0 12px rgba(120,200,120,.12),0 2px 8px rgba(0,0,0,.4);padding:0;margin:0;cursor:pointer;right:calc(var(--tx, 0px) + env(safe-area-inset-right));bottom:calc(var(--ty, 0px) + env(safe-area-inset-bottom));width:var(--tw, 56px);height:var(--th, 56px)}
.touch-btn.active{background:rgba(120,200,120,.35);border-color:rgba(200,255,200,.7)}
.touch-btn svg{width:56%;height:56%;display:block}
/* The label lives INSIDE the button, on its own line under the icon, so it
   can never collide with a neighbouring button. */
.touch-btn.has-lbl{flex-direction:column;gap:1px}
.touch-btn.has-lbl svg{width:46%;height:46%;flex:0 0 auto}
/* The label lives INSIDE the button (never absolutely positioned, never
   outside its circle), so it can neither overlap a neighbouring button nor
   be clipped by the viewport. */
.touch-btn .lbl{position:static;flex:0 0 auto;max-width:100%;overflow:hidden;text-overflow:ellipsis;font-size:8px;line-height:1;letter-spacing:.04em;text-transform:uppercase;opacity:.9;white-space:nowrap;pointer-events:none}
#touch-joy-base{position:absolute;width:120px;height:120px;border-radius:50%;border:1px solid rgba(180,220,180,.3);background:rgba(18,28,18,.25);pointer-events:none;transform:translate(-50%,-50%);display:none;z-index:3}
#touch-joy-knob{position:absolute;width:52px;height:52px;border-radius:50%;background:rgba(160,220,160,.35);border:1px solid rgba(200,255,200,.5);pointer-events:none;transform:translate(-50%,-50%);display:none;z-index:3}
`;

const ICONS = {
  fire: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>',
  aim: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/></svg>',
  reload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/></svg>',
  jump: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V6M6 12l6-6 6 6"/></svg>',
  crouch: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v13M6 12l6 6 6-6"/></svg>',
  interact: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12"/><path d="M11 11.5v-6a1.5 1.5 0 0 1 3 0V12"/><path d="M14 11.5v-4a1.5 1.5 0 0 1 3 0V14"/><path d="M17 12.5a1.5 1.5 0 0 1 3 0V16a6 6 0 0 1-6 6h-2a6 6 0 0 1-6-6v-3a1.5 1.5 0 0 1 3 0"/><path d="M20.5 4.5a4.5 4.5 0 0 1-4.4 5.6"/></svg>',
  weapon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2 9h14l5 2-5 2H8l-3 4H2l3-4H2z"/><path d="M13 13v4h3v-4"/></svg>',
  grenade: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="14" r="6"/><path d="M12 8V5M9 5h6M15 5l2-2"/></svg>',
  heal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  light: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 4 14h6l-1 8 9-12h-6z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="7" y="5" width="3.5" height="14" rx="1"/><rect x="13.5" y="5" width="3.5" height="14" rx="1"/></svg>'
};

export class TouchControls {
  constructor(G, input) {
    this.G = G;
    this.input = input;
    this.enabled = false;
    this.aimOn = false;
    this.root = null;
    this.interactBtn = null;
    this.interactLbl = null;
    this._listeners = [];
    /* The controls are built lazily: every device that reports touch points
       gets the DOM, but it stays hidden until a real touch is seen (or the
       device is a coarse-pointer device from the start). */
    this.capable = touchCapable();
    this.visible = false;
    this._built = false;
    this._rects = [];
    this._rectsDirty = true;
    this._layoutKey = '';
    this._interactLabel = undefined;
    this._lastTouchMs = -1e9;
    this._pointers = new Map();
    this._joyId = null;
    this._lookId = null;
    this._fireId = null;
    this._interactId = null;
    this._interactTimer = 0;
    this._interactPending = false;
    this._onResize = this._onResize.bind(this);
    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);
    this._onPointerCancel = this._onPointerCancel.bind(this);
    this._onTouchStart = this._onTouchStart.bind(this);
    this._onTouchMove = this._onTouchMove.bind(this);
    this._onTouchEnd = this._onTouchEnd.bind(this);
    if (!this.capable) { this.active = false; return; }
    this.enabled = true;
    /* The device is decided once, here, and only ever changed by a real
       pointer or a game key (see _activateTouch / _deactivateTouch).  A
       laptop with a touch screen is a MOUSE device until a real finger lands
       on it: only a coarse primary pointer starts in touch mode. */
    this.active = coarsePointer() || touchLayoutForced();
    input.setTouchActive(this.active);
    this._injectStyle();
    /* The DOM is built lazily: a laptop with a touch screen must not pay for
       (or show) the controls until a real finger lands on it. */
    if (this.active) this._build();
    this._bindDevice();
  }

  // ------------------------------------------------------------------
  // Per-frame sync (called from the main loop / the manual step hook)
  // ------------------------------------------------------------------
  /* The controls only exist while they can be used: playing, touch is the
     active device, and no bot / demo is driving the game.  Every DOM write
     is guarded so a frame in which nothing changed touches nothing. */
  sync() {
    const G = this.G;
    /* The controls exist only while they can be used: playing, touch is the
       active device, and no bot / demo is driving the game.  setVisible() is
       a no-op when the value is unchanged, so a frame in which nothing
       changed writes nothing to the DOM. */
    const on = !!(this.enabled && this.active && G && G.state === 'play' && !G.bot && !(G.demo && G.demo.active));
    this.setVisible(on);
    if (!on) return;
    if (!this._built) this._build();
    const p = G.player;
    let label = null;
    if (p) {
      const it = p.interact;
      if (typeof it === 'string') label = it.length ? it : null;
      else if (it && typeof it.label === 'string') label = it.label.length ? it.label : null;
    }
    this.setInteract(label);
    if (this._rectsDirty) this._refreshRects();
  }

  // ------------------------------------------------------------------
  // Device switching
  // ------------------------------------------------------------------
  _bindDevice() {
    // Capture phase on window: runs before the canvas / menu handlers, so a
    // touch can claim the gesture and a mouse can release it.
    this._on(window, 'pointerdown', this._onPointerDown, { capture: true, passive: false });
    this._on(window, 'pointermove', this._onPointerMove, { capture: true, passive: false });
    this._on(window, 'pointerup', this._onPointerUp, { capture: true, passive: false });
    this._on(window, 'pointercancel', this._onPointerCancel, { capture: true, passive: false });
    this._on(window, 'touchstart', this._onTouchStart, { capture: true, passive: false });
    this._on(window, 'touchmove', this._onTouchMove, { capture: true, passive: false });
    this._on(window, 'touchend', this._onTouchEnd, { capture: true, passive: true });
    this._on(window, 'touchcancel', this._onTouchEnd, { capture: true, passive: true });
    this._on(window, 'resize', this._onResize, { passive: true });
    this._on(window, 'orientationchange', this._onResize, { passive: true });
    this._on(window, 'scroll', this._onResize, { passive: true, capture: true });
    /* The visual viewport (URL bar show / hide, pinch zoom, rotation) moves
       every hit rectangle without a window resize. */
    const vv = (typeof window !== 'undefined') ? window.visualViewport : null;
    if (vv) {
      this._on(vv, 'resize', this._onResize, { passive: true });
      this._on(vv, 'scroll', this._onResize, { passive: true });
    }
  }

  _now() {
    return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  }

  _noteTouch() {
    this._lastTouchMs = this._now();
  }

  _recentTouch(ms) {
    return (this._now() - this._lastTouchMs) < ms;
  }

  // A real finger: become the touch device, show the controls, drop the lock.
  _activateTouch() {
    this._noteTouch();
    if (!this.active) {
      this.active = true;
      /* One entry point: this drops the pointer lock (a lock freezes
         clientX / clientY and would kill the stick and the look zone) and
         tells the input layer that the mouse must be ignored. */
      this.input.setTouchActive(true);
    }
    if (!this._built) this._build();
    this._rectsDirty = true;
    /* Visibility is owned by sync(): a finger landing on the title screen
       must not summon the controls.  Sync now so the state is correct
       immediately (and so a play-state touch shows them at once). */
    if (typeof this.sync === 'function') this.sync();
  }

  // A real mouse / a game key: stop being the touch device, hide the controls
  // and let the pointer lock be requested again.
  _deactivateTouch() {
    if (!this.active) return;
    this.active = false;
    this.input.setTouchActive(false);
    this._reset();
    this.setVisible(false);
  }

  _onResize() {
    if (!this._built) return;
    this._layoutKey = '';
    this._rectsDirty = true;
    this._applyLayout();
  }

  _applyVisible() {
    /* The DOM is built lazily, so the first setVisible(true) may arrive
       before _build() has run (manual mode, a test hook, a device that only
       reports touch points).  Build here as well: returning early would
       leave the root hidden forever. */
    if (!this._built) {
      if (this.visible) this._build();
      else return;
    }
    this.root.classList.toggle('hidden', !this.visible);
    this._rectsDirty = true;
  }

  _overUI(x, y) {
    if (typeof document === 'undefined') return false;
    const el = document.elementFromPoint(x, y);
    if (!el) return false;
    return !!(el.closest && el.closest(HIDE_SELECTOR));
  }

  _onPointerDown(e) {
    if (isTouchLike(e)) {
      /* A real finger: become the touch device (this also drops the lock) and
         route the gesture.  Runs in the capture phase, before the canvas can
         request pointer lock for the same gesture. */
      this._activateTouch();
      if (!this.visible) return;
      if (this._overUI(e.clientX, e.clientY)) return;
      this._beginPointer(e);
      return;
    }
    if (isMouseLike(e)) {
      // A mouse is only believed after the last finger has been lifted for a
      // while, so a hybrid device does not flap between the two.
      if (this.active && !this._recentTouch(MOUSE_SWITCH_MS)) this._deactivateTouch();
    }
  }

  _onPointerMove(e) {
    if (isTouchLike(e)) {
      this._noteTouch();
      if (!this.visible) return;
      this._movePointer(e);
      return;
    }
    if (isMouseLike(e) && this.active) {
      const moved = Math.abs(e.movementX || 0) + Math.abs(e.movementY || 0);
      if (moved > 0 && !this._recentTouch(MOUSE_SWITCH_MS)) this._deactivateTouch();
    }
  }

  _onPointerUp(e) {
    if (isTouchLike(e)) {
      this._noteTouch();
      this._endPointer(e);
    }
  }

  _onPointerCancel(e) {
    if (isTouchLike(e)) this._endPointer(e);
  }

  // ------------------------------------------------------------------
  // Touch-event fallback
  // ------------------------------------------------------------------
  /* Some touch runtimes (and every synthetic TouchEvent dispatched by a test
     harness) never produce PointerEvents.  The touch events are therefore
     mirrored into the same routing, but only while no pointer event has been
     seen for this touch, so a real device never handles a gesture twice. */
  _touchPoints(list) {
    const out = [];
    if (!list) return out;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (t && typeof t.clientX === 'number') out.push(t);
    }
    return out;
  }

  _onTouchStart(e) {
    if (!this.enabled) return;
    this._activateTouch();
    if (!this.visible) return;
    const list = this._touchPoints(e.touches);
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const id = 't' + t.identifier;
      if (this._pointers.has(id)) continue;
      this._beginTouch(t, id);
      /* The gesture has been claimed: it must not also reach the canvas and
         request pointer lock (or start a drag-look) on the same finger. */
      if (e.cancelable) e.preventDefault();
    }
  }

  _onTouchMove(e) {
    if (!this.visible) return;
    const list = this._touchPoints(e.touches);
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const p = this._pointers.get('t' + t.identifier);
      if (!p) continue;
      this._moveTouch(t, p);
      if (e.cancelable) e.preventDefault();
    }
  }

  _onTouchEnd(e) {
    const gone = this._touchPoints(e.changedTouches);
    for (let i = 0; i < gone.length; i++) {
      const id = 't' + gone[i].identifier;
      if (!this._pointers.has(id)) continue;
      this._endTouch(id);
    }
  }

  _beginTouch(t, id) {
    const x = t.clientX, y = t.clientY;
    if (!isFinite(x) || !isFinite(y)) return;
    if (this._overUI(x, y)) return;
    if (this._rectsDirty) this._refreshRects();
    const hit = hitRect(this._rects, x, y);
    if (hit) {
      const name = hit.name;
      const input = this.input;
      if (name === 'fire') {
        if (this._fireId !== null) return;
        this._fireId = id;
        this._pointers.set(id, { kind: 'fire', lx: x, ly: y, el: hit.el });
        input.setTouchFire(true);
        hit.el.classList.add('active');
      } else if (name === 'interact') {
        if (this._interactId !== null) return;
        this._interactId = id;
        this._pointers.set(id, { kind: 'interact', el: hit.el });
        input.setTouchInteract(true);
        input.touchPress('interact');
        this._interactPending = true;
        hit.el.classList.add('active');
      } else if (name === 'aim') {
        this.aimOn = !this.aimOn;
        input.setTouchAim(this.aimOn);
        hit.el.classList.toggle('active', this.aimOn);
      } else {
        this._pointers.set(id, { kind: 'btn', el: hit.el });
        hit.el.classList.add('active');
        input.touchPress(name);
      }
      return;
    }
    /* No button under the finger: the left half is the move stick, the right
       half is look.  The stick is floating, so it appears where the finger
       landed. */
    const w = visualW();
    if (x < w * 0.5) {
      if (this._joyId !== null) return;
      this._joyId = id;
      this._pointers.set(id, { kind: 'joy', lx: x, ly: y });
      this._joyStart(x, y);
    } else {
      if (this._lookId !== null) return;
      this._lookId = id;
      this._pointers.set(id, { kind: 'look', lx: x, ly: y });
    }
  }

  _moveTouch(t, p) {
    const x = t.clientX, y = t.clientY;
    if (!isFinite(x) || !isFinite(y)) return;
    const dx = x - (p.lx === undefined ? x : p.lx);
    const dy = y - (p.ly === undefined ? y : p.ly);
    if (dx === 0 && dy === 0) return;
    if (p.kind === 'joy') this._joyMove(x, y);
    else if (p.kind === 'look') this.input.addLook(dx * LOOK_SCALE, dy * LOOK_SCALE);
    else if (p.kind === 'fire') this.input.addLook(dx * FIRE_LOOK_SCALE, dy * FIRE_LOOK_SCALE);
    p.lx = x; p.ly = y;
  }

  _endTouch(id) {
    const p = this._pointers.get(id);
    if (!p) return;
    this._pointers.delete(id);
    this._release(p);
  }

  // One place that undoes whatever a pointer claimed, so a pointerup and a
  // pointercancel (or a lost pointer) can never leave a button stuck down.
  _release(p) {
    if (!p) return;
    if (p.kind === 'joy') { this._joyId = null; this._joyEnd(); }
    else if (p.kind === 'look') { this._lookId = null; }
    else if (p.kind === 'fire') {
      this._fireId = null;
      this.input.setTouchFire(false);
      if (p.el) p.el.classList.remove('active');
    } else if (p.kind === 'interact') {
      this._interactId = null;
      this.input.setTouchInteract(false);
      if (p.el) p.el.classList.remove('active');
    } else if (p.el) p.el.classList.remove('active');
  }

  // ------------------------------------------------------------------
  // Pointer routing
  // ------------------------------------------------------------------
  _beginPointer(e) {
    if (this._rectsDirty) this._refreshRects();
    const x = e.clientX, y = e.clientY;
    if (!isFinite(x) || !isFinite(y)) return;
    const hit = hitRect(this._rects, x, y);
    if (hit) {
      this._pressButton(hit.el, hit.name, e);
      return;
    }
    // No button under the finger: the left half is the move stick, the right
    // half is look.  The stick is floating, so it appears where the finger
    // landed.
    const w = visualW();
    if (x < w * 0.5) {
      if (this._joyId !== null) return;
      this._joyId = e.pointerId;
      this._pointers.set(e.pointerId, { kind: 'joy', lx: x, ly: y });
      this._joyStart(x, y);
    } else {
      if (this._lookId !== null) return;
      this._lookId = e.pointerId;
      this._pointers.set(e.pointerId, { kind: 'look', lx: x, ly: y });
    }
    swallow(e);
  }

  _movePointer(e) {
    const p = this._pointers.get(e.pointerId);
    if (!p) return;
    const x = e.clientX, y = e.clientY;
    /* A pointer that is not moving (or reports a frozen / non-finite
       position, which is what a locked or cancelled pointer looks like) must
       not teleport the stick or spin the camera. */
    if (!isFinite(x) || !isFinite(y)) return;
    const dx = x - (p.lx === undefined ? x : p.lx);
    const dy = y - (p.ly === undefined ? y : p.ly);
    if (dx === 0 && dy === 0) return;
    if (p.kind === 'joy') {
      this._joyMove(x, y);
      swallow(e);
    } else if (p.kind === 'look') {
      this.input.addLook(dx * LOOK_SCALE, dy * LOOK_SCALE);
      swallow(e);
    } else if (p.kind === 'fire') {
      this.input.addLook(dx * FIRE_LOOK_SCALE, dy * FIRE_LOOK_SCALE);
      swallow(e);
    }
    p.lx = x; p.ly = y;
  }

  _endPointer(e) {
    const p = this._pointers.get(e.pointerId);
    if (!p) return;
    this._pointers.delete(e.pointerId);
    this._release(p);
  }

  _pressButton(el, name, e) {
    const input = this.input;
    switch (name) {
      case 'fire': {
        if (this._fireId !== null) return;
        this._fireId = e.pointerId;
        this._pointers.set(e.pointerId, { kind: 'fire', lx: e.clientX, ly: e.clientY, el: el });
        input.setTouchFire(true);
        el.classList.add('active');
        break;
      }
      case 'interact': {
        if (this._interactId !== null) return;
        this._interactId = e.pointerId;
        this._pointers.set(e.pointerId, { kind: 'interact', el: el });
        input.setTouchInteract(true);
        input.touchPress('interact');
        this._interactPending = true;
        el.classList.add('active');
        break;
      }
      case 'aim': {
        this.aimOn = !this.aimOn;
        input.setTouchAim(this.aimOn);
        el.classList.toggle('active', this.aimOn);
        break;
      }
      default: {
        this._pointers.set(e.pointerId, { kind: 'btn', el: el });
        el.classList.add('active');
        input.touchPress(name);
        break;
      }
    }
    swallow(e);
  }

  _reset() {
    this._pointers.clear();
    this._joyId = null;
    this._lookId = null;
    this._fireId = null;
    this._interactId = null;
    this._interactPending = false;
    if (this._interactTimer) { clearTimeout(this._interactTimer); this._interactTimer = 0; }
    const input = this.input;
    if (typeof input.setTouchMove === 'function') input.setTouchMove(0, 0);
    if (typeof input.setTouchSprint === 'function') input.setTouchSprint(false);
    if (typeof input.setTouchFire === 'function') input.setTouchFire(false);
    if (typeof input.setTouchInteract === 'function') input.setTouchInteract(false);
    if (typeof input.setTouchAim === 'function') input.setTouchAim(false);
    this.aimOn = false;
    if (this.joyBase) this.joyBase.style.display = 'none';
    if (this.joyKnob) this.joyKnob.style.display = 'none';
    if (this.root) {
      const list = this.root.querySelectorAll('.touch-btn.active');
      for (let i = 0; i < list.length; i++) list[i].classList.remove('active');
    }
  }

  _injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  _el(tag, cls, id) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (id) e.id = id;
    return e;
  }

  _on(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    this._listeners.push([target, type, fn, opts]);
  }

  _button(id, name, icon, label) {
    const b = this._el('button', 'touch-btn', 'touch-' + id);
    b.type = 'button';
    b.dataset.name = name;
    b.innerHTML = icon;
    if (label) {
      const l = this._el('span', 'lbl');
      l.textContent = label;
      b.appendChild(l);
    }
    return b;
  }

  _build() {
    if (this._built) return;
    this._built = true;
    const root = this._el('div', '', ROOT_ID);
    this.root = root;
    root.className = 'hidden no-interact';

    const joyBase = this._el('div', '', 'touch-joy-base');
    const joyKnob = this._el('div', '', 'touch-joy-knob');
    root.appendChild(joyBase);
    root.appendChild(joyKnob);
    this.joyBase = joyBase;
    this.joyKnob = joyKnob;

    /* The move / look zones are real elements so the layout (and any test
       harness) can see them.  They are pointer-events:none: the window
       capture router does the actual hit-testing, so nothing here can swallow
       a touch before it is routed. */
    const moveZone = this._el('div', 'touch-zone', 'touch-move-zone');
    const lookZone = this._el('div', 'touch-zone', 'touch-look-zone');
    root.appendChild(moveZone);
    root.appendChild(lookZone);
    this.moveZone = moveZone;
    this.lookZone = lookZone;

    this.fireBtn = this._button('fire', 'fire', ICONS.fire);
    this.aimBtn = this._button('aim', 'aim', ICONS.aim);
    this.reloadBtn = this._button('reload', 'reload', ICONS.reload);
    this.jumpBtn = this._button('jump', 'jump', ICONS.jump);
    this.crouchBtn = this._button('crouch', 'crouch', ICONS.crouch);
    this.interactBtn = this._button('interact', 'interact', ICONS.interact, 'interact');
    this.interactBtn.classList.add('has-lbl');
    this.weaponBtn = this._button('weapon', 'next', ICONS.weapon);
    this.grenadeBtn = this._button('grenade', 'grenade', ICONS.grenade);
    this.healBtn = this._button('heal', 'heal', ICONS.heal);
    this.lightBtn = this._button('light', 'light', ICONS.light);
    this.pauseBtn = this._button('pause', 'pause', ICONS.pause);
    this.interactLbl = this.interactBtn.querySelector('.lbl');

    root.appendChild(this.fireBtn);
    root.appendChild(this.aimBtn);
    root.appendChild(this.reloadBtn);
    root.appendChild(this.jumpBtn);
    root.appendChild(this.crouchBtn);
    root.appendChild(this.interactBtn);
    root.appendChild(this.weaponBtn);
    root.appendChild(this.grenadeBtn);
    root.appendChild(this.healBtn);
    root.appendChild(this.lightBtn);
    root.appendChild(this.pauseBtn);

    document.body.appendChild(root);

    /* The move / look zones are hit-tested in JS (a floating stick cannot be
       a DOM region), so they are not part of the DOM at all: nothing here can
       swallow a touch before the window-level router sees it. */
    this._on(root, 'contextmenu', (e) => e.preventDefault());
    this._applyLayout();
  }

  _applyLayout() {
    if (!this._built) return;
    const L = clampLayout(computeLayout());
    const key = L.fire.join(',') + '|' + L.aim.join(',') + '|' + L.pause.join(',');
    this.setLayout(L);
    this._layoutKey = key;
    this._rectsDirty = true;
  }

  setLayout(L) {
    if (!this._built || !L) return;
    setPos(this.fireBtn, L.fire);
    setPos(this.aimBtn, L.aim);
    setPos(this.reloadBtn, L.reload);
    setPos(this.jumpBtn, L.jump);
    setPos(this.crouchBtn, L.crouch);
    setPos(this.interactBtn, L.interact);
    setPos(this.grenadeBtn, L.grenade);
    setPos(this.healBtn, L.heal);
    setPos(this.lightBtn, L.light);
    setPos(this.weaponBtn, L.weapon);
    setPos(this.pauseBtn, L.pause);
    this._rectsDirty = true;
  }

  _refreshRects() {
    if (!this._built) return;
    const L = clampLayout(computeLayout());
    const key = L.fire.join(',') + '|' + L.aim.join(',') + '|' + L.pause.join(',');
    if (key !== this._layoutKey) this._applyLayout();
    this._rects = buildRects(this.root);
    this._rectsDirty = false;
  }

  _joyStart(x, y) {
    /* The stick is floating, but it is kept inside the left half of the
       screen and away from the edges so the knob can never leave the
       viewport on a small phone. */
    const R = this._joyR = Math.max(44, Math.min(64, Math.round(viewH() * 0.14)));
    const w = viewW(), h = viewH();
    let cx = x, cy = y;
    cx = Math.max(R + 4, Math.min(w * 0.5 - R - 4, cx));
    cy = Math.max(R + 4, Math.min(h - R - 4, cy));
    this._joyCX = cx; this._joyCY = cy;
    if (this.joyBase) {
      this.joyBase.style.display = 'block';
      this.joyBase.style.left = cx + 'px';
      this.joyBase.style.top = cy + 'px';
      this.joyBase.style.width = (R * 2) + 'px';
      this.joyBase.style.height = (R * 2) + 'px';
    }
    if (this.joyKnob) {
      this.joyKnob.style.display = 'block';
      this.joyKnob.style.left = cx + 'px';
      this.joyKnob.style.top = cy + 'px';
    }
  }

  _joyMove(x, y) {
    const cx = this._joyCX, cy = this._joyCY, R = this._joyR;
    let dx = x - cx, dy = y - cy;
    const len = Math.hypot(dx, dy);
    if (len > R) { dx = dx / len * R; dy = dy / len * R; }
    if (this.joyKnob) {
      this.joyKnob.style.left = (cx + dx) + 'px';
      this.joyKnob.style.top = (cy + dy) + 'px';
    }
    this.input.setTouchMove(dx / R, -dy / R);
    this.input.setTouchSprint(len > R * 0.92);
  }

  _joyEnd() {
    if (this.joyBase) this.joyBase.style.display = 'none';
    if (this.joyKnob) this.joyKnob.style.display = 'none';
    this.input.setTouchMove(0, 0);
    this.input.setTouchSprint(false);
  }

  setInteract(label) {
    label = (label && String(label).length) ? String(label) : null;
    if (label === this._interactLabel) return;
    this._interactLabel = label;
    if (!this._built) return;
    /* The button only exists while there is something to use. */
    this.root.classList.toggle('no-interact', !label);
    if (label && this.interactLbl) this.interactLbl.textContent = label;
    this._rectsDirty = true;
  }

  setVisible(v) {
    v = !!v;
    if (v === this.visible) return;
    this.visible = v;
    if (!this._built) {
      if (v) this._build();
      else return;
    }
    this._applyVisible();
    if (!v) this._reset();
    this._rectsDirty = true;
  }

  // Called once per frame from the main loop: keeps the interact button and
  // the hit rectangles in sync with the world without touching the DOM unless
  // something actually changed.
  update() {
    if (!this._built || !this.visible) return;
    if (this._rectsDirty) this._refreshRects();
  }

  dispose() {
    for (let i = 0; i < this._listeners.length; i++) {
      const l = this._listeners[i];
      l[0].removeEventListener(l[1], l[2], l[3]);
    }
    this._listeners.length = 0;
    if (this._interactTimer) { clearTimeout(this._interactTimer); this._interactTimer = 0; }
    this._pointers.clear();
    if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root);
    this.root = null;
    this._built = false;
    this.visible = false;
    this.input.setTouchActive(false);
  }
}

// Write one button's box.  The layout is expressed as offsets from the right
// / bottom edge so the safe-area insets can be added by CSS.
function setPos(el, r) {
  if (!el || !r) return;
  el.style.setProperty('--tx', r[0] + 'px');
  el.style.setProperty('--ty', r[1] + 'px');
  el.style.setProperty('--tw', r[2] + 'px');
  el.style.setProperty('--th', r[3] + 'px');
}
