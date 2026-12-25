/* =========================================================================
   src/hud.js — Miami Velocity HUD
   Pure DOM + 2D canvas. No three.js import, no DOM globals at import time.
   All text is written only when the string actually changes.
   ========================================================================= */

const TAU = Math.PI * 2;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

function byId(root, id) {
  if (root && root.id === id) return root;
  if (root && root.querySelector) {
    const q = root.querySelector('#' + id);
    if (q) return q;
  }
  return document.getElementById(id);
}

function setText(el, v) {
  if (el && el.__hudText !== v) {
    el.__hudText = v;
    el.textContent = v;
  }
}

function fmtClock(s, dec) {
  s = Math.max(0, s || 0);
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  if (dec > 0) {
    let t = sec.toFixed(dec);
    while (t.length < dec + 3) t = '0' + t;
    return m + ':' + t;
  }
  return m + ':' + String(Math.floor(sec)).padStart(2, '0');
}

function fmtLap(s) {
  if (typeof s !== 'number' || !isFinite(s) || s <= 0) return '--:--.---';
  const m = Math.floor(s / 60);
  let sec = (s - m * 60).toFixed(3);
  while (sec.length < 6) sec = '0' + sec;
  return m + ':' + sec;
}

function ordinal(n) {
  n = Math.max(1, Math.round(n || 1));
  const v = n % 100;
  if (v >= 11 && v <= 13) return n + 'th';
  switch (n % 10) {
    case 1: return n + 'st';
    case 2: return n + 'nd';
    case 3: return n + 'rd';
    default: return n + 'th';
  }
}

