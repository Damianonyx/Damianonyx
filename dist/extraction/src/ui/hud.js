import * as THREE from '../../vendor/three.module.js';
import { clamp, damp, angDiff, TAU } from '../core/math.js';

const FONT = '"Barlow Condensed","Roboto Condensed","Arial Narrow",sans-serif';
const BONE = '#e8e4dc';
const BONE_DIM = 'rgba(232,228,220,0.55)';
const AMBER = '#e8a33d';
const RED = '#c4362b';

/* soft type shadow — the only "backing" the HUD uses */
const SHADOW = '0 1px 3px rgba(0,0,0,0.85), 0 0 12px rgba(0,0,0,0.45)';
const SHADOW_SOFT = '0 1px 2px rgba(0,0,0,0.7)';

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();

function normAngle(a) {
  a %= TAU;
  if (a < 0) a += TAU;
  return a;
}

function smallCaps(str) {
  const s = String(str || '');
  return s.length > 1 ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : s.toUpperCase();
}

/* ------------------------------------------------------------------ *
 * Thin-line weapon outlines. Unit space: x -100..100, y -34..30.
 * Stroked paths only — stock, receiver, magazine, handguard, barrel,
 * optic, plus grip / pump / slide details per class.
 * ------------------------------------------------------------------ */
const WEAPON_PATHS = {
  rifle: [
    // stock + buttpad + cheek riser
    'M-100,-10 L-86,-10 L-80,-4 L-62,-4 L-62,8 L-88,8 L-100,14 Z',
    'M-100,-10 L-100,14',
    'M-84,-10 L-84,8',
    'M-78,-14 L-64,-14 L-64,-10 L-78,-10 Z',
    // receiver
    'M-62,-12 L-6,-12 L-6,8 L-62,8 Z',
    'M-56,-6 L-14,-6',
    'M-58,2 L-40,2',
    // magazine (curved)
    'M-40,8 L-22,8 L-19,26 Q-30,30 -41,26 Z',
    'M-36,10 L-34,25',
    // pistol grip
    'M-14,8 L-4,8 L-8,24 L-17,22 Z',
    // trigger guard
    'M-10,8 L-10,13 L-2,13 L-2,8',
    // handguard + rail + vents
    'M-6,-9 L52,-9 L52,5 L-6,5 Z',
    'M-6,-12 L52,-12',
    'M4,-12 L4,-9 M14,-12 L14,-9 M24,-12 L24,-9 M34,-12 L34,-9 M44,-12 L44,-9',
    'M2,-3 L44,-3 M2,1 L44,1',
    // barrel + muzzle
    'M52,-5 L88,-5 L88,1 L52,1 Z',
    'M88,-7 L96,-7 L96,3 L88,3 Z',
    'M91,-7 L91,3 M94,-7 L94,3',
    // front sight
    'M46,-12 L46,-17 L50,-17 L50,-12',
    // optic: riser, tube, mounts, lens
    'M-34,-12 L-34,-16 L-6,-16 L-6,-12',
    'M-42,-26 L-2,-26 Q4,-26 4,-21 L4,-19 Q4,-16 -2,-16 L-42,-16 Q-48,-16 -48,-21 L-48,-23 Q-48,-26 -42,-26 Z',
    'M-38,-16 L-38,-12 M-12,-16 L-12,-12',
    'M-44,-24 L-44,-18',
    // charging handle + ejection port
    'M-62,-14 L-56,-14 L-56,-12 L-62,-12 Z',
    'M-30,-10 L-18,-10 L-18,-4 L-30,-4 Z'
  ],
  shotgun: [
    // stock
    'M-100,-8 L-84,-8 L-76,-2 L-60,-2 L-60,8 L-86,8 L-100,16 Z',
    'M-100,-8 L-100,16',
    'M-80,-8 L-80,8',
    // receiver
    'M-60,-10 L-14,-10 L-14,8 L-60,8 Z',
    'M-54,-4 L-20,-4',
    'M-56,3 L-44,3',
    // trigger guard + grip
    'M-16,8 L-16,13 L-8,13 L-8,8',
    'M-12,8 L-6,8 L-9,20 L-16,18 Z',
    // tube magazine (under barrel)
    'M-6,4 L58,4 L58,9 L-6,9 Z',
    'M50,4 L50,9',
    // pump / forend
    'M6,-9 L34,-9 L36,4 L4,4 Z',
    'M10,-9 L10,4 M16,-9 L16,4 M22,-9 L22,4 M28,-9 L28,4',
    // barrel + muzzle
    'M-6,-8 L86,-8 L86,-3 L-6,-3 Z',
    'M86,-10 L94,-10 L94,-1 L86,-1 Z',
    // bead sight
    'M78,-8 L78,-12 L81,-12 L81,-8',
    // shell carrier
    'M-58,8 L-58,14 M-52,8 L-52,14 M-46,8 L-46,14'
  ],
  pistol: [
    // slide
    'M-46,-14 L34,-14 L46,-8 L46,-2 L-46,-2 Z',
    'M-40,-10 L28,-10',
    // serrations
    'M-42,-14 L-42,-2 M-37,-14 L-37,-2 M-32,-14 L-32,-2',
    'M30,-13 L30,-3 M35,-12 L35,-3 M40,-11 L40,-3',
    // frame
    'M-46,-2 L46,-2 L46,2 L-14,2 L-18,6 L-46,6 Z',
    // trigger guard + trigger
    'M-14,2 L-14,14 L2,14 L2,2',
    'M-6,2 L-6,9',
    // grip
    'M-42,6 L-18,6 L-24,30 L-48,26 Z',
    'M-40,12 L-22,12 M-41,18 L-23,18 M-42,24 L-24,24',
    // muzzle
    'M46,-9 L50,-9 L50,-3 L46,-3 Z',
    // rear sight + optic
    'M-44,-14 L-44,-18 L-38,-18 L-38,-14',
    'M-30,-18 L-30,-21 L-8,-21 L-8,-18',
    'M-34,-30 L-6,-30 Q-2,-30 -2,-26 L-2,-24 Q-2,-21 -6,-21 L-34,-21 Q-38,-21 -38,-26 L-38,-27 Q-38,-30 -34,-30 Z'
  ]
};

