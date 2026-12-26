import * as THREE from 'three';
import { clamp, damp, angDiff, TAU } from '../core/math.js';

const FONT = '"Barlow Condensed","Roboto Condensed","Arial Narrow",sans-serif';
const BONE = '#e8e4dc';
const BONE_DIM = 'rgba(232,228,220,0.55)';
const AMBER = '#e8a33d';
const RED = '#c4362b';
const DARK = 'rgba(8,10,13,0.55)';

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();

function normAngle(a) {
  a %= TAU;
  if (a < 0) a += TAU;
  return a;
}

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
    const raw = Math.min(this.w / 1920, this.h / 1080);
    let s = clamp(raw, 0.62, 1.45);
    if (this.w < 900 || this.h < 560) s = Math.max(s, 0.78);
    this.s = s;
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

  draw() {
    const ctx = this.ctx;
    if (!ctx || !this.visible || this.opacity <= 0.001) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.textBaseline = 'alphabetic';
    this._base = this.opacity;
    this._drawCompass(ctx);
    this._drawObjective(ctx);
    this._drawWorldMarker(ctx);
    this._drawCrosshair(ctx);
    this._drawHealth(ctx);
    this._drawWeapon(ctx);
    this._drawBoss(ctx);
    this._drawCarry(ctx);
    this._drawToasts(ctx);
    this._drawBanner(ctx);
    this._drawSubtitle(ctx);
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

  _backing(ctx, x, y, w, h, alpha, flip) {
    if (w <= 0 || h <= 0) return;
    const key = 'b' + (x | 0) + ',' + (y | 0) + ',' + (w | 0) + ',' + (h | 0) + ',' + alpha + ',' + (flip ? 1 : 0);
    let g = this._grads.get(key);
    if (!g) {
      g = ctx.createLinearGradient(0, y, 0, y + h);
      if (flip) { g.addColorStop(0, 'rgba(8,10,13,0)'); g.addColorStop(1, 'rgba(8,10,13,' + alpha + ')'); }
      else { g.addColorStop(0, 'rgba(8,10,13,' + alpha + ')'); g.addColorStop(1, 'rgba(8,10,13,0)'); }
      this._grads.set(key, g);
    }
    ctx.globalAlpha = this._base;
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 1;
  }

  _figure(ctx, x, y, s, filled, alpha) {
    ctx.globalAlpha = this._a(alpha);
    ctx.fillStyle = filled ? AMBER : 'rgba(232,228,220,0.16)';
    ctx.strokeStyle = filled ? AMBER : BONE_DIM;
    ctx.lineWidth = 1.2 * s;
    ctx.beginPath(); ctx.arc(x, y - 8 * s, 3.2 * s, 0, TAU); filled ? ctx.fill() : ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - 4 * s, y - 3 * s); ctx.lineTo(x + 4 * s, y - 3 * s);
    ctx.lineTo(x + 5 * s, y + 8 * s); ctx.lineTo(x - 5 * s, y + 8 * s); ctx.closePath();
    filled ? ctx.fill() : ctx.stroke();
    ctx.globalAlpha = 1;
  }

  _diamond(ctx, x, y, r, color, alpha) {
    ctx.globalAlpha = this._a(alpha);
    ctx.strokeStyle = color; ctx.lineWidth = 1.6 * this.s;
    ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); ctx.stroke();
    ctx.globalAlpha = this._a(alpha * 0.6);
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r * 0.22, 0, TAU); ctx.fill();
    ctx.globalAlpha = 1;
  }

  _arrow(ctx, x, y, angle, color, alpha) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
    ctx.globalAlpha = this._a(alpha); ctx.fillStyle = color;
    const s = this.s;
    ctx.beginPath(); ctx.moveTo(9 * s, 0); ctx.lineTo(-6 * s, 6 * s); ctx.lineTo(-6 * s, -6 * s); ctx.closePath(); ctx.fill();
    ctx.restore(); ctx.globalAlpha = 1;
  }

  _drawCompass(ctx) {
    const G = this.G, s = this.s, w = this.w;
    const cw = Math.min(460 * s, w * 0.62), ch = 28 * s;
    const cx = w / 2, x = cx - cw / 2, y = 14 * s;
    this._backing(ctx, x - 12 * s, y - 8 * s, cw + 24 * s, ch + 30 * s, 0.5, false);
    const p = G.player;
    const yaw = p ? (p.aimYaw !== undefined ? p.aimYaw : p.yaw) : 0;
    const heading = normAngle(Math.PI - yaw);
    const half = Math.PI * 0.42;
    const ppd = cw / (half * 2);
    this._line(ctx, x, y + ch, x + cw, y + ch, BONE_DIM, 1 * s, 0.35);
    for (let deg = -180; deg < 180; deg += 15) {
      const a = deg * Math.PI / 180;
      const d = angDiff(heading, a);
      if (Math.abs(d) > half) continue;
      const tx = cx + d * ppd;
      const isCard = deg % 90 === 0;
      const isMajor = deg % 45 === 0;
      const len = isCard ? 10 * s : isMajor ? 7 * s : 4 * s;
      this._line(ctx, tx, y + ch, tx, y + ch - len, isCard ? BONE : BONE_DIM, isCard ? 1.6 * s : 1 * s, isCard ? 0.9 : 0.45);
      if (isCard) {
        const names = ['N', 'E', 'S', 'W'];
        const idx = ((deg / 90) % 4 + 4) % 4;
        this._text(ctx, names[idx], tx, y + ch - len - 5 * s, { size: 12 * s, weight: 700, color: deg === 0 ? AMBER : BONE, align: 'center', alpha: 0.9 });
      }
    }
    const m = G.mission, obj = m && m.objective;
    if (obj && obj.x != null && p && p.pos) {
      const bearing = Math.atan2(obj.x - p.pos.x, -(obj.z - p.pos.z));
      const d = angDiff(heading, bearing);
      if (Math.abs(d) < half) {
        const tx = cx + d * ppd;
        ctx.globalAlpha = this._a(0.95); ctx.fillStyle = AMBER;
        ctx.beginPath(); ctx.moveTo(tx, y + ch + 2 * s); ctx.lineTo(tx - 4 * s, y + ch + 8 * s); ctx.lineTo(tx + 4 * s, y + ch + 8 * s); ctx.closePath(); ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
    ctx.globalAlpha = this._a(0.9); ctx.fillStyle = AMBER;
    ctx.beginPath(); ctx.moveTo(cx, y - 2 * s); ctx.lineTo(cx - 4 * s, y - 8 * s); ctx.lineTo(cx + 4 * s, y - 8 * s); ctx.closePath(); ctx.fill();
    ctx.globalAlpha = 1;
    const deg = Math.round(heading * 180 / Math.PI) % 360;
    const card = ['N', 'E', 'S', 'W'][Math.round(deg / 90) % 4];
    this._text(ctx, card + ' ' + String(deg).padStart(3, '0'), cx, y + ch + 20 * s, { size: 10 * s, weight: 600, color: BONE_DIM, align: 'center', track: 1.5 * s, alpha: 0.7 });
  }

  _drawObjective(ctx) {
    const G = this.G, m = G.mission;
    if (!m) return;
    const obj = m.objective;
    if (!obj || !obj.text) return;
    const s = this.s;
    const x = 36 * s, y = 34 * s;
    const w = Math.min(430 * s, this.w * 0.52);
    this._backing(ctx, x - 14 * s, y - 18 * s, w + 28 * s, 104 * s, 0.55, false);
    this._text(ctx, 'OBJECTIVE', x, y, { size: 10 * s, weight: 600, color: AMBER, track: 2.6 * s, alpha: 0.9 });
    this._text(ctx, 'LAST EXTRACTION', x, y + 19 * s, { size: 14 * s, weight: 600, color: BONE, alpha: 0.7, track: 1.4 * s });
    this._wrapText(ctx, obj.text, x, y + 40 * s, w - 90 * s, 16 * s, { size: 16 * s, weight: 500, color: BONE, alpha: 0.95, lineHeight: 19 * s });
    const civs = G.civilians && G.civilians.list;
    let saved = 0;
    if (civs) for (let i = 0; i < civs.length; i++) { if (civs[i] && civs[i].state === 'saved') saved++; }
    const ix = x + w - 70 * s, iy = y + 58 * s;
    for (let i = 0; i < 3; i++) this._figure(ctx, ix + i * 22 * s, iy, s, i < saved, i < saved ? 0.95 : 0.5);
    this._text(ctx, saved + '/3', ix + 66 * s, iy + 4 * s, { size: 11 * s, weight: 600, color: BONE_DIM, alpha: 0.7 });
  }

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
    const s = this.s, margin = 76 * s;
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
      this._text(ctx, Math.round(dist) + ' m', sx, sy - 16 * s, { size: 12 * s, weight: 600, color: AMBER, align: 'center', alpha: 0.9 });
    } else {
      this._diamond(ctx, sx, sy, 9 * s, AMBER, 0.95);
      this._text(ctx, Math.round(dist) + ' m', sx, sy + 24 * s, { size: 12 * s, weight: 600, color: AMBER, align: 'center', alpha: 0.9 });
    }
  }

  _drawCrosshair(ctx) {
    const G = this.G, wpn = G.weapons, p = G.player;
    const cx = this.w / 2, cy = this.h / 2, s = this.s;
    const aiming = !!(p && p.aiming);
    const spread = wpn ? clamp(wpn.spread || 0, 0, 1) : 0;
    const recoil = wpn ? clamp(wpn.recoil || 0, 0, 1) : 0;
    const gap = (5 + spread * 24 + recoil * 10) * s;
    const len = 8 * s, thick = 1.8 * s;
    if (aiming) {
      ctx.globalAlpha = this._a(0.9); ctx.fillStyle = BONE;
      ctx.beginPath(); ctx.arc(cx, cy, 2.2 * s, 0, TAU); ctx.fill();
      ctx.globalAlpha = this._a(0.25); ctx.strokeStyle = BONE; ctx.lineWidth = 1 * s;
      ctx.beginPath(); ctx.arc(cx, cy, 10 * s, 0, TAU); ctx.stroke();
      ctx.globalAlpha = 1;
    } else {
      this._line(ctx, cx - gap - len, cy, cx - gap, cy, BONE, thick, 0.85);
      this._line(ctx, cx + gap, cy, cx + gap + len, cy, BONE, thick, 0.85);
      this._line(ctx, cx, cy - gap - len, cx, cy - gap, BONE, thick, 0.85);
      this._line(ctx, cx, cy + gap, cx, cy + gap + len, BONE, thick, 0.85);
      ctx.globalAlpha = this._a(0.5); ctx.fillStyle = BONE;
      ctx.fillRect(cx - 0.8 * s, cy - 0.8 * s, 1.6 * s, 1.6 * s);
      ctx.globalAlpha = 1;
    }
    if (this._hit.t > 0) {
      const k = this._hit.t / this._hit.dur;
      const alpha = clamp(k * 1.5, 0, 1);
      const size = (10 + (this._hit.head ? 4 : 0)) * s;
      const th = (this._hit.head ? 3.2 : 2.2) * s;
      const col = this._hit.kill ? RED : BONE;
      const o = size * 0.55;
      this._line(ctx, cx - o, cy - o, cx + o, cy + o, col, th, alpha);
      this._line(ctx, cx - o, cy + o, cx + o, cy - o, col, th, alpha);
    }
    this._drawInteract(ctx, cx, cy);
  }

  _drawInteract(ctx, cx, cy) {
    const it = this._interact;
    if (!it) return;
    const s = this.s, y = cy + 64 * s;
    const label = it.label || 'INTERACT';
    const text = '[E] ' + label;
    const size = 15 * s;
    const tw = this._measure(ctx, text, size, 600);
    const x = cx - tw / 2;
    this._backing(ctx, x - 14 * s, y - 16 * s, tw + 28 * s, 26 * s, 0.6, false);
    this._text(ctx, text, cx, y, { size: size, weight: 600, color: BONE, align: 'center', alpha: 0.95, track: 0.6 * s });
    if (it.hold && it.hold > 0) {
      const prog = clamp(it.progress || 0, 0, 1);
      const rx = x - 18 * s, ry = y - 5 * s, rr = 8 * s;
      ctx.globalAlpha = this._a(0.35); ctx.strokeStyle = BONE_DIM; ctx.lineWidth = 2 * s;
      ctx.beginPath(); ctx.arc(rx, ry, rr, 0, TAU); ctx.stroke();
      ctx.globalAlpha = this._a(0.95); ctx.strokeStyle = AMBER; ctx.lineWidth = 2.4 * s;
      ctx.beginPath(); ctx.arc(rx, ry, rr, -Math.PI / 2, -Math.PI / 2 + TAU * prog); ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  _drawHealth(ctx) {
    const G = this.G, p = G.player;
    if (!p) return;
    const s = this.s, h = this.h;
    const x = 40 * s, y = h - 118 * s;
    const bw = 300 * s, bh = 13 * s;
    const maxHp = p.maxHp || 100;
    const frac = clamp(this._hp / maxHp, 0, 1);
    const gfrac = clamp(this._hpGhost / maxHp, 0, 1);
    const low = frac < 0.3;
    const pulse = low ? Math.pow(0.5 + 0.5 * Math.sin((G.time || 0) * 7.0), 3) : 0;
    this._backing(ctx, x - 14 * s, y - 30 * s, bw + 120 * s, 74 * s, 0.55, false);
    this._text(ctx, 'HEALTH', x, y - 10 * s, { size: 10 * s, weight: 600, color: AMBER, track: 2.2 * s, alpha: 0.85 });
    this._rect(ctx, x, y, bw, bh, 'rgba(232,228,220,0.10)', 1);
    if (gfrac > frac + 0.001) this._rect(ctx, x, y, bw * gfrac, bh, RED, 0.45);
    const segs = 10, gap = 2.5 * s, segW = bw / segs;
    const col = low ? RED : BONE;
    for (let i = 0; i < segs; i++) {
      const f = clamp(frac * segs - i, 0, 1);
      if (f <= 0) continue;
      this._rect(ctx, x + i * segW + gap / 2, y + 1.5 * s, (segW - gap) * f, bh - 3 * s, col, 0.92);
    }
    ctx.globalAlpha = this._a(0.35); ctx.strokeStyle = BONE_DIM; ctx.lineWidth = 1 * s;
    ctx.strokeRect(x, y, bw, bh); ctx.globalAlpha = 1;
    if (pulse > 0) this._rect(ctx, x - 3 * s, y - 3 * s, bw + 6 * s, bh + 6 * s, RED, pulse * 0.18);
    const hpStr = String(Math.ceil(this._hp));
    this._text(ctx, hpStr, x + bw + 14 * s, y + bh - 1 * s, { size: 26 * s, weight: 700, color: low ? RED : BONE, alpha: 0.95 });
    const mw = this._measure(ctx, hpStr, 26 * s, 700);
    this._text(ctx, '/ ' + maxHp, x + bw + 14 * s + mw + 6 * s, y + bh - 1 * s, { size: 12 * s, weight: 500, color: BONE_DIM, alpha: 0.7 });
    const st = clamp((p.stamina != null ? p.stamina : 100) / 100, 0, 1);
    const sy = y + bh + 12 * s, sw = 200 * s, sh = 3 * s;
    const sAlpha = st < 0.995 ? 0.8 : 0.22;
    this._rect(ctx, x, sy, sw, sh, 'rgba(232,228,220,0.10)', 1);
    this._rect(ctx, x, sy, sw * st, sh, BONE, sAlpha);
    this._text(ctx, 'STAMINA', x, sy + 14 * s, { size: 9 * s, weight: 600, color: BONE_DIM, track: 1.8 * s, alpha: sAlpha * 0.8 });
  }

  _invCount(inv, name) {
    if (!inv) return 0;
    if (typeof inv.count === 'function') { try { const v = inv.count(name); if (v != null) return v; } catch (e) {} }
    if (inv[name] != null) return inv[name];
    if (inv.items) { const it = inv.items[name]; if (it != null) return typeof it === 'number' ? it : (it.count || 0); }
    if (name === 'grenade' && inv.grenades != null) return inv.grenades;
    if (name === 'medkit' && inv.medkits != null) return inv.medkits;
    return 0;
  }

  _weaponSil(ctx, kind, cx, cy, s, color, alpha) {
    ctx.save(); ctx.translate(cx, cy); ctx.scale(s, s);
    ctx.globalAlpha = this._a(alpha); ctx.fillStyle = color;
    ctx.beginPath();
    if (kind === 'shotgun') {
      ctx.moveTo(-100, 6); ctx.lineTo(-100, -10); ctx.lineTo(-72, -14); ctx.lineTo(-42, -16);
      ctx.lineTo(20, -16); ctx.lineTo(96, -12); ctx.lineTo(108, -8); ctx.lineTo(108, -2);
      ctx.lineTo(96, 0); ctx.lineTo(20, 2); ctx.lineTo(-8, 2); ctx.lineTo(-12, 16);
      ctx.lineTo(-30, 18); ctx.lineTo(-34, 2); ctx.lineTo(-56, 2); ctx.lineTo(-60, 16);
      ctx.lineTo(-72, 16); ctx.lineTo(-74, 2); ctx.lineTo(-100, 8); ctx.closePath();
    } else if (kind === 'pistol') {
      ctx.moveTo(-42, 12); ctx.lineTo(-42, -8); ctx.lineTo(-32, -12); ctx.lineTo(18, -12);
      ctx.lineTo(46, -8); ctx.lineTo(46, -2); ctx.lineTo(18, 0); ctx.lineTo(6, 0);
      ctx.lineTo(2, 14); ctx.lineTo(-12, 16); ctx.lineTo(-16, 0); ctx.lineTo(-30, 2);
      ctx.lineTo(-34, 14); ctx.closePath();
      ctx.moveTo(-30, -6); ctx.lineTo(16, -6); ctx.lineTo(16, -4); ctx.lineTo(-30, -4); ctx.closePath();
    } else {
      ctx.moveTo(-104, 8); ctx.lineTo(-104, -8); ctx.lineTo(-80, -12); ctx.lineTo(-58, -16);
      ctx.lineTo(-40, -20); ctx.lineTo(28, -20); ctx.lineTo(84, -16); ctx.lineTo(106, -12);
      ctx.lineTo(106, -6); ctx.lineTo(84, -4); ctx.lineTo(28, -2); ctx.lineTo(6, -2);
      ctx.lineTo(4, 16); ctx.lineTo(-10, 18); ctx.lineTo(-14, -2); ctx.lineTo(-34, -2);
      ctx.lineTo(-38, 14); ctx.lineTo(-50, 16); ctx.lineTo(-52, -2); ctx.lineTo(-80, 0);
      ctx.lineTo(-90, 10); ctx.lineTo(-104, 10); ctx.closePath();
      ctx.moveTo(-30, -32); ctx.lineTo(10, -32); ctx.lineTo(10, -22); ctx.lineTo(-30, -22); ctx.closePath();
    }
    ctx.fill();
    ctx.restore(); ctx.globalAlpha = 1;
  }

  _iconGrenade(ctx, x, y, s, color, alpha) {
    ctx.globalAlpha = this._a(alpha); ctx.strokeStyle = color; ctx.lineWidth = 1.4 * s;
    ctx.beginPath(); ctx.arc(x, y, 5 * s, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 3 * s, y - 4 * s); ctx.lineTo(x + 6 * s, y - 8 * s); ctx.stroke();
    ctx.globalAlpha = 1;
  }

  _iconMed(ctx, x, y, s, color, alpha) {
    ctx.globalAlpha = this._a(alpha); ctx.strokeStyle = color; ctx.lineWidth = 1.4 * s;
    ctx.strokeRect(x - 6 * s, y - 6 * s, 12 * s, 12 * s);
    ctx.beginPath(); ctx.moveTo(x - 3 * s, y); ctx.lineTo(x + 3 * s, y); ctx.moveTo(x, y - 3 * s); ctx.lineTo(x, y + 3 * s); ctx.stroke();
    ctx.globalAlpha = 1;
  }

  _drawWeapon(ctx) {
    const G = this.G, wpn = G.weapons;
    if (!wpn) return;
    const s = this.s, w = this.w, h = this.h;
    const right = w - 40 * s;
    const baseY = h - 150 * s;
    const cur = (wpn.slots && wpn.slots[wpn.current]) || null;
    const kind = cur ? String(cur.id || '').replace('w_', '') : 'rifle';
    this._backing(ctx, right - 360 * s, baseY - 96 * s, 360 * s, 176 * s, 0.55, true);
    const name = cur ? (cur.name || kind.toUpperCase()) : 'RIFLE';
    const nameAlpha = 0.9 + this._flash * 0.1;
    this._text(ctx, name.toUpperCase(), right, baseY - 78 * s, { size: 13 * s, weight: 600, color: AMBER, align: 'right', track: 2 * s, alpha: nameAlpha });
    this._weaponSil(ctx, kind, right - 120 * s, baseY - 28 * s, s, BONE, 0.85);
    const mag = cur ? cur.mag : 0, reserve = cur ? cur.reserve : 0;
    const ammoY = baseY + 24 * s;
    this._text(ctx, String(mag), right, ammoY, { size: 34 * s, weight: 700, color: mag === 0 ? RED : BONE, align: 'right', alpha: 0.95 });
    const mw = this._measure(ctx, String(mag), 34 * s, 700);
    this._text(ctx, '/ ' + reserve, right - mw - 8 * s, ammoY, { size: 15 * s, weight: 500, color: BONE_DIM, align: 'right', alpha: 0.8 });
    if (wpn.reloading) {
      const t = clamp(wpn.reloadT || 0, 0, 1);
      const rw = 180 * s, rx = right - rw, ry = baseY + 34 * s;
      this._rect(ctx, rx, ry, rw, 3 * s, 'rgba(232,228,220,0.12)', 1);
      this._rect(ctx, rx, ry, rw * t, 3 * s, AMBER, 0.95);
      this._text(ctx, 'RELOADING', rx, ry + 14 * s, { size: 9 * s, weight: 600, color: AMBER, track: 1.6 * s, alpha: 0.8 });
    }
    const inv = G.inventory;
    const gren = this._invCount(inv, 'grenade');
    const med = this._invCount(inv, 'medkit');
    const gy = baseY + 50 * s;
    this._iconGrenade(ctx, right - 150 * s, gy, s, BONE, 0.8);
    this._text(ctx, '×' + gren, right - 138 * s, gy + 4 * s, { size: 13 * s, weight: 600, color: BONE, alpha: 0.85 });
    this._iconMed(ctx, right - 90 * s, gy, s, BONE, 0.8);
    this._text(ctx, '×' + med, right - 78 * s, gy + 4 * s, { size: 13 * s, weight: 600, color: BONE, alpha: 0.85 });
    const activeIdx = wpn.current | 0;
    for (let i = 0; i < 3; i++) {
      const sx = right - 150 * s + i * 34 * s, sy = baseY + 68 * s;
      const on = i === activeIdx;
      this._rect(ctx, sx, sy, 26 * s, 18 * s, on ? AMBER : 'rgba(232,228,220,0.10)', on ? 0.9 : 1);
      this._text(ctx, String(i + 1), sx + 13 * s, sy + 13 * s, { size: 11 * s, weight: 700, color: on ? '#0b0d10' : BONE_DIM, align: 'center', alpha: on ? 1 : 0.7 });
    }
  }

  _drawBoss(ctx) {
    const G = this.G, b = G.boss;
    if (!b || !b.active) return;
    const s = this.s, w = this.w, h = this.h;
    const bw = Math.min(560 * s, w * 0.7), bh = 10 * s;
    const x = w / 2 - bw / 2, y = h - 64 * s;
    this._backing(ctx, x - 20 * s, y - 34 * s, bw + 40 * s, 64 * s, 0.6, false);
    this._text(ctx, 'THE HARBINGER', w / 2, y - 14 * s, { size: 15 * s, weight: 700, color: BONE, align: 'center', track: 4 * s, alpha: 0.95 });
    const frac = clamp((b.hp != null ? b.hp : 1) / (b.maxHp || 1), 0, 1);
    this._rect(ctx, x, y, bw, bh, 'rgba(232,228,220,0.10)', 1);
    this._rect(ctx, x, y, bw * frac, bh, RED, 0.9);
    for (let i = 1; i < 3; i++) { const nx = x + bw * i / 3; this._line(ctx, nx, y - 2 * s, nx, y + bh + 2 * s, 'rgba(8,10,13,0.9)', 2 * s, 1); }
    const phase = b.phase || 1;
    for (let i = 0; i < 3; i++) {
      const px = w / 2 + (i - 1) * 24 * s;
      this._rect(ctx, px - 6 * s, y + bh + 8 * s, 12 * s, 3 * s, i < phase ? AMBER : 'rgba(232,228,220,0.15)', 1);
    }
    this._text(ctx, 'PHASE ' + phase, w / 2, y + bh + 22 * s, { size: 10 * s, weight: 600, color: AMBER, align: 'center', track: 2 * s, alpha: 0.8 });
  }

  _drawCarry(ctx) {
    const G = this.G, p = G.player, c = p && p.carrying;
    if (!c) return;
    const s = this.s, x = 40 * s, y = this.h - 210 * s, bw = 300 * s;
    this._backing(ctx, x - 14 * s, y - 24 * s, bw + 28 * s, 54 * s, 0.55, false);
    this._text(ctx, 'CARRYING', x, y - 8 * s, { size: 10 * s, weight: 600, color: AMBER, track: 2 * s, alpha: 0.85 });
    this._text(ctx, c.name || 'CIVILIAN', x, y + 10 * s, { size: 15 * s, weight: 600, color: BONE, alpha: 0.95 });
    const hp = clamp((c.hp != null ? c.hp : 100) / (c.maxHp || 100), 0, 1);
    this._rect(ctx, x, y + 18 * s, bw, 5 * s, 'rgba(232,228,220,0.12)', 1);
    this._rect(ctx, x, y + 18 * s, bw * hp, 5 * s, hp < 0.3 ? RED : BONE, 0.9);
  }

  _drawToasts(ctx) {
    const s = this.s, right = this.w - 40 * s;
    let y = this.h - 260 * s;
    for (let i = 0; i < this._toasts.length; i++) {
      const t = this._toasts[i];
      const k = t.t / t.dur;
      const a = k < 0.1 ? k / 0.1 : k > 0.8 ? (1 - k) / 0.2 : 1;
      this._rect(ctx, right - 4 * s, y - 14 * s, 3 * s, 20 * s, AMBER, 0.9 * a);
      this._text(ctx, t.text, right - 10 * s, y, { size: 14 * s, weight: 600, color: BONE, align: 'right', alpha: 0.95 * a, track: 0.8 * s });
      if (t.sub) this._text(ctx, t.sub, right - 10 * s, y + 14 * s, { size: 11 * s, weight: 500, color: BONE_DIM, align: 'right', alpha: 0.7 * a });
      y -= 30 * s;
    }
  }

  _drawBanner(ctx) {
    const b = this._banner;
    if (!b) return;
    const s = this.s, k = b.t / b.dur;
    const a = k < 0.08 ? k / 0.08 : k > 0.85 ? (1 - k) / 0.15 : 1;
    const y = this.h * 0.30;
    this._text(ctx, b.title, this.w / 2, y, { size: Math.min(46 * s, this.w * 0.05), weight: 700, color: BONE, align: 'center', track: 8 * s, alpha: 0.95 * a });
    if (b.sub) this._text(ctx, b.sub, this.w / 2, y + 30 * s, { size: 15 * s, weight: 500, color: AMBER, align: 'center', track: 2 * s, alpha: 0.85 * a });
    const rw = Math.min(300 * s, this.w * 0.4);
    this._line(ctx, this.w / 2 - rw, y - 24 * s, this.w / 2 + rw, y - 24 * s, AMBER, 1 * s, 0.5 * a);
  }

  _drawSubtitle(ctx) {
    const s = this._sub;
    if (!s) return;
    const k = s.t / s.dur;
    const a = k < 0.1 ? k / 0.1 : k > 0.8 ? (1 - k) / 0.2 : 1;
    const y = this.h - 120 * s, size = 15 * s;
    const tw = this._measure(ctx, s.text, size, 500);
    this._backing(ctx, this.w / 2 - tw / 2 - 16 * s, y - 18 * s, tw + 32 * s, 28 * s, 0.6, false);
    this._text(ctx, s.text, this.w / 2, y, { size: size, weight: 500, color: BONE, align: 'center', alpha: 0.95 * a });
  }

  _drawArcs(ctx) {
    const cx = this.w / 2, cy = this.h / 2, s = this.s;
    for (let i = 0; i < this._arcs.length; i++) {
      const a = this._arcs[i];
      const k = a.t / a.dur;
      if (k >= 1) continue;
      const alpha = (1 - k) * 0.85;
      const r = 95 * s, half = 0.32;
      const start = -Math.PI / 2 + a.a - half;
      const end = -Math.PI / 2 + a.a + half;
      ctx.globalAlpha = this._a(alpha); ctx.strokeStyle = RED; ctx.lineWidth = 6 * s;
      ctx.beginPath(); ctx.arc(cx, cy, r, start, end); ctx.stroke();
      ctx.globalAlpha = this._a(alpha * 0.5); ctx.lineWidth = 2 * s;
      ctx.beginPath(); ctx.arc(cx, cy, r - 10 * s, start, end); ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  dispose() {
    for (let i = 0; i < this._offs.length; i++) { try { this._offs[i](); } catch (e) {} }
    this._offs.length = 0;
  }
}