function ordinalSuffix(n) {
  n = Math.max(1, Math.round(n || 1));
  const v = n % 100;
  if (v >= 11 && v <= 13) return 'th';
  switch (n % 10) {
    case 1: return 'st';
    case 2: return 'nd';
    case 3: return 'rd';
    default: return 'th';
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

/* ------------------------------------------------------------------ */
/* Speedometer — 260 unit design space, DPR aware, redrawn at most/frame */
/* ------------------------------------------------------------------ */
class Speedo {
  constructor(canvas) {
    this.canvas = canvas || null;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.S = 260;
    this._w = 0; this._h = 0; this._dpr = 0;
    this._grad = null;
    this._needResize = true;
    if (canvas && typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => { this._needResize = true; });
      this._ro.observe(canvas);
    }
  }
  _resize() {
    if (!this.canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round((rect.width || this.S) * dpr));
    const h = Math.max(1, Math.round((rect.height || this.S) * dpr));
    if (w !== this._w || h !== this._h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this._w = w; this._h = h;
    }
    this._dpr = dpr;
    this._needResize = false;
    this._grad = null;
  }
  draw(speedKmh, rpm, gear, nitro, time) {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this._needResize) this._resize();
    const S = this.S, c = S / 2;
    ctx.setTransform(this._w / S, 0, 0, this._h / S, 0, 0);
    ctx.clearRect(0, 0, S, S);

    const start = Math.PI * 0.75;
    const sweep = Math.PI * 1.5;
    const R = 96;
    const rpmF = clamp(rpm / 9, 0, 1);
    const ang = start + sweep * rpmF;

    /* dial face */
    const face = ctx.createRadialGradient(c, c, 8, c, c, R + 24);
    face.addColorStop(0, 'rgba(12,19,30,0.94)');
    face.addColorStop(0.62, 'rgba(7,11,18,0.90)');
    face.addColorStop(1, 'rgba(4,7,12,0.0)');
    ctx.fillStyle = face;
    ctx.beginPath();
    ctx.arc(c, c, R + 24, 0, TAU);
    ctx.fill();

    /* nitro arc (outer, turquoise) */
    const nStart = Math.PI * 0.82;
    const nSweep = Math.PI * 1.36;
    ctx.lineCap = 'round';
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = 'rgba(25,227,217,0.13)';
    ctx.beginPath();
    ctx.arc(c, c, R + 15, nStart, nStart + nSweep);
    ctx.stroke();
    const nF = clamp(nitro, 0, 1);
    if (nF > 0.002) {
      ctx.strokeStyle = '#19e3d9';
      ctx.shadowColor = 'rgba(25,227,217,0.95)';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(c, c, R + 15, nStart, nStart + nSweep * nF);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    /* rev-counter track */
    ctx.lineWidth = 11;
    ctx.strokeStyle = 'rgba(255,255,255,0.075)';
    ctx.beginPath();
    ctx.arc(c, c, R, start, start + sweep);
    ctx.stroke();

    /* redline zone */
    const redStart = start + sweep * (7.5 / 9);
    ctx.strokeStyle = 'rgba(255,45,45,0.30)';
    ctx.beginPath();
    ctx.arc(c, c, R, redStart, start + sweep);
    ctx.stroke();

    /* ticks */
    for (let i = 0; i <= 45; i++) {
      const f = i / 45;
      const a = start + sweep * f;
      const major = i % 5 === 0;
      const r1 = R - (major ? 17 : 12);
      const r2 = R - 6;
      const ca = Math.cos(a), sa = Math.sin(a);
      ctx.beginPath();
      ctx.moveTo(c + ca * r1, c + sa * r1);
      ctx.lineTo(c + ca * r2, c + sa * r2);
      ctx.strokeStyle = major ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.20)';
      ctx.lineWidth = major ? 2 : 1;
      ctx.stroke();
    }

    /* tick numbers */
    ctx.font = '600 11px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.48)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= 9; i++) {
      const a = start + sweep * (i / 9);
      const r = R - 29;
      ctx.fillText(String(i), c + Math.cos(a) * r, c + Math.sin(a) * r);
    }

    /* glowing needle-less sweep */
    if (!this._grad) {
      if (typeof ctx.createConicGradient === 'function') {
        const cg = ctx.createConicGradient(start, c, c);
        cg.addColorStop(0.00, '#19e3d9');
        cg.addColorStop(0.34, '#19e3d9');
        cg.addColorStop(0.50, '#ffd23f');
        cg.addColorStop(0.60, '#ff5a00');
        cg.addColorStop(0.625, '#ff2d2d');
        cg.addColorStop(0.75, '#ff2d2d');
        cg.addColorStop(1.00, '#ff2d2d');
        this._grad = cg;
      } else {
        this._grad = '#ff5a00';
      }
    }
    ctx.lineCap = 'round';
    ctx.lineWidth = 11;
    ctx.strokeStyle = this._grad;
    ctx.shadowColor = 'rgba(255,90,0,0.9)';
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.arc(c, c, R, start, ang);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath();
    ctx.arc(c, c, R, start, ang);
    ctx.stroke();

    /* redline ring */
    if (rpm > 7.5) {
      const p = clamp((rpm - 7.5) / 1.5, 0, 1);
      ctx.strokeStyle = 'rgba(255,45,45,' + (0.25 + 0.55 * p).toFixed(3) + ')';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(c, c, R + 23, 0, TAU);
      ctx.stroke();
    }

    /* digital speed */
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'italic 800 62px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0,0,0,0.95)';
    ctx.shadowBlur = 10;
    ctx.fillText(String(Math.round(speedKmh)), c, c + 2);
    ctx.shadowBlur = 0;
    ctx.font = '600 12px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.62)';
    ctx.fillText('km/h', c, c + 38);

    /* gear */
    ctx.font = '600 12px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillText('GEAR', c - 34, c + 62);
    ctx.font = 'italic 800 26px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(String(gear), c - 34, c + 82);

    /* nitro readout */
    ctx.font = '600 12px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.fillStyle = 'rgba(25,227,217,0.85)';
    ctx.fillText('NITRO', c + 34, c + 62);
    ctx.font = 'italic 800 24px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.fillStyle = '#19e3d9';
    ctx.fillText(Math.round(nF * 100) + '%', c + 34, c + 82);

    /* rpm label */
    ctx.font = '600 12px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.fillText('RPM x1000', c, c - 46);
  }
}

