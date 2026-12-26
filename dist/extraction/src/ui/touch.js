const STYLE_ID = 'touch-controls-style';
const ROOT_ID = 'touch-root';

const CSS = `
#${ROOT_ID}{position:fixed;inset:0;z-index:60;pointer-events:none;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;font-family:'Segoe UI',system-ui,sans-serif;color:#cfe3d0;overflow:hidden}
#${ROOT_ID} *{box-sizing:border-box}
.touch-zone{position:absolute;pointer-events:auto;touch-action:none;z-index:1}
#touch-move-zone{left:0;bottom:0;width:46%;height:62%}
#touch-look-zone{right:0;top:0;width:54%;height:100%}
.touch-btn{position:absolute;pointer-events:auto;touch-action:none;z-index:2;display:flex;align-items:center;justify-content:center;border-radius:50%;border:1px solid rgba(180,220,180,.35);background:rgba(18,28,18,.42);color:#cfe3d0;backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(2px);box-shadow:inset 0 0 12px rgba(120,200,120,.12),0 2px 8px rgba(0,0,0,.4);padding:0;margin:0;cursor:pointer}
.touch-btn.active{background:rgba(120,200,120,.35);border-color:rgba(200,255,200,.7)}
.touch-btn svg{width:56%;height:56%;display:block}
.touch-btn .lbl{position:absolute;bottom:-15px;left:50%;transform:translateX(-50%);font-size:9px;letter-spacing:.08em;text-transform:uppercase;opacity:.75;white-space:nowrap;pointer-events:none}
#touch-joy-base{position:absolute;width:120px;height:120px;border-radius:50%;border:1px solid rgba(180,220,180,.3);background:rgba(18,28,18,.25);pointer-events:none;transform:translate(-50%,-50%);display:none;z-index:3}
#touch-joy-knob{position:absolute;width:52px;height:52px;border-radius:50%;background:rgba(160,220,160,.35);border:1px solid rgba(200,255,200,.5);pointer-events:none;transform:translate(-50%,-50%);display:none;z-index:3}
#touch-pause{top:calc(10px + env(safe-area-inset-top));right:calc(10px + env(safe-area-inset-right));width:48px;height:48px}
#touch-weapon{top:calc(66px + env(safe-area-inset-top));right:calc(10px + env(safe-area-inset-right));width:52px;height:52px}
#touch-fire{right:calc(18px + env(safe-area-inset-right));bottom:calc(22px + env(safe-area-inset-bottom));width:92px;height:92px}
#touch-aim{right:calc(120px + env(safe-area-inset-right));bottom:calc(28px + env(safe-area-inset-bottom));width:64px;height:64px}
#touch-reload{right:calc(26px + env(safe-area-inset-right));bottom:calc(126px + env(safe-area-inset-bottom));width:56px;height:56px}
#touch-jump{right:calc(118px + env(safe-area-inset-right));bottom:calc(118px + env(safe-area-inset-bottom));width:64px;height:64px}
#touch-crouch{right:calc(190px + env(safe-area-inset-right));bottom:calc(36px + env(safe-area-inset-bottom));width:56px;height:56px}
#touch-interact{right:calc(190px + env(safe-area-inset-right));bottom:calc(118px + env(safe-area-inset-bottom));width:64px;height:64px}
#touch-grenade{right:calc(196px + env(safe-area-inset-right));bottom:calc(190px + env(safe-area-inset-bottom));width:52px;height:52px}
#touch-heal{right:calc(258px + env(safe-area-inset-right));bottom:calc(150px + env(safe-area-inset-bottom));width:52px;height:52px}
#touch-light{right:calc(258px + env(safe-area-inset-right));bottom:calc(80px + env(safe-area-inset-bottom));width:48px;height:48px}
@media (orientation:portrait){
  #touch-fire{width:80px;height:80px;right:calc(14px + env(safe-area-inset-right));bottom:calc(18px + env(safe-area-inset-bottom))}
  #touch-aim{right:calc(104px + env(safe-area-inset-right));bottom:calc(24px + env(safe-area-inset-bottom));width:58px;height:58px}
  #touch-reload{right:calc(22px + env(safe-area-inset-right));bottom:calc(110px + env(safe-area-inset-bottom));width:50px;height:50px}
  #touch-jump{right:calc(104px + env(safe-area-inset-right));bottom:calc(104px + env(safe-area-inset-bottom));width:58px;height:58px}
  #touch-crouch{right:calc(170px + env(safe-area-inset-right));bottom:calc(30px + env(safe-area-inset-bottom));width:50px;height:50px}
  #touch-interact{right:calc(170px + env(safe-area-inset-right));bottom:calc(104px + env(safe-area-inset-bottom));width:58px;height:58px}
  #touch-grenade{right:calc(176px + env(safe-area-inset-right));bottom:calc(170px + env(safe-area-inset-bottom));width:48px;height:48px}
  #touch-heal{right:calc(232px + env(safe-area-inset-right));bottom:calc(134px + env(safe-area-inset-bottom));width:48px;height:48px}
  #touch-light{right:calc(232px + env(safe-area-inset-right));bottom:calc(72px + env(safe-area-inset-bottom));width:44px;height:44px}
  #touch-weapon{top:calc(60px + env(safe-area-inset-top));right:calc(10px + env(safe-area-inset-right));width:48px;height:48px}
  #touch-pause{top:calc(10px + env(safe-area-inset-top));right:calc(10px + env(safe-area-inset-right));width:44px;height:44px}
}
@media (max-height:420px){
  #touch-fire{width:76px;height:76px}
  #touch-aim{width:54px;height:54px}
  #touch-jump{width:54px;height:54px}
  #touch-interact{width:54px;height:54px}
}
`;