export class Hud {
  constructor(G, canvas) {
    this.G = G;
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d', { alpha: true, desynchronized: true }) : null;
    this.visible = true;
    this.opacity = 1;
    this.w = 1; this.h = 1; this.dpr = 1; this.s = 1;
    this._tw = new Map();
    this._grads = new Map();
    this._base = 1;

    this._hp = 100; this._hpGhost = 100; this._hpGhostDelay = 0;
    this._hit = { t: 0, dur: 1, kill: false, head: false };
    this._arcs = [];
    this._toasts = [];
    this._banner = null;
    this._sub = null;
    this._hold = 0; this._holdKey = null; this._interact = null;
    this._flash = 0;
    this._stage = null;
    this._offs = [];
    /* Boss-bar fade: 1 while the boss lives, 0 once it is dead. */
    this._bossA = 1;

    /* objective fade tracking */
    this._objText = null;
    this._objT = 0;

    this._bind();
    const w = canvas && canvas.clientWidth ? canvas.clientWidth : (window.innerWidth || 1280);
    const h = canvas && canvas.clientHeight ? canvas.clientHeight : (window.innerHeight || 720);
    this.resize(w, h, Math.min(window.devicePixelRatio || 1, 2));
  }

  _bind() {
    const ev = this.G && this.G.events;
    if (!ev || typeof ev.on !== 'function') return;
    const on = (n, f) => { try { this._offs.push(ev.on(n, f)); } catch (e) {} };
    on('zombieHit', (d) => this._onHit(d, false));
    on('zombieDeath', (d) => this._onHit(d, true));
    on('playerHurt', (d) => this._onHurt(d));
    on('pickup', (d) => this._onPickup(d));
    on('message', (d) => this._onMessage(d));
    on('stage', (d) => { this._stage = d && d.id; });
    on('bossStart', () => { this._bossOn = true; });
    on('bossDeath', () => { this._bossOn = false; });
    on('reload', () => { this._flash = 1; });
    on('switch', () => { this._flash = 1; });
    on('civSaved', () => this.toast('CIVILIAN SAVED', 'Extraction count updated'));
    on('radio', (d) => this._onRadio(d));
    on('subtitle', (d) => this._onRadio(d));
  }

  _onHit(d, kill) {
    this._hit.t = kill ? 0.30 : 0.18;
    this._hit.dur = this._hit.t;
    this._hit.kill = !!kill;
    this._hit.head = !!(d && d.headshot);
  }

  _onHurt(d) {
    const p = this.G && this.G.player;
    if (!p || !p.pos) return;
    const fx = (d && d.fromX != null) ? d.fromX : p.pos.x;
    const fz = (d && d.fromZ != null) ? d.fromZ : p.pos.z;
    const dx = fx - p.pos.x, dz = fz - p.pos.z;
    const a = Math.atan2(dx, dz);
    const rel = angDiff(p.yaw, a);
    this._arcs.push({ a: -rel, t: 0, dur: 0.9, dmg: (d && d.dmg) || 0 });
    if (this._arcs.length > 6) this._arcs.shift();
  }

  _onPickup(d) {
    if (!d) return;
    const label = d.label || d.type || 'ITEM';
    const n = (d.n != null) ? (' +' + d.n) : '';
    this.toast(label + n, d.sub || '');
  }

  _onMessage(d) {
    if (!d) return;
    this.banner(d.text || '', d.sub || '', (d.time || 4));
  }

  _onRadio(d) {
    if (!d) return;
    this.say(d.text || d.sub || '', (d.time || 4));
  }

  /* Drop every piece of on-screen text: the current banner, the queued
     toasts and the current subtitle. Used by the demo between scenes so a
     message from the previous segment never bleeds into the next one. */
  clearMessages() {
    this._banner = null;
    this._sub = null;
    this._toasts.length = 0;
  }

  say(text, time) { this._sub = { text: String(text || ''), t: 0, dur: time || 4 }; }
  banner(title, sub, time) { this._banner = { title: String(title || ''), sub: String(sub || ''), t: 0, dur: time || 4 }; }
  toast(text, sub) {
    this._toasts.push({ text: String(text || ''), sub: String(sub || ''), t: 0, dur: 2.6 });
    if (this._toasts.length > 4) this._toasts.shift();
  }

  resize(w, h, dpr) {
    this.w = Math.max(1, w | 0);
    this.h = Math.max(1, h | 0);
    this.dpr = clamp(dpr || 1, 1, 2);
    if (this.canvas) {
      this.canvas.width = Math.round(this.w * this.dpr);
      this.canvas.height = Math.round(this.h * this.dpr);
      this.canvas.style.width = this.w + 'px';
      this.canvas.style.height = this.h + 'px';
    }
    /* scale purely from canvas height: 1080p = 1.0 */
    this.s = clamp(this.h / 1080, 0.5, 1.6);
    this._tw.clear();
    this._grads.clear();
  }