/* ------------------------------------------------------------------ */
/* Minimap — north-up, fixed whole-track, pre-rendered base            */
/* ------------------------------------------------------------------ */
class Minimap {
  constructor(canvas, track) {
    this.canvas = canvas || null;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.track = track || null;
    this.S = 200;
    this._w = 0; this._h = 0;
    this._needResize = true;
    this.sc = 1; this.ox = 0; this.oy = 0;
    this.bounds = { minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
    if (track) this._build();
    if (canvas && typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => { this._needResize = true; });
      this._ro.observe(canvas);
    }
  }
  X(x) { return -x * this.sc + this.ox; }
  Y(z) { return -z * this.sc + this.oy; }
  _build() {
    const t = this.track, S = this.S;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const n = t.n || 0;
    for (let i = 0; i < n; i++) {
      const x = t.px[i], z = t.pz[i];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    if (!isFinite(minX)) { minX = -100; maxX = 100; minZ = -100; maxZ = 100; }
    minX -= 45; maxX += 25; minZ -= 35; maxZ += 35;
    const mMinX = -maxX, mMaxX = -minX, mMinY = -maxZ, mMaxY = -minZ;
    const pad = 13;
    const avail = S - pad * 2;
    const sc = Math.min(avail / Math.max(1, mMaxX - mMinX), avail / Math.max(1, mMaxY - mMinY));
    this.sc = sc;
    this.ox = pad + (avail - (mMaxX - mMinX) * sc) / 2 - mMinX * sc;
    this.oy = pad + (avail - (mMaxY - mMinY) * sc) / 2 - mMinY * sc;
    this.bounds = { minX, maxX, minZ, maxZ };
    this._renderBase();
  }
  _renderBase() {
    const S = this.S, SS = 3, t = this.track;
    const off = document.createElement('canvas');
    off.width = S * SS; off.height = S * SS;
    const c = off.getContext('2d');
    c.scale(SS, SS);
    const bg = c.createRadialGradient(S / 2, S / 2, 8, S / 2, S / 2, S * 0.72);
    bg.addColorStop(0, 'rgba(11,19,30,0.95)');
    bg.addColorStop(1, 'rgba(3,6,11,0.97)');
    c.fillStyle = bg;
    c.fillRect(0, 0, S, S);

    /* ocean / sand tint */
    if (t && typeof t.coast === 'function') {
      const b = this.bounds, N = 76;
      const cw = (b.maxX - b.minX) / N, ch = (b.maxZ - b.minZ) / N;
      const pw = cw * this.sc, ph = ch * this.sc;
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          const x = b.minX + (i + 0.5) * cw;
          const z = b.minZ + (j + 0.5) * ch;
          const coast = t.coast(x, z);
          if (coast < 0) c.fillStyle = 'rgba(25,150,210,0.22)';
          else if (coast < 7) c.fillStyle = 'rgba(240,210,150,0.10)';
          else continue;
          c.fillRect(this.X(x) - pw / 2, this.Y(z) - ph / 2, pw + 0.7, ph + 0.7);
        }
      }
    }

    /* track outline */
    if (t && t.n) {
      const path = new Path2D();
      for (let i = 0; i <= t.n; i++) {
        const k = i % t.n;
        const x = this.X(t.px[k]), y = this.Y(t.pz[k]);
        if (i === 0) path.moveTo(x, y); else path.lineTo(x, y);
      }
      path.closePath();
      c.lineJoin = 'round'; c.lineCap = 'round';
      c.strokeStyle = 'rgba(0,0,0,0.85)'; c.lineWidth = 6.5; c.stroke(path);
      c.strokeStyle = 'rgba(255,255,255,0.92)'; c.lineWidth = 2.6; c.stroke(path);
      c.strokeStyle = 'rgba(25,227,217,0.30)'; c.lineWidth = 0.8; c.stroke(path);

      if (t.checkpoints && typeof t.point === 'function') {
        c.strokeStyle = 'rgba(25,227,217,0.9)'; c.lineWidth = 1.4;
        for (let i = 0; i < t.checkpoints.length; i++) {
          const s = t.checkpoints[i];
          const p0 = t.point(s, -9), p1 = t.point(s, 9);
          c.beginPath();
          c.moveTo(this.X(p0.x), this.Y(p0.z));
          c.lineTo(this.X(p1.x), this.Y(p1.z));
          c.stroke();
        }
        const a = t.point(0, -9), b2 = t.point(0, 9);
        c.strokeStyle = '#ff5a00'; c.lineWidth = 3.2;
        c.beginPath();
        c.moveTo(this.X(a.x), this.Y(a.z));
        c.lineTo(this.X(b2.x), this.Y(b2.z));
        c.stroke();
        c.strokeStyle = '#ffffff'; c.lineWidth = 1.1; c.setLineDash([2, 2]);
        c.beginPath();
        c.moveTo(this.X(a.x), this.Y(a.z));
        c.lineTo(this.X(b2.x), this.Y(b2.z));
        c.stroke();
        c.setLineDash([]);
      }
    }