const ICONS = {
  fire: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>',
  aim: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/></svg>',
  reload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/></svg>',
  jump: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V6M6 12l6-6 6 6"/></svg>',
  crouch: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v13M6 12l6 6 6-6"/></svg>',
  interact: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12"/><path d="M11 11.5v-6a1.5 1.5 0 0 1 3 0V12"/><path d="M14 11.5v-4a1.5 1.5 0 0 1 3 0V14"/><path d="M17 12.5a1.5 1.5 0 0 1 3 0V16a6 6 0 0 1-6 6h-2a6 6 0 0 1-6-6v-3a1.5 1.5 0 0 1 3 0"/></svg>',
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
    const coarse =
      (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
      (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) ||
      (typeof window !== 'undefined' && 'ontouchstart' in window);
    if (!coarse) return;
    this.enabled = true;
    input.touchActive = true;
    this._injectStyle();
    this._build();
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
    const root = this._el('div', '', ROOT_ID);
    this.root = root;

    const moveZone = this._el('div', 'touch-zone', 'touch-move-zone');
    const lookZone = this._el('div', 'touch-zone', 'touch-look-zone');
    root.appendChild(moveZone);
    root.appendChild(lookZone);

    const joyBase = this._el('div', '', 'touch-joy-base');
    const joyKnob = this._el('div', '', 'touch-joy-knob');
    root.appendChild(joyBase);
    root.appendChild(joyKnob);
    this.joyBase = joyBase;
    this.joyKnob = joyKnob;

    this.fireBtn = this._button('fire', 'fire', ICONS.fire);
    this.aimBtn = this._button('aim', 'aim', ICONS.aim);
    this.reloadBtn = this._button('reload', 'reload', ICONS.reload);
    this.jumpBtn = this._button('jump', 'jump', ICONS.jump);
    this.crouchBtn = this._button('crouch', 'crouch', ICONS.crouch);
    this.interactBtn = this._button('interact', 'interact', ICONS.interact, 'interact');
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

    this._bindJoystick(moveZone);
    this._bindLook(lookZone);
    this._bindFire(this.fireBtn);
    this._bindTap(this.reloadBtn, 'reload');
    this._bindTap(this.jumpBtn, 'jump');
    this._bindTap(this.crouchBtn, 'crouch');
    this._bindTap(this.weaponBtn, 'next');
    this._bindTap(this.grenadeBtn, 'grenade');
    this._bindTap(this.healBtn, 'heal');
    this._bindTap(this.lightBtn, 'light');
    this._bindTap(this.pauseBtn, 'pause');
    this._bindHold(this.interactBtn, 'interact');
    this._bindAim(this.aimBtn);
    this._on(root, 'contextmenu', (e) => e.preventDefault());
  }

  _bindJoystick(zone) {
    let id = null, cx = 0, cy = 0;
    const R = 56;
    const base = this.joyBase, knob = this.joyKnob, input = this.input;
    this._on(zone, 'pointerdown', (e) => {
      if (id !== null) return;
      id = e.pointerId;
      try { zone.setPointerCapture(e.pointerId); } catch (err) {}
      cx = e.clientX; cy = e.clientY;
      base.style.display = 'block';
      knob.style.display = 'block';
      base.style.left = cx + 'px';
      base.style.top = cy + 'px';
      knob.style.left = cx + 'px';
      knob.style.top = cy + 'px';
      e.preventDefault();
    });
    this._on(zone, 'pointermove', (e) => {
      if (e.pointerId !== id) return;
      let dx = e.clientX - cx, dy = e.clientY - cy;
      const len = Math.hypot(dx, dy);
      if (len > R) { dx = dx / len * R; dy = dy / len * R; }
      knob.style.left = (cx + dx) + 'px';
      knob.style.top = (cy + dy) + 'px';
      input.setTouchMove(dx / R, -dy / R);
      input.setTouchSprint(len > R * 0.92);
      e.preventDefault();
    });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      base.style.display = 'none';
      knob.style.display = 'none';
      input.setTouchMove(0, 0);
      input.setTouchSprint(false);
    };
    this._on(zone, 'pointerup', end);
    this._on(zone, 'pointercancel', end);
  }

  _bindLook(zone) {
    let id = null, lx = 0, ly = 0;
    const input = this.input;
    this._on(zone, 'pointerdown', (e) => {
      if (id !== null) return;
      id = e.pointerId;
      try { zone.setPointerCapture(e.pointerId); } catch (err) {}
      lx = e.clientX; ly = e.clientY;
      e.preventDefault();
    });
    this._on(zone, 'pointermove', (e) => {
      if (e.pointerId !== id) return;
      input.addLook(e.clientX - lx, e.clientY - ly);
      lx = e.clientX; ly = e.clientY;
      e.preventDefault();
    });
    const end = (e) => { if (e.pointerId === id) id = null; };
    this._on(zone, 'pointerup', end);
    this._on(zone, 'pointercancel', end);
  }

  _bindFire(btn) {
    let id = null, lx = 0, ly = 0;
    const input = this.input;
    this._on(btn, 'pointerdown', (e) => {
      if (id !== null) return;
      id = e.pointerId;
      try { btn.setPointerCapture(e.pointerId); } catch (err) {}
      lx = e.clientX; ly = e.clientY;
      input.setTouchFire(true);
      btn.classList.add('active');
      e.preventDefault(); e.stopPropagation();
    });
    this._on(btn, 'pointermove', (e) => {
      if (e.pointerId !== id) return;
      input.addLook((e.clientX - lx) * 0.7, (e.clientY - ly) * 0.7);
      lx = e.clientX; ly = e.clientY;
      e.preventDefault();
    });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      input.setTouchFire(false);
      btn.classList.remove('active');
    };
    this._on(btn, 'pointerup', end);
    this._on(btn, 'pointercancel', end);
  }

  _bindTap(btn, name) {
    let id = null;
    const input = this.input;
    this._on(btn, 'pointerdown', (e) => {
      if (id !== null) return;
      id = e.pointerId;
      try { btn.setPointerCapture(e.pointerId); } catch (err) {}
      btn.classList.add('active');
      input.touchPress(name);
      e.preventDefault(); e.stopPropagation();
    });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      btn.classList.remove('active');
    };
    this._on(btn, 'pointerup', end);
    this._on(btn, 'pointercancel', end);
  }

  _bindHold(btn, name) {
    let id = null;
    const input = this.input;
    this._on(btn, 'pointerdown', (e) => {
      if (id !== null) return;
      id = e.pointerId;
      try { btn.setPointerCapture(e.pointerId); } catch (err) {}
      btn.classList.add('active');
      input.setTouchInteract(true);
      input.touchPress(name);
      e.preventDefault(); e.stopPropagation();
    });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      btn.classList.remove('active');
      input.setTouchInteract(false);
    };
    this._on(btn, 'pointerup', end);
    this._on(btn, 'pointercancel', end);
  }

  _bindAim(btn) {
    let id = null;
    const input = this.input;
    this._on(btn, 'pointerdown', (e) => {
      if (id !== null) return;
      id = e.pointerId;
      try { btn.setPointerCapture(e.pointerId); } catch (err) {}
      this.aimOn = !this.aimOn;
      input.setTouchAim(this.aimOn);
      btn.classList.toggle('active', this.aimOn);
      e.preventDefault(); e.stopPropagation();
    });
    const end = (e) => { if (e.pointerId === id) id = null; };
    this._on(btn, 'pointerup', end);
    this._on(btn, 'pointercancel', end);
  }

  setInteract(label) {
    if (!this.interactBtn) return;
    if (label) {
      this.interactBtn.style.display = 'flex';
      if (this.interactLbl) this.interactLbl.textContent = label;
    } else {
      this.interactBtn.style.display = 'none';
    }
  }

  setVisible(v) {
    if (this.root) this.root.style.display = v ? 'block' : 'none';
  }

  dispose() {
    for (let i = 0; i < this._listeners.length; i++) {
      const l = this._listeners[i];
      l[0].removeEventListener(l[1], l[2], l[3]);
    }
    this._listeners.length = 0;
    if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root);
    this.root = null;
    this.input.touchActive = false;
  }
}