  update(dt) {
    const G = this.G;
    if (!G) return;
    const p = G.player;
    const maxHp = (p && p.maxHp) || 100;
    const hp = p ? clamp(p.hp, 0, maxHp) : maxHp;
    if (hp < this._hp - 0.001) { this._hpGhost = this._hp; this._hpGhostDelay = 0.5; }
    else if (hp > this._hp + 0.001) { this._hpGhost = hp; this._hpGhostDelay = 0; }
    this._hp = hp;
    if (this._hpGhostDelay > 0) this._hpGhostDelay -= dt;
    else this._hpGhost = damp(this._hpGhost, this._hp, 7, dt);

    if (this._hit.t > 0) this._hit.t = Math.max(0, this._hit.t - dt);
    for (let i = this._arcs.length - 1; i >= 0; i--) { const a = this._arcs[i]; a.t += dt; if (a.t >= a.dur) this._arcs.splice(i, 1); }
    for (let i = this._toasts.length - 1; i >= 0; i--) { const t = this._toasts[i]; t.t += dt; if (t.t >= t.dur) this._toasts.splice(i, 1); }
    if (this._banner) { this._banner.t += dt; if (this._banner.t >= this._banner.dur) this._banner = null; }
    if (this._sub) { this._sub.t += dt; if (this._sub.t >= this._sub.dur) this._sub = null; }
    if (this._flash > 0) this._flash = Math.max(0, this._flash - dt * 2.5);

    /* Boss bar: hold at full alpha while the boss lives, then fade out over
       0.6 s once it is dead (hp <= 0 or state 'death') so the empty bar does
       not sit on screen for the rest of the shot. */
    const b = G.boss;
    const bDead = !!b && (b.hp <= 0 || b.state === 'death');
    if (bDead) this._bossA = Math.max(0, this._bossA - dt / 0.6);
    else this._bossA = 1;

    /* objective change -> restart fade timer */
    const m = G.mission, obj = m && m.objective;
    const txt = obj ? (obj.text || '') : '';
    if (txt !== this._objText) { this._objText = txt; this._objT = 0; }
    else this._objT += dt;

    this._updateInteract(dt);
  }

  _updateInteract(dt) {
    const G = this.G;
    const p = G.player;
    const I = p && p.interact;
    if (!I || !I.available || !I.label) {
      this._interact = null;
      this._hold = 0;
      this._holdKey = null;
      return;
    }
    this._interact = I;
    this._hold = I.progress || 0;
    this._holdKey = I.target || null;
  }

  /* ---------------- visibility / opacity ---------------- */

  _cineHide() {
    const G = this.G;
    if (!G || !G.demo) return false;
    const shot = G.demo.shot || G.demo.cine || G.demo.current;
    return !!(shot && shot.hideHud);
  }

  _letterbox() {
    const G = this.G;
    if (!G || !G.gfx) return 0;
    // The bars live on gfx.cinema.letterbox (pipeline.js scales it by 0.15);
    // gfx.letterbox does not exist.
    const c = G.gfx.cinema;
    const lb = c ? c.letterbox : 0;
    return typeof lb === 'number' ? lb : 0;
  }

  _computeBase() {
    const G = this.G;
    const demo = !!(G && G.demo);
    let a = 1;
    if (this._cineHide()) a = 0;
    else {
      const lb = this._letterbox();
      // While the bars are up the HUD must be gone, not cut in half: fade it
      // out completely by the time the bars reach their 0.12 full height.
      a *= 1 - clamp(lb / 0.12, 0, 1);
      if (a > 0 && demo) a = Math.min(a, 0.8);
    }
    this._base = clamp(a, 0, 1) * this.opacity;
    return this._base;
  }

  _demoOnly() {
    const G = this.G;
    return !!(G && G.demo) && !this._cineHide() && this._letterbox() <= 0.001;
  }

  draw() {
    const ctx = this.ctx;
    if (!ctx) return;
    /* Always clear first: the demo overlay is painted on top of this canvas
       every frame, so a skipped clear would let stale HUD pixels accumulate
       into solid black. */
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    if (!this.visible || this.opacity <= 0.001) return;
    const base = this._computeBase();
    if (base <= 0.002) return;
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const demo = this._demoOnly();
    if (!demo) {
      this._drawCompass(ctx);
      this._drawObjective(ctx);
      this._drawWorldMarker(ctx);
    }
    this._drawCrosshair(ctx);
    this._drawHealth(ctx);
    this._drawWeapon(ctx);
    if (!demo) {
      this._drawCarry(ctx);
      this._drawToasts(ctx);
      this._drawBanner(ctx);
      this._drawSubtitle(ctx);
    }
    this._drawBoss(ctx);
    this._drawArcs(ctx);
  }

  _a(v) { return clamp(v, 0, 1) * this._base; }

  _font(ctx, size, weight) { ctx.font = (weight || 400) + ' ' + size + 'px ' + FONT; }

  _measure(ctx, str, size, weight) {
    const key = (weight || 400) + '|' + size + '|' + str;
    let w = this._tw.get(key);
    if (w === undefined) { this._font(ctx, size, weight); w = ctx.measureText(str).width; this._tw.set(key, w); }
    return w;
  }

  _text(ctx, str, x, y, o) {
    o = o || {};
    const size = o.size || 14, weight = o.weight || 400, color = o.color || BONE;
    const align = o.align || 'left', track = o.track || 0, alpha = (o.alpha != null) ? o.alpha : 1;
    if (alpha <= 0 || !str) return;
    this._font(ctx, size, weight);
    ctx.fillStyle = color;
    ctx.textBaseline = o.baseline || 'alphabetic';
    ctx.shadowColor = o.shadow != null ? o.shadow : SHADOW;
    ctx.shadowBlur = o.shadowBlur != null ? o.shadowBlur * this.s : 6 * this.s;
    ctx.shadowOffsetY = 1 * this.s;
    if (track > 0) {
      let total = 0; const n = str.length;
      for (let i = 0; i < n; i++) total += this._measure(ctx, str[i], size, weight);
      total += track * (n - 1);
      let sx = x;
      if (align === 'center') sx = x - total / 2;
      else if (align === 'right') sx = x - total;
      ctx.textAlign = 'left';
      ctx.globalAlpha = this._a(alpha);
      for (let i = 0; i < n; i++) { const ch = str[i]; ctx.fillText(ch, sx, y); sx += this._measure(ctx, ch, size, weight) + track; }
    } else {
      ctx.textAlign = align;
      ctx.globalAlpha = this._a(alpha);
      ctx.fillText(str, x, y);
    }
    ctx.globalAlpha = 1;
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
  }

  _wrapText(ctx, str, x, y, maxW, size, o) {
    o = o || {};
    const words = String(str).split(' ');
    let line = '', yy = y, lines = 0;
    const lh = o.lineHeight || size * 1.2;
    for (let i = 0; i < words.length; i++) {
      const test = line ? line + ' ' + words[i] : words[i];
      if (this._measure(ctx, test, size, o.weight || 400) > maxW && line) {
        this._text(ctx, line, x, yy, o);
        yy += lh; line = words[i]; lines++;
        if (lines >= 2) return;
      } else line = test;
    }
    if (line && lines < 2) this._text(ctx, line, x, yy, o);
  }