    c.strokeStyle = 'rgba(255,255,255,0.14)'; c.lineWidth = 1;
    c.strokeRect(0.5, 0.5, S - 1, S - 1);
    this.base = off;
  }
  _resize() {
    if (!this.canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round((rect.width || this.S) * dpr));
    const h = Math.max(1, Math.round((rect.height || this.S) * dpr));
    if (w !== this._w || h !== this._h) {
      this.canvas.width = w; this.canvas.height = h;
      this._w = w; this._h = h;
    }
    this._needResize = false;
  }
  draw(racers, count, player, time) {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this._needResize) this._resize();
    const S = this.S;
    ctx.setTransform(this._w / S, 0, 0, this._h / S, 0, 0);
    ctx.clearRect(0, 0, S, S);
    if (this.base) ctx.drawImage(this.base, 0, 0, S, S);

    for (let i = 0; i < count; i++) {
      const r = racers[i];
      if (!r || r.isPlayer) continue;
      const x = this.X(r.x), y = this.Y(r.z);
      ctx.beginPath();
      ctx.arc(x, y, 3.0, 0, TAU);
      ctx.fillStyle = r.color || '#ffffff';
      ctx.fill();
      ctx.lineWidth = 0.9;
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.stroke();
    }

    if (player) {
      const x = this.X(player.x), y = this.Y(player.z);
      const dx = -Math.sin(player.h), dy = -Math.cos(player.h);
      const a = Math.atan2(dy, dx);
      const p = ((((time % 1.4) + 1.4) % 1.4) / 1.4);
      ctx.beginPath();
      ctx.arc(x, y, 6 + p * 10, 0, TAU);
      ctx.strokeStyle = 'rgba(255,90,0,' + (0.5 * (1 - p)).toFixed(3) + ')';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(8, 0);
      ctx.lineTo(-5, 5);
      ctx.lineTo(-2.5, 0);
      ctx.lineTo(-5, -5);
      ctx.closePath();
      ctx.fillStyle = '#ff5a00';
      ctx.shadowColor = 'rgba(255,90,0,0.95)';
      ctx.shadowBlur = 8;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 1.1;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.restore();
    }
  }
}

/* ------------------------------------------------------------------ */
/* Hud                                                                 */
/* ------------------------------------------------------------------ */
export class Hud {
  constructor(root, track) {
    this.root = root || null;
    this.track = track || null;
    this.el = {};
    const ids = [
      'pos-num', 'pos-ord', 'pos-total', 'pos-lap', 'standings',
      'cd-plate', 'cd-time', 'pips',
      'time-race', 'time-lap', 'time-best',
      'start-wrap', 'start-lights', 'start-num', 'message',
      'minimap-canvas', 'speedo-canvas',
      'demo-tag', 'demo-badge', 'demo-hint',
      'results', 'results-place', 'results-time', 'results-best', 'results-table'
    ];
    for (let i = 0; i < ids.length; i++) this.el[ids[i]] = byId(root, ids[i]);
    const table = this.el['results-table'];
    this.el.resultsTbody = table ? table.querySelector('tbody') : null;
    this.el.resultsKicker = this.el.results
      ? this.el.results.querySelector('.panel-kicker')
      : null;
    this._msgEls = [
      byId(root, 'message-0'),
      byId(root, 'message-1')
    ];

    this._visible = false;
    this._race = null;
    this._queue = [];
    this._wrong = false;
    this._wrongT = 0;
    this._startMode = 'hidden';
    this._startCd = 3;
    this._startTimer = 0;
    this._startShown = false;
    this._danger = false;
    this._tagShow = false;
    this._standings = [];
    this._standingsCache = null;
    this._standingsT = 0;
    this._isDemo = false;
    this._isReplay = false;
    this._rows = [];
    this._pips = [];
    this._pipState = [];
    this._lights = [];
    this._mapRacers = [];
    this._gridPlace = 0;
    this._nitroMsgT = 0;

    this._speedo = new Speedo(this.el['speedo-canvas']);
    this._map = new Minimap(this.el['minimap-canvas'], track);
    this._buildStandings();
    this._buildPips();
    this._buildLights();
    this.show(false);
  }

  /* ---------------- lifecycle ---------------- */
  show(b) {
    this._visible = !!b;
    if (this.root) {
      this.root.classList.toggle('hidden', !b);
      this.root.setAttribute('aria-hidden', b ? 'false' : 'true');
    }
  }

  reset(race) {
    this._race = race || this._race;
    const gridCar = this._race && this._race.player;
    this._gridPlace = gridCar && gridCar.place > 0 ? gridCar.place : 1;
    setText(this.el['pos-num'], String(this._gridPlace));
    setText(this.el['pos-ord'], ordinalSuffix(this._gridPlace));
    this._nitroMsgT = 0;
    this._queue.length = 0;
    this._renderMessages();
    this._wrong = false;
    this._wrongT = 0;
    this._startMode = 'hidden';
    this._startTimer = 0;
    this._applyStart();
    this._danger = false;
    if (this.el['cd-plate']) this.el['cd-plate'].classList.remove('danger');
    if (this.el.results) this.el.results.classList.add('hidden');
    this._standingsCache = null;
    this._standingsT = 0;
    for (let i = 0; i < this._rows.length; i++) {
      this._rows[i].rank = -1;
      this._rows[i].li.style.display = 'none';
    }
    for (let i = 0; i < this._pips.length; i++) {
      this._pipState[i] = -1;
      this._pips[i].className = 'pip';
    }
  }

  message(text, cls, sec) {
    text = String(text);
    cls = cls || '';
    const dur = sec || 1.4;
    for (let i = 0; i < this._queue.length; i++) {
      const m = this._queue[i];
      if (m.text === text && m.t > dur - 1.2) {
        m.t = dur;
        if (m.cls !== cls) m.cls = cls;
        this._renderMessages();
        return;
      }
    }
    this._queue.unshift({ text: text, cls: cls, t: dur });
    if (this._queue.length > 2) this._queue.length = 2;
    this._renderMessages();
  }

  event(e) {
    if (typeof e === 'string') e = { type: e };
    if (!e || !e.type) return;
    const race = this._race;
    const player = race && race.player;
    switch (e.type) {
      case 'count':
        this._startMode = 'count';
        this._startCd = e.n == null ? 3 : e.n;
        this._startTimer = 0;
        this._applyStart();
        break;
      case 'go':
        this._startMode = 'go';
        this._startTimer = 1.0;
        this._applyStart();
        break;
      case 'checkpoint': {
        const demo = this._isDemo || this._isReplay || (race && race.mode === 'demo');
        const bonus = typeof e.bonus === 'number' ? e.bonus : 0;
        if (demo || bonus <= 0) this.message('CHECKPOINT', 'checkpoint');
        else this.message('CHECKPOINT +' + bonus.toFixed(1) + 's', 'checkpoint');
        break;
      }
      case 'lap': {
        const laps = (race && race.laps) || 3;
        const lap = e.lap == null ? 1 : e.lap;
        this.message('LAP ' + Math.min(lap, laps) + '/' + laps, 'lap');
        break;
      }
      case 'finallap': this.message('FINAL LAP', 'final'); break;
      case 'position': break;
      case 'overtake':
        if (e.by && player && e.by === player) this.message('OVERTAKE!', 'overtake');
        break;
      case 'drift':
        if (e.car && player && e.car === player) {
          const score = Math.round(e.score || 0);
          if (score >= 50) this.message('DRIFT +' + score, 'drift');
        }
        break;
      case 'nearmiss': this.message('NEAR MISS', 'near'); break;
      case 'wrongway':
        this._wrong = true;
        this._wrongT = 1.2;
        break;
      case 'boost':
        if (e.car && player && e.car === player && this._nitroMsgT <= 0) {
          this.message('NITRO!', 'nitro');
          this._nitroMsgT = 4;
        }
        break;
      case 'finish': {
        const demo = this._isDemo || this._isReplay || (race && race.mode === 'demo');
        if (demo) this.message(e.place === 1 ? 'WINNER!' : 'FINISH', 'final');
        else this._showResults({ place: e.place, time: e.time });
        break;
      }
      case 'timeup':
        this._showResults({ timeup: true, place: player ? player.place : 1, time: race ? race.raceTime : 0 });
        break;
      case 'reset': this.reset(this._race); break;
      default: break;
    }
  }