  _rect(ctx, x, y, w, h, color, alpha) {
    if (w <= 0 || h <= 0) return;
    ctx.globalAlpha = this._a(alpha);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 1;
  }

  _line(ctx, x1, y1, x2, y2, color, width, alpha) {
    ctx.globalAlpha = this._a(alpha);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /* hairline rule with soft shadow instead of a gradient box */
  _rule(ctx, x, y, w, color, alpha, width) {
    const lw = width || 1 * this.s;
    ctx.globalAlpha = this._a(alpha);
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.shadowColor = 'rgba(0,0,0,0.7)';
    ctx.shadowBlur = 3 * this.s;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.stroke();
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  _figure(ctx, x, y, s, filled, alpha) {
    ctx.globalAlpha = this._a(alpha);
    ctx.fillStyle = filled ? AMBER : 'rgba(232,228,220,0.10)';
    ctx.strokeStyle = filled ? AMBER : BONE_DIM;
    ctx.lineWidth = 1 * s;
    ctx.beginPath(); ctx.arc(x, y - 7 * s, 2.8 * s, 0, TAU); filled ? ctx.fill() : ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - 3.6 * s, y - 2.6 * s); ctx.lineTo(x + 3.6 * s, y - 2.6 * s);
    ctx.lineTo(x + 4.4 * s, y + 7 * s); ctx.lineTo(x - 4.4 * s, y + 7 * s); ctx.closePath();
    filled ? ctx.fill() : ctx.stroke();
    ctx.globalAlpha = 1;
  }

  _diamond(ctx, x, y, r, color, alpha) {
    ctx.globalAlpha = this._a(alpha);
    ctx.strokeStyle = color; ctx.lineWidth = 1.2 * this.s;
    ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 4 * this.s;
    ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); ctx.stroke();
    ctx.globalAlpha = this._a(alpha * 0.6);
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r * 0.2, 0, TAU); ctx.fill();
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  _arrow(ctx, x, y, angle, color, alpha) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
    ctx.globalAlpha = this._a(alpha); ctx.fillStyle = color;
    ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 4 * this.s;
    const s = this.s;
    ctx.beginPath(); ctx.moveTo(8 * s, 0); ctx.lineTo(-5 * s, 5 * s); ctx.lineTo(-5 * s, -5 * s); ctx.closePath(); ctx.fill();
    ctx.restore(); ctx.globalAlpha = 1;
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0;
  }

  /* ---------------- compass ---------------- */

  _drawCompass(ctx) {
    const G = this.G, s = this.s, w = this.w;
    const cw = Math.min(320 * s, w * 0.5), ch = 16 * s;
    const cx = w / 2, x = cx - cw / 2, y = 18 * s;
    const p = G.player;
    const yaw = p ? (p.aimYaw !== undefined ? p.aimYaw : p.yaw) : 0;
    const heading = normAngle(Math.PI - yaw);
    const half = Math.PI * 0.42;
    const ppd = cw / (half * 2);

    this._rule(ctx, x, y + ch, cw, BONE_DIM, 0.4, 1 * s);

    for (let deg = -180; deg < 180; deg += 15) {
      const a = deg * Math.PI / 180;
      const d = angDiff(heading, a);
      if (Math.abs(d) > half) continue;
      const tx = cx + d * ppd;
      const isCard = deg % 90 === 0;
      const isMajor = deg % 45 === 0;
      const len = isCard ? 8 * s : isMajor ? 5 * s : 3 * s;
      this._line(ctx, tx, y + ch, tx, y + ch - len, isCard ? BONE : BONE_DIM, isCard ? 1.2 * s : 1 * s, isCard ? 0.85 : 0.4);
      if (isCard) {
        const names = ['N', 'E', 'S', 'W'];
        const idx = ((deg / 90) % 4 + 4) % 4;
        this._text(ctx, names[idx], tx, y + ch - len - 4 * s, { size: 10 * s, weight: 600, color: deg === 0 ? AMBER : BONE, align: 'center', alpha: 0.85 });
      }
    }

    /* objective bearing pip */
    const m = G.mission, obj = m && m.objective;
    if (obj && obj.x != null && p && p.pos) {
      const bearing = Math.atan2(obj.x - p.pos.x, -(obj.z - p.pos.z));
      const d = angDiff(heading, bearing);
      if (Math.abs(d) < half) {
        const tx = cx + d * ppd;
        ctx.globalAlpha = this._a(0.9); ctx.fillStyle = AMBER;
        ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 3 * this.s;
        ctx.beginPath(); ctx.moveTo(tx, y + ch + 1 * s); ctx.lineTo(tx - 3 * s, y + ch + 6 * s); ctx.lineTo(tx + 3 * s, y + ch + 6 * s); ctx.closePath(); ctx.fill();
        ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
      }
    }

    /* centre caret */
    ctx.globalAlpha = this._a(0.85); ctx.fillStyle = AMBER;
    ctx.beginPath(); ctx.moveTo(cx, y + 1 * s); ctx.lineTo(cx - 3 * s, y - 4 * s); ctx.lineTo(cx + 3 * s, y - 4 * s); ctx.closePath(); ctx.fill();
    ctx.globalAlpha = 1;
  }

  /* ---------------- objective (top left, one line) ---------------- */

  _drawObjective(ctx) {
    const G = this.G, m = G.mission;
    if (!m) return;
    const obj = m.objective;
    if (!obj || !obj.text) return;
    const s = this.s;
    const mx = this.w * 0.04, my = this.h * 0.04;

    /* fade to 35% six seconds after the objective changed */
    let a = 1;
    if (this._objT > 6) a = 0.35;
    else if (this._objT > 4.5) a = 1 - 0.65 * ((this._objT - 4.5) / 1.5);

    const y = my + 10 * s;
    /* small amber mark */
    ctx.globalAlpha = this._a(a * 0.95);
    ctx.fillStyle = AMBER;
    ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 4 * this.s;
    ctx.beginPath();
    ctx.moveTo(mx, y - 5 * s); ctx.lineTo(mx + 5 * s, y); ctx.lineTo(mx, y + 5 * s); ctx.lineTo(mx - 5 * s, y); ctx.closePath();
    ctx.fill();
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;

    const civs = G.civilians && G.civilians.list;
    let saved = 0;
    if (civs) for (let i = 0; i < civs.length; i++) { if (civs[i] && civs[i].state === 'saved') saved++; }
    const suffix = saved > 0 ? '   ' + saved + '/3' : '';

    this._text(ctx, obj.text + suffix, mx + 14 * s, y + 4 * s, {
      size: 14 * s, weight: 500, color: BONE, alpha: a, track: 0.4 * s
    });
  }

  /* ---------------- world marker ---------------- */

  _drawWorldMarker(ctx) {
    const G = this.G, m = G.mission;
    if (!m || !m.objective) return;
    const o = m.objective;
    if (o.x == null || o.z == null) return;
    const cam = G.camera;
    if (!cam) return;
    const p = G.player;
    const px = p ? p.pos.x : 0, py = p ? p.pos.y : 0, pz = p ? p.pos.z : 0;
    const dx = o.x - px, dy = (o.y || 0) - py, dz = o.z - pz;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist < 2.5) return;
    _v1.set(o.x, (o.y || 0) + 1.0, o.z);
    _v2.copy(_v1).applyMatrix4(cam.matrixWorldInverse);
    const behind = _v2.z > 0;
    _v3.copy(_v1).project(cam);
    let sx = (_v3.x * 0.5 + 0.5) * this.w;
    let sy = (-_v3.y * 0.5 + 0.5) * this.h;
    const s = this.s, margin = this.h * 0.07;
    const cx = this.w / 2, cy = this.h / 2;
    const off = behind || sx < margin || sx > this.w - margin || sy < margin || sy > this.h - margin;
    if (off) {
      let vx = behind ? cx - sx : sx - cx;
      let vy = behind ? cy - sy : sy - cy;
      let len = Math.hypot(vx, vy);
      if (len < 0.001) { vx = 0; vy = -1; len = 1; }
      vx /= len; vy /= len;
      const hw = Math.max(1, this.w / 2 - margin), hh = Math.max(1, this.h / 2 - margin);
      const tx = vx !== 0 ? hw / Math.abs(vx) : 1e9;
      const ty = vy !== 0 ? hh / Math.abs(vy) : 1e9;
      const tt = Math.min(tx, ty);
      sx = cx + vx * tt; sy = cy + vy * tt;
      this._arrow(ctx, sx, sy, Math.atan2(vy, vx), AMBER, 0.9);
      this._text(ctx, Math.round(dist) + ' m', sx, sy - 13 * s, { size: 11 * s, weight: 600, color: AMBER, align: 'center', alpha: 0.9 });
    } else {
      this._diamond(ctx, sx, sy, 7 * s, AMBER, 0.95);
      this._text(ctx, Math.round(dist) + ' m', sx, sy + 20 * s, { size: 11 * s, weight: 600, color: AMBER, align: 'center', alpha: 0.9 });
    }
  }

  /* ---------------- crosshair ---------------- */

  _drawCrosshair(ctx) {
    const G = this.G, wpn = G.weapons, p = G.player;
    const cx = this.w / 2, cy = this.h / 2, s = this.s;
    /* Crosshair scale: never below 1.0 so the reticle stays legible on a
       phone (this.s is 0.5 at 390 px tall), where 3 px lines vanish. */
    const cs = Math.max(this.s, 1.0);
    const aiming = !!(p && p.aiming);
    const onEnemy = !!(p && p.onEnemy);
    const col = onEnemy ? '#ff4a3a' : BONE;
    const spread = wpn ? clamp(wpn.spread || 0, 0, 1) : 0;
    const recoil = wpn ? clamp(wpn.recoil || 0, 0, 1) : 0;
    const gap = (4 + spread * 18 + recoil * 8) * cs;
    const len = Math.max(8, 6 * cs);
    const thick = Math.max(1.8, 1.2 * cs);
    const dotR = Math.max(1.6, 1.6 * cs);
    const ringR = aiming ? 11 * cs : 8 * cs;
    const OUTLINE = 'rgba(0,0,0,0.65)';

    ctx.shadowColor = 'rgba(0,0,0,0.8)'; ctx.shadowBlur = 3 * this.s;
    if (aiming) {
      /* dark outline first, bone on top */
      ctx.globalAlpha = this._a(0.65); ctx.strokeStyle = OUTLINE; ctx.lineWidth = thick + 2;
      ctx.beginPath(); ctx.arc(cx, cy, ringR, 0, TAU); ctx.stroke();
      ctx.globalAlpha = this._a(0.55); ctx.strokeStyle = col; ctx.lineWidth = Math.max(1.8, 1 * cs);
      ctx.beginPath(); ctx.arc(cx, cy, ringR, 0, TAU); ctx.stroke();
      /* round centre dot, outlined then filled */
      ctx.globalAlpha = this._a(0.65); ctx.fillStyle = OUTLINE;
      ctx.beginPath(); ctx.arc(cx, cy, dotR + 1, 0, TAU); ctx.fill();
      ctx.globalAlpha = this._a(0.95); ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(cx, cy, dotR, 0, TAU); ctx.fill();
    } else {
      /* four ticks: dark 2 px-wider pass underneath, bone on top */
      this._line(ctx, cx - gap - len, cy, cx - gap, cy, OUTLINE, thick + 2, 0.65);
      this._line(ctx, cx + gap, cy, cx + gap + len, cy, OUTLINE, thick + 2, 0.65);
      this._line(ctx, cx, cy - gap - len, cx, cy - gap, OUTLINE, thick + 2, 0.65);
      this._line(ctx, cx, cy + gap, cx, cy + gap + len, OUTLINE, thick + 2, 0.65);
      this._line(ctx, cx - gap - len, cy, cx - gap, cy, col, thick, 0.95);
      this._line(ctx, cx + gap, cy, cx + gap + len, cy, col, thick, 0.95);
      this._line(ctx, cx, cy - gap - len, cx, cy - gap, col, thick, 0.95);
      this._line(ctx, cx, cy + gap, cx, cy + gap + len, col, thick, 0.95);
      /* round centre dot, outlined then filled */
      ctx.globalAlpha = this._a(0.65); ctx.fillStyle = OUTLINE;
      ctx.beginPath(); ctx.arc(cx, cy, dotR + 1, 0, TAU); ctx.fill();
      ctx.globalAlpha = this._a(0.95); ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(cx, cy, dotR, 0, TAU); ctx.fill();
    }
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;

    if (this._hit.t > 0) {
      const k = this._hit.t / this._hit.dur;
      const alpha = clamp(k * 1.5, 0, 1);
      const size = (8 + (this._hit.head ? 3 : 0)) * cs;
      const th = Math.max(1.8, (this._hit.head ? 2.4 : 1.6) * cs);
      const hcol = this._hit.kill ? RED : col;
      const o = size * 0.55;
      this._line(ctx, cx - o, cy - o, cx + o, cy + o, OUTLINE, th + 2, alpha * 0.65);
      this._line(ctx, cx - o, cy + o, cx + o, cy - o, OUTLINE, th + 2, alpha * 0.65);
      this._line(ctx, cx - o, cy - o, cx + o, cy + o, hcol, th, alpha);
      this._line(ctx, cx - o, cy + o, cx + o, cy - o, hcol, th, alpha);
    }
    this._drawInteract(ctx, cx, cy);
  }

  _drawInteract(ctx, cx, cy) {
    const it = this._interact;
    if (!it) return;
    const s = this.s, y = cy + 48 * s;
    /* On touch there is no keyboard: drop the '[E] ' prefix. */
    const touch = !!(this.G && this.G.touch && this.G.touch.active);
    const label = it.label || 'INTERACT';
    const text = touch ? label : '[E] ' + label;
    const size = Math.max(13, 13 * s);
    const tw = this._measure(ctx, text, size, 600);
    const x = cx - tw / 2;
    this._text(ctx, text, cx, y, { size: size, weight: 600, color: BONE, align: 'center', alpha: 0.95, track: 0.5 * s });
    if (it.hold && it.hold > 0) {
      const prog = clamp(it.progress || 0, 0, 1);
      const rx = x - 14 * s, ry = y - 4 * s, rr = 6 * s;
      ctx.globalAlpha = this._a(0.35); ctx.strokeStyle = BONE_DIM; ctx.lineWidth = 1.4 * s;
      ctx.beginPath(); ctx.arc(rx, ry, rr, 0, TAU); ctx.stroke();
      ctx.globalAlpha = this._a(0.95); ctx.strokeStyle = AMBER; ctx.lineWidth = 1.8 * s;
      ctx.beginPath(); ctx.arc(rx, ry, rr, -Math.PI / 2, -Math.PI / 2 + TAU * prog); ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  /* ---------------- health (bottom left) ---------------- */

  _drawHealth(ctx) {
    const G = this.G, p = G.player;
    if (!p) return;
    const s = this.s;
    const mx = this.w * 0.04, my = this.h * 0.04;
    const bw = 180 * s;                 /* 180 px at 1080p */
    const x = mx, y = this.h - my - 14 * s;
    const maxHp = p.maxHp || 100;
    const frac = clamp(this._hp / maxHp, 0, 1);
    const gfrac = clamp(this._hpGhost / maxHp, 0, 1);
    const low = frac < 0.3;
    const pulse = low ? Math.pow(0.5 + 0.5 * Math.sin((G.time || 0) * 7.0), 3) : 0;

    /* label */
    this._text(ctx, 'HEALTH', x, y - 12 * s, { size: 9 * s, weight: 600, color: AMBER, track: 2 * s, alpha: 0.8 });

    /* 2 px track */
    this._rect(ctx, x, y, bw, 2 * s, 'rgba(232,228,220,0.14)', 1);
    /* ghost damage */
    if (gfrac > frac + 0.001) this._rect(ctx, x, y - 1 * s, bw * gfrac, 4 * s, RED, 0.4);
    /* 4 px fill */
    const col = low ? RED : BONE;
    this._rect(ctx, x, y - 1 * s, bw * frac, 4 * s, col, 0.92);
    if (pulse > 0) this._rect(ctx, x - 2 * s, y - 3 * s, bw * frac + 4 * s, 8 * s, RED, pulse * 0.16);

    /* number */
    const hpStr = String(Math.ceil(this._hp));
    const nx = x + bw + 12 * s;
    this._text(ctx, hpStr, nx, y + 4 * s, { size: 18 * s, weight: 600, color: low ? RED : BONE, alpha: 0.95 });
    const mw = this._measure(ctx, hpStr, 18 * s, 600);
    this._text(ctx, '/ ' + maxHp, nx + mw + 4 * s, y + 4 * s, { size: 10 * s, weight: 500, color: BONE_DIM, alpha: 0.65 });

    /* stamina hairline */
    const st = clamp((p.stamina != null ? p.stamina : 100) / 100, 0, 1);
    const sy = y + 12 * s, sw = 140 * s;
    const sAlpha = st < 0.995 ? 0.75 : 0.18;
    this._rect(ctx, x, sy, sw, 1 * s, 'rgba(232,228,220,0.10)', 1);
    this._rect(ctx, x, sy, sw * st, 1 * s, BONE, sAlpha);
  }

  /* ---------------- inventory helpers ---------------- */

  _invCount(inv, name) {
    if (!inv) return 0;
    if (typeof inv.count === 'function') { try { const v = inv.count(name); if (v != null) return v; } catch (e) {} }
    if (inv[name] != null) return inv[name];
    if (inv.items) { const it = inv.items[name]; if (it != null) return typeof it === 'number' ? it : (it.count || 0); }
    if (name === 'grenade' && inv.grenades != null) return inv.grenades;
    if (name === 'medkit' && inv.medkits != null) return inv.medkits;
    return 0;
  }

  /* ---------------- weapon outline ---------------- */

  _weaponOutline(ctx, kind, cx, cy, s, alpha) {
    const paths = WEAPON_PATHS[kind] || WEAPON_PATHS.rifle;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s * 0.62, s * 0.62);
    ctx.globalAlpha = this._a(alpha);
    ctx.strokeStyle = BONE;
    ctx.lineWidth = 1.6;
    ctx.shadowColor = 'rgba(0,0,0,0.75)';
    ctx.shadowBlur = 4;
    ctx.beginPath();
    for (let i = 0; i < paths.length; i++) {
      const p = new Path2D(paths[i]);
      ctx.stroke(p);
    }
    ctx.restore();
    ctx.globalAlpha = 1;
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0;
  }

  _iconGrenade(ctx, x, y, s, color, alpha) {
    ctx.globalAlpha = this._a(alpha); ctx.strokeStyle = color; ctx.lineWidth = 1.1 * s;
    ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 3 * this.s;
    ctx.beginPath(); ctx.arc(x, y, 4 * s, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 2.4 * s, y - 3.2 * s); ctx.lineTo(x + 4.8 * s, y - 6.4 * s); ctx.stroke();
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  _iconMed(ctx, x, y, s, color, alpha) {
    ctx.globalAlpha = this._a(alpha); ctx.strokeStyle = color; ctx.lineWidth = 1.1 * s;
    ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 3 * this.s;
    ctx.strokeRect(x - 4.5 * s, y - 4.5 * s, 9 * s, 9 * s);
    ctx.beginPath(); ctx.moveTo(x - 2.2 * s, y); ctx.lineTo(x + 2.2 * s, y); ctx.moveTo(x, y - 2.2 * s); ctx.lineTo(x, y + 2.2 * s); ctx.stroke();
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  /* ---------------- weapon (bottom right) ---------------- */

  _drawWeapon(ctx) {
    const G = this.G, wpn = G.weapons;
    if (!wpn) return;
    const s = this.s;
    const right = this.w - this.w * 0.04;
    const baseY = this.h - this.h * 0.04;
    const cur = (wpn.slots && wpn.slots[wpn.current]) || null;
    const kind = cur ? String(cur.id || '').replace('w_', '') : 'rifle';

    /* weapon name — small caps */
    const name = cur ? (cur.name || kind) : 'Rifle';
    const nameAlpha = 0.85 + this._flash * 0.15;
    this._text(ctx, smallCaps(name), right, baseY - 74 * s, { size: 11 * s, weight: 600, color: AMBER, align: 'right', track: 1.6 * s, alpha: nameAlpha });

    /* thin-line outline */
    this._weaponOutline(ctx, kind, right - 60 * s, baseY - 40 * s, s, 0.8);

    /* ammo */
    const mag = cur ? cur.mag : 0, reserve = cur ? cur.reserve : 0;
    const ammoY = baseY - 12 * s;
    const magStr = String(mag);
    this._text(ctx, magStr, right, ammoY, { size: 26 * s, weight: 700, color: mag === 0 ? RED : BONE, align: 'right', alpha: 0.95 });
    const mw = this._measure(ctx, magStr, 26 * s, 700);
    this._text(ctx, '/ ' + reserve, right - mw - 6 * s, ammoY, { size: 13 * s, weight: 500, color: BONE_DIM, align: 'right', alpha: 0.75 });

    /* fine line under ammo */
    const lineW = Math.max(mw + 60 * s, 120 * s);
    this._rule(ctx, right - lineW, ammoY + 8 * s, lineW, BONE_DIM, 0.35, 1 * s);

    /* reload progress on the line */
    if (wpn.reloading) {
      const t = clamp(wpn.reloadT || 0, 0, 1);
      this._rect(ctx, right - lineW, ammoY + 7 * s, lineW * t, 2 * s, AMBER, 0.9);
      this._text(ctx, 'RELOADING', right - lineW, ammoY + 22 * s, { size: 8 * s, weight: 600, color: AMBER, track: 1.4 * s, alpha: 0.8 });
    }

    /* grenade + medkit */
    const inv = G.inventory;
    const gren = this._invCount(inv, 'grenade');
    const med = this._invCount(inv, 'medkit');
    const gy = baseY + 22 * s;
    this._iconGrenade(ctx, right - 108 * s, gy, s, BONE, 0.75);
    this._text(ctx, '×' + gren, right - 98 * s, gy + 3 * s, { size: 11 * s, weight: 600, color: BONE, alpha: 0.8 });
    this._iconMed(ctx, right - 62 * s, gy, s, BONE, 0.75);
    this._text(ctx, '×' + med, right - 52 * s, gy + 3 * s, { size: 11 * s, weight: 600, color: BONE, alpha: 0.8 });

    /* slot pips */
    const activeIdx = wpn.current | 0;
    for (let i = 0; i < 3; i++) {
      const sx = right - 108 * s + i * 26 * s, sy = baseY + 36 * s;
      const on = i === activeIdx;
      this._rect(ctx, sx, sy, 18 * s, 2 * s, on ? AMBER : 'rgba(232,228,220,0.18)', on ? 0.95 : 1);
    }
  }

  /* ---------------- boss (bottom centre) ---------------- */

  _drawBoss(ctx) {
    const G = this.G, b = G.boss;
    if (!b || !b.active) return;
    const ba = this._bossA;
    if (ba === undefined || ba <= 0.002) return;
    const s = this.s, w = this.w, h = this.h;
    const bw = Math.min(420 * s, w * 0.6), bh = 3 * s;
    const x = w / 2 - bw / 2, y = h - h * 0.04 - 10 * s;

    /* name in letterspaced capitals */
    this._text(ctx, 'THE HARBINGER', w / 2, y - 10 * s, { size: 12 * s, weight: 600, color: BONE, align: 'center', track: 4 * s, alpha: 0.9 * ba });

    /* thin red bar */
    const frac = clamp((b.hp != null ? b.hp : 1) / (b.maxHp || 1), 0, 1);
    this._rect(ctx, x, y, bw, bh, 'rgba(232,228,220,0.12)', ba);
    this._rect(ctx, x, y, bw * frac, bh, RED, 0.9 * ba);

    /* two phase ticks */
    for (let i = 1; i <= 2; i++) {
      const nx = x + bw * i / 3;
      this._line(ctx, nx, y - 2 * s, nx, y + bh + 2 * s, 'rgba(8,10,13,0.9)', 1.5 * s, ba);
    }

    /* phase pips */
    const phase = b.phase || 1;
    for (let i = 0; i < 3; i++) {
      const px = w / 2 + (i - 1) * 18 * s;
      this._rect(ctx, px - 4 * s, y + bh + 6 * s, 8 * s, 2 * s, i < phase ? AMBER : 'rgba(232,228,220,0.15)', ba);
    }
    this._text(ctx, 'PHASE ' + phase, w / 2, y + bh + 18 * s, { size: 9 * s, weight: 600, color: AMBER, align: 'center', track: 1.6 * s, alpha: 0.75 * ba });
  }

  /* ---------------- carry ---------------- */

  _drawCarry(ctx) {
    const G = this.G, p = G.player, c = p && p.carrying;
    if (!c) return;
    const s = this.s;
    const x = this.w * 0.04, y = this.h - this.h * 0.04 - 64 * s, bw = 180 * s;
    this._text(ctx, 'CARRYING', x, y - 8 * s, { size: 9 * s, weight: 600, color: AMBER, track: 1.8 * s, alpha: 0.8 });
    this._text(ctx, c.name || 'CIVILIAN', x, y + 8 * s, { size: 13 * s, weight: 600, color: BONE, alpha: 0.95 });
    const hp = clamp((c.hp != null ? c.hp : 100) / (c.maxHp || 100), 0, 1);
    this._rect(ctx, x, y + 14 * s, bw, 2 * s, 'rgba(232,228,220,0.12)', 1);
    this._rect(ctx, x, y + 14 * s, bw * hp, 2 * s, hp < 0.3 ? RED : BONE, 0.9);
  }

  /* ---------------- toasts ---------------- */

  _drawToasts(ctx) {
    const s = this.s, right = this.w - this.w * 0.04;
    let y = this.h - this.h * 0.04 - 120 * s;
    for (let i = 0; i < this._toasts.length; i++) {
      const t = this._toasts[i];
      const k = t.t / t.dur;
      const a = k < 0.1 ? k / 0.1 : k > 0.8 ? (1 - k) / 0.2 : 1;
      this._rect(ctx, right - 3 * s, y - 10 * s, 2 * s, 14 * s, AMBER, 0.9 * a);
      this._text(ctx, t.text, right - 8 * s, y, { size: 12 * s, weight: 600, color: BONE, align: 'right', alpha: 0.95 * a, track: 0.6 * s });
      if (t.sub) this._text(ctx, t.sub, right - 8 * s, y + 12 * s, { size: 10 * s, weight: 500, color: BONE_DIM, align: 'right', alpha: 0.7 * a });
      y -= 26 * s;
    }
  }

  /* ---------------- banner ---------------- */

  _drawBanner(ctx) {
    const b = this._banner;
    if (!b) return;
    const s = this.s, k = b.t / b.dur;
    const a = k < 0.08 ? k / 0.08 : k > 0.85 ? (1 - k) / 0.15 : 1;
    const y = this.h * 0.30;
    this._text(ctx, b.title, this.w / 2, y, { size: Math.min(34 * s, this.w * 0.04), weight: 700, color: BONE, align: 'center', track: 6 * s, alpha: 0.95 * a });
    if (b.sub) this._text(ctx, b.sub, this.w / 2, y + 24 * s, { size: 13 * s, weight: 500, color: AMBER, align: 'center', track: 1.6 * s, alpha: 0.85 * a });
    const rw = Math.min(220 * s, this.w * 0.3);
    this._rule(ctx, this.w / 2 - rw, y - 18 * s, rw * 2, AMBER, 0.5 * a, 1 * s);
  }

  /* ---------------- subtitle ---------------- */

  _drawSubtitle(ctx) {
    const s = this._sub;
    if (!s) return;
    const k = s.t / s.dur;
    const a = k < 0.1 ? k / 0.1 : k > 0.8 ? (1 - k) / 0.2 : 1;
    const y = this.h - this.h * 0.04 - 40 * s, size = 13 * s;
    this._text(ctx, s.text, this.w / 2, y, { size: size, weight: 500, color: BONE, align: 'center', alpha: 0.95 * a });
  }

  /* ---------------- damage arcs ---------------- */

  _drawArcs(ctx) {
    const cx = this.w / 2, cy = this.h / 2, s = this.s;
    for (let i = 0; i < this._arcs.length; i++) {
      const a = this._arcs[i];
      const k = a.t / a.dur;
      if (k >= 1) continue;
      const alpha = (1 - k) * 0.85;
      const r = 70 * s, half = 0.32;
      const start = -Math.PI / 2 + a.a - half;
      const end = -Math.PI / 2 + a.a + half;
      ctx.globalAlpha = this._a(alpha); ctx.strokeStyle = RED; ctx.lineWidth = 4 * s;
      ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 4 * this.s;
      ctx.beginPath(); ctx.arc(cx, cy, r, start, end); ctx.stroke();
      ctx.globalAlpha = this._a(alpha * 0.5); ctx.lineWidth = 1.5 * s;
      ctx.beginPath(); ctx.arc(cx, cy, r - 8 * s, start, end); ctx.stroke();
      ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
    }
  }

  dispose() {
    for (let i = 0; i < this._offs.length; i++) { try { this._offs[i](); } catch (e) {} }
    this._offs.length = 0;
  }
}