  /* ---------------- per-frame ---------------- */
  update(race, dt, info) {
    if (!this._visible || !race) return;
    info = info || {};
    this._race = race;
    this._isDemo = race.mode === 'demo' || !!info.demo;
    this._isReplay = !!info.replay;

    const cars = race.cars || [];
    const player = race.player || cars[0] || null;
    const laps = race.laps || 3;
    const total = cars.length || 5;
    if (!this._gridPlace && player && player.place > 0) this._gridPlace = player.place;
    const lap = player ? (player.lapShown || clamp(player.lap, 1, laps)) : 1;
    const place = player ? (player.place || this._gridPlace || 1) : 1;

    setText(this.el['pos-num'], String(place));
    setText(this.el['pos-ord'], ordinalSuffix(place));
    setText(this.el['pos-total'], '/ ' + total);
    setText(this.el['pos-lap'], 'LAP ' + lap + '/' + laps);

    /* standings — race.standings() allocates, so sample at 5 Hz */
    this._standingsT -= dt;
    if (this._standingsT <= 0 || !this._standingsCache) {
      this._standingsT = 0.2;
      this._standingsCache = typeof race.standings === 'function' ? race.standings() : null;
    }
    this._updateStandings(this._standingsCache, player);

    /* top-centre time-left clock */
    const timeLeft = typeof race.timeLeft === 'number' ? race.timeLeft : 0;
    setText(this.el['cd-time'], timeLeft.toFixed(1));
    const danger = timeLeft <= 6;
    if (danger !== this._danger) {
      this._danger = danger;
      if (this.el['cd-plate']) this.el['cd-plate'].classList.toggle('danger', danger);
    }

    /* checkpoint pips */
    const cp = player ? (player.nextCp == null ? 0 : player.nextCp) : 0;
    for (let i = 0; i < this._pips.length; i++) {
      const st = i < cp ? 2 : (i === cp ? 1 : 0);
      if (this._pipState[i] !== st) {
        this._pipState[i] = st;
        this._pips[i].className = st === 2 ? 'pip done' : (st === 1 ? 'pip next' : 'pip');
      }
    }

    /* top-right times */
    const raceTime = typeof race.raceTime === 'number' ? race.raceTime : 0;
    const lapStart = player && typeof player.lapStart === 'number' ? player.lapStart : 0;
    const lapTime = Math.max(0, raceTime - lapStart);
    const best = player && player.bestLap ? player.bestLap : (race.bestLap || 0);
    setText(this.el['time-race'], fmtClock(raceTime, 2));
    setText(this.el['time-lap'], fmtClock(lapTime, 2));
    setText(this.el['time-best'], best ? fmtLap(best) : '--:--.---');

    /* start lights */
    if (race.state === 'countdown') {
      if (this._startMode !== 'count') { this._startMode = 'count'; this._startTimer = 0; }
      if (typeof race.countdown === 'number') this._startCd = race.countdown;
    } else if (this._startMode === 'count') {
      this._startMode = 'go';
      this._startTimer = 1.0;
    }
    if (this._startMode === 'go') {
      this._startTimer -= dt;
      if (this._startTimer <= 0) this._startMode = 'hidden';
    }
    this._applyStart();

    /* messages */
    if (this._nitroMsgT > 0) this._nitroMsgT = Math.max(0, this._nitroMsgT - dt);
    if (this._wrong) {
      this._wrongT -= dt;
      if (this._wrongT <= 0) this._wrong = false;
    }
    this._updateMessages(dt);

    /* demo / replay tag */
    const demo = this._isDemo;
    const replay = this._isReplay;
    const showTag = demo || replay;
    if (showTag !== this._tagShow) {
      this._tagShow = showTag;
      if (this.el['demo-tag']) this.el['demo-tag'].classList.toggle('show', showTag);
    }
    if (showTag) {
      setText(this.el['demo-badge'], demo ? 'DEMO' : 'REPLAY');
      setText(this.el['demo-hint'], demo
        ? 'Press ENTER or tap to take the wheel'
        : 'Press ENTER to skip');
    }

    /* speedometer */
    if (this._speedo) {
      const speedKmh = player ? (player.speed || 0) * 3.6 : 0;
      const rpm = player && typeof player.rpm === 'number'
        ? player.rpm / 1000
        : clamp(speedKmh / 40, 0, 9);
      const gear = player ? (player.gear || 1) : 1;
      const nitro = player ? (player.nitro || 0) : 0;
      this._speedo.draw(speedKmh, rpm, gear, nitro, race.time || 0);
    }

    /* minimap */
    if (this._map) {
      const arr = this._mapRacers;
      let n = 0, playerMap = null;
      for (let i = 0; i < cars.length && n < 8; i++) {
        const r = cars[i];
        let o = arr[n];
        if (!o) { o = arr[n] = { x: 0, z: 0, h: 0, color: '#ffffff', isPlayer: false }; }
        if (typeof r.x === 'number' && typeof r.z === 'number') {
          o.x = r.x; o.z = r.z; o.h = r.h || 0;
        } else if (this.track && typeof this.track.point === 'function') {
          const p = this.track.point(r.u || 0, 0);
          o.x = p.x; o.z = p.z; o.h = p.h;
        }
        o.color = r.color || '#ffffff';
        o.isPlayer = r === player;
        if (o.isPlayer) playerMap = o;
        n++;
      }
      this._map.draw(arr, n, playerMap, race.time || 0);
    }
  }

  /* ---------------- internals ---------------- */
  _buildStandings() {
    const host = this.el.standings;
    if (!host) return;
    for (let i = 0; i < 8; i++) {
      const li = document.createElement('li');
      li.className = 'st-row';
      li.style.display = 'none';
      const placeEl = document.createElement('span');
      placeEl.className = 'st-place';
      const chip = document.createElement('span');
      chip.className = 'st-chip';
      const name = document.createElement('span');
      name.className = 'st-name';
      const gap = document.createElement('span');
      gap.className = 'st-gap';
      li.appendChild(placeEl); li.appendChild(chip); li.appendChild(name); li.appendChild(gap);
      host.appendChild(li);
      this._rows.push({ li, placeEl, chip, name, gap, rank: -1, place: -1, isPlayer: false, color: '' });
    }
  }

  _buildPips() {
    const host = this.el.pips;
    if (!host) return;
    const count = (this.track && this.track.checkpoints ? this.track.checkpoints.length : 6) + 1;
    for (let i = 0; i < count; i++) {
      const s = document.createElement('span');
      s.className = 'pip';
      host.appendChild(s);
      this._pips.push(s);
      this._pipState.push(-1);
    }
  }

  _buildLights() {
    const host = this.el['start-lights'];
    if (!host) return;
    for (let i = 0; i < 5; i++) {
      const s = document.createElement('span');
      s.className = 'sl';
      host.appendChild(s);
      this._lights.push(s);
    }
  }

  _updateStandings(list, player) {
    if (!list) return;
    const arr = this._standings;
    arr.length = 0;
    for (let i = 0; i < list.length; i++) arr.push(list[i]);
    for (let i = 0; i < this._rows.length; i++) {
      const row = this._rows[i];
      const e = arr[i];
      if (!e) {
        if (row.li.style.display !== 'none') row.li.style.display = 'none';
        continue;
      }
      if (row.li.style.display === 'none') row.li.style.display = '';
      if (row.rank !== i) {
        row.rank = i;
        row.li.style.setProperty('--rank', i);
      }
      const car = e.car || {};
      const isP = car === player || !!car.isPlayer;
      if (row.isPlayer !== isP) {
        row.isPlayer = isP;
        row.li.classList.toggle('player', isP);
      }
      const place = e.place == null ? i + 1 : e.place;
      if (row.place !== place) {
        row.place = place;
        setText(row.placeEl, String(place));
      }
      const col = car.color || '#ffffff';
      if (row.color !== col) {
        row.color = col;
        row.chip.style.color = col;
      }
      setText(row.name, car.name || (isP ? 'YOU' : 'RACER'));
      let gap;
      if (i === 0) gap = 'LEADER';
      else if (typeof e.gap === 'number') gap = '+' + e.gap.toFixed(1);
      else gap = '--';
      setText(row.gap, gap);
    }
  }

  _progress(r) {
    if (typeof r.progress === 'number') return r.progress;
    return (r.lap || 0) * (this.track ? this.track.length : 2333) + (r.s || 0);
  }

  _gapText(r, leader) {
    if (!leader || r === leader) return 'LEADER';
    const ll = leader.lap || 0, rl = r.lap || 0;
    if (ll > rl) return '+' + (ll - rl) + ' LAP';
    let g;
    if (typeof r.gap === 'number') g = r.gap;
    else if (typeof r.gapToLeader === 'number') g = r.gapToLeader;
    else g = (this._progress(leader) - this._progress(r)) / 38;
    if (!isFinite(g)) return '--';
    return '+' + g.toFixed(2);
  }

  _renderMessages() {
    for (let i = 0; i < 2; i++) {
      const el = this._msgEls[i];
      if (!el) continue;
      const m = this._queue[i];
      if (m) {
        setText(el, m.text);
        const cls = 'msg-line show ' + m.cls;
        if (el.className !== cls) el.className = cls;
      } else {
        if (el.className !== 'msg-line') el.className = 'msg-line';
        setText(el, '');
      }
    }
  }

  _updateMessages(dt) {
    const q = this._queue;
    for (let i = q.length - 1; i >= 0; i--) {
      const m = q[i];
      if (m.cls === 'wrong' && this._wrong) m.t = 1.4;
      else {
        m.t -= dt;
        if (m.t <= 0) q.splice(i, 1);
      }
    }
    let hasWrong = false;
    for (let i = 0; i < q.length; i++) {
      if (q[i].cls === 'wrong') { hasWrong = true; break; }
    }
    if (this._wrong && !hasWrong) {
      q.unshift({ text: 'WRONG WAY', cls: 'wrong', t: 1.4 });
      if (q.length > 2) q.length = 2;
    }
    this._renderMessages();
  }

  _applyStart() {
    const wrap = this.el['start-wrap'];
    if (!wrap) return;
    const show = this._startMode !== 'hidden';
    if (this._startShown !== show) {
      this._startShown = show;
      wrap.classList.toggle('show', show);
    }
    if (!show) return;
    const num = this.el['start-num'];
    if (this._startMode === 'go') {
      setText(num, 'GO!');
      if (num && !num.classList.contains('go')) num.classList.add('go');
      for (let i = 0; i < this._lights.length; i++) {
        const c = 'sl go';
        if (this._lights[i].className !== c) this._lights[i].className = c;
      }
    } else {
      const cd = this._startCd || 3;
      setText(num, String(Math.max(1, Math.ceil(cd))));
      if (num && num.classList.contains('go')) num.classList.remove('go');
      const lights = clamp(Math.floor((3 - cd) * 5 / 3) + 1, 1, 5);
      for (let i = 0; i < this._lights.length; i++) {
        const c = i < lights ? 'sl on' : 'sl';
        if (this._lights[i].className !== c) this._lights[i].className = c;
      }
    }
  }

  _showResults(e) {
    const race = this._race;
    const panel = this.el.results;
    if (!panel) return;
    const player = race && race.player;
    const demo = this._isDemo || this._isReplay || (race && race.mode === 'demo');
    const timeup = !!e.timeup || (race && race.result === 'timeup');
    const place = e.place == null ? (player && player.place) || 1 : e.place;

    let title;
    if (demo) title = 'DEMO COMPLETE';
    else if (timeup) title = 'TIME UP';
    else if (place <= 1) title = 'YOU WIN';
    else title = ordinal(place).toUpperCase() + ' PLACE';
    setText(this.el['results-place'], title);
    if (this.el['results-place']) {
      this.el['results-place'].classList.toggle('wide', title.length > 8);
    }
    if (this.el.resultsKicker) {
      setText(this.el.resultsKicker, demo ? 'DEMO' : (timeup ? 'RACE OVER' : 'RACE COMPLETE'));
    }

    const time = e.time == null ? (race && race.raceTime) || 0 : e.time;
    setText(this.el['results-time'], fmtLap(time));
    const best = player && player.bestLap ? player.bestLap : (race && race.bestLap) || 0;
    setText(this.el['results-best'], best ? fmtLap(best) : '--:--.---');

    const tbody = this.el.resultsTbody;
    if (tbody && race) {
      let list = null;
      if (typeof race.standings === 'function') list = race.standings();
      if (!list) {
        list = (race.cars || []).map(function (car, i) {
          return { car: car, place: i + 1, gap: 0, best: car.bestLap, total: car.finishTime };
        });
      }
      let html = '';
      for (let i = 0; i < list.length; i++) {
        const en = list[i];
        const car = en.car || {};
        const isP = car === player || !!car.isPlayer;
        const isWinner = i === 0;
        const cls = (isWinner && isP) ? ' class="player"' : '';
        const b = en.best == null ? car.bestLap : en.best;
        let totalCell;
        if (isWinner) {
          const tot = en.total == null ? car.finishTime : en.total;
          totalCell = tot ? fmtLap(tot) : '--:--.---';
        } else if (typeof en.gap === 'number') {
          totalCell = '+' + en.gap.toFixed(2);
        } else {
          totalCell = '--';
        }
        html += '<tr' + cls + '>' +
          '<td class="pos-cell">' + (en.place == null ? i + 1 : en.place) + '</td>' +
          '<td class="chip-cell"><span class="chip" style="background:' + esc(car.color || '#ffffff') + '"></span></td>' +
          '<td>' + esc(car.name || (isP ? 'YOU' : 'RACER')) + '</td>' +
          '<td>' + totalCell + '</td>' +
          '<td>' + (b ? fmtLap(b) : '--:--.---') + '</td></tr>';
      }
      tbody.innerHTML = html;
    }
    panel.classList.remove('hidden');
  }
}
