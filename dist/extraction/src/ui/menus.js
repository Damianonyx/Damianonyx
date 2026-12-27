const TPL = `
<div class="screen screen-title" data-screen="title">
  <div class="title-wrap">
    <div class="eyebrow">A third-person zombie survival</div>
    <h1 class="game-title">LAST<span>EXTRACTION</span></h1>
    <p class="tagline">Harlan Avenue, 04:12. The rain has stopped. The dead have not. Cross the avenue, rescue the stranded, and hold the helipad until dawn.</p>
    <div class="menu-buttons">
      <button class="btn btn-primary" data-act="start">Start mission</button>
      <button class="btn" data-act="demo">Watch gameplay demo</button>
      <button class="btn" data-act="settings">Settings</button>
      <button class="btn" data-act="controls">Controls</button>
    </div>
    <div class="title-foot">WebGL2 · procedural assets · no downloads</div>
  </div>
</div>

<div class="screen screen-loading" data-screen="loading" hidden>
  <div class="load-wrap">
    <div class="load-title">LAST EXTRACTION</div>
    <div class="load-bar"><div class="load-fill"></div></div>
    <div class="load-pct">0%</div>
    <div class="load-tip">TIP: Amber light draws the dead. Use the dark.</div>
  </div>
</div>

<div class="screen screen-pause" data-screen="pause" hidden role="dialog" aria-modal="true" aria-labelledby="pause-title">
  <div class="panel">
    <div class="kicker">Mission suspended</div>
    <h2 id="pause-title">Paused</h2>
    <div class="menu-buttons">
      <button class="btn btn-primary" data-act="resume">Resume</button>
      <button class="btn" data-act="settings">Settings</button>
      <button class="btn" data-act="controls">Controls</button>
      <button class="btn" data-act="restart">Restart from checkpoint</button>
      <button class="btn" data-act="quit">Quit to title</button>
    </div>
  </div>
</div>

<div class="screen screen-settings" data-screen="settings" hidden role="dialog" aria-modal="true" aria-labelledby="settings-title">
  <div class="panel panel-wide">
    <div class="kicker">Configuration</div>
    <h2 id="settings-title">Settings</h2>
    <div class="setting-row">
      <label for="set-quality">Quality</label>
      <select id="set-quality">
        <option value="low">Low</option>
        <option value="medium">Medium</option>
        <option value="high">High</option>
      </select>
      <span class="val" id="val-quality">High</span>
    </div>
    <div class="setting-row">
      <label for="set-res">Resolution scale</label>
      <input id="set-res" type="range" min="0.5" max="1.5" step="0.05" value="1">
      <span class="val" id="val-res">100%</span>
    </div>
    <div class="setting-row">
      <label for="set-sens">Mouse sensitivity</label>
      <input id="set-sens" type="range" min="0.2" max="3" step="0.05" value="1">
      <span class="val" id="val-sens">1.00</span>
    </div>
    <div class="setting-row">
      <label for="set-invert">Invert Y</label>
      <input id="set-invert" type="checkbox">
      <span class="val" id="val-invert">Off</span>
    </div>
    <div class="setting-row">
      <label for="set-vol">Volume</label>
      <input id="set-vol" type="range" min="0" max="1" step="0.05" value="0.8">
      <span class="val" id="val-vol">80%</span>
    </div>
    <div class="menu-buttons settings-actions">
      <button class="btn btn-primary" data-act="settings-back">Back</button>
    </div>
  </div>
</div>

<div class="screen screen-controls" data-screen="controls" hidden role="dialog" aria-modal="true" aria-labelledby="controls-title">
  <div class="panel panel-wide">
    <div class="kicker">Input</div>
    <h2 id="controls-title">Controls</h2>
    <div class="ctrl-cols">
      <div>
        <h3>Keyboard &amp; mouse</h3>
        <table><tbody>
          <tr><td><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / <kbd>&uarr;</kbd><kbd>&larr;</kbd><kbd>&darr;</kbd><kbd>&rarr;</kbd></td><td>Move</td></tr>
          <tr><td><kbd>Shift</kbd></td><td>Sprint</td></tr>
          <tr><td><kbd>C</kbd> / <kbd>Ctrl</kbd></td><td>Crouch</td></tr>
          <tr><td><kbd>Space</kbd></td><td>Jump / climb</td></tr>
          <tr><td><kbd>Mouse</kbd></td><td>Look</td></tr>
          <tr><td><kbd>LMB</kbd></td><td>Fire</td></tr>
          <tr><td><kbd>RMB</kbd></td><td>Aim</td></tr>
          <tr><td><kbd>R</kbd></td><td>Reload</td></tr>
          <tr><td><kbd>1</kbd><kbd>2</kbd><kbd>3</kbd> / <kbd>Wheel</kbd></td><td>Weapons</td></tr>
          <tr><td><kbd>G</kbd></td><td>Grenade</td></tr>
          <tr><td><kbd>V</kbd></td><td>Melee</td></tr>
          <tr><td><kbd>H</kbd></td><td>Medkit</td></tr>
          <tr><td><kbd>F</kbd> / <kbd>L</kbd></td><td>Toggle light</td></tr>
          <tr><td><kbd>E</kbd> (hold)</td><td>Interact / carry / put down</td></tr>
          <tr><td><kbd>Esc</kbd> / <kbd>P</kbd></td><td>Pause</td></tr>
        </tbody></table>
      </div>
      <div>
        <h3>Gamepad</h3>
        <table><tbody>
          <tr><td>Left stick</td><td>Move</td></tr>
          <tr><td>Right stick</td><td>Look</td></tr>
          <tr><td>LT / RT</td><td>Aim / fire</td></tr>
          <tr><td>A</td><td>Jump / climb</td></tr>
          <tr><td>B</td><td>Melee</td></tr>
          <tr><td>X</td><td>Reload</td></tr>
          <tr><td>Y</td><td>Interact</td></tr>
          <tr><td>LB / RB</td><td>Weapons</td></tr>
          <tr><td>LS click</td><td>Sprint</td></tr>
          <tr><td>RS click</td><td>Crouch</td></tr>
          <tr><td>D-pad &uarr;</td><td>Interact</td></tr>
          <tr><td>D-pad &larr; / &rarr;</td><td>Weapons</td></tr>
          <tr><td>D-pad &darr;</td><td>Medkit</td></tr>
          <tr><td>View button</td><td>Toggle light</td></tr>
          <tr><td>Menu button</td><td>Pause</td></tr>
        </tbody></table>
      </div>
      <div>
        <h3>Touch</h3>
        <table><tbody>
          <tr><td>Left zone drag</td><td>Move stick</td></tr>
          <tr><td>Right zone drag</td><td>Look</td></tr>
          <tr><td>FIRE (hold / drag)</td><td>Fire / look</td></tr>
          <tr><td>AIM (tap)</td><td>Aim toggle</td></tr>
          <tr><td>E (hold)</td><td>Interact</td></tr>
          <tr><td>R</td><td>Reload</td></tr>
          <tr><td>&uarr; button</td><td>Jump / climb</td></tr>
          <tr><td>&darr; button</td><td>Crouch</td></tr>
          <tr><td>Weapon icon</td><td>Next weapon</td></tr>
          <tr><td>Grenade icon</td><td>Grenade</td></tr>
          <tr><td>+ icon</td><td>Medkit</td></tr>
          <tr><td>Bolt icon</td><td>Toggle light</td></tr>
          <tr><td>Pause icon</td><td>Pause</td></tr>
        </tbody></table>
      </div>
    </div>
    <button class="btn btn-primary" data-act="controls-back">Back</button>
  </div>
</div>

<div class="screen screen-death" data-screen="death" hidden role="dialog" aria-modal="true" aria-labelledby="death-title">
  <div class="panel">
    <div class="death-kicker">You died</div>
    <h2 id="death-title">The avenue takes another</h2>
    <p class="death-cause" id="death-cause">Cause: unknown</p>
    <div class="menu-buttons">
      <button class="btn btn-primary" data-act="restart">Retry from checkpoint</button>
      <button class="btn" data-act="quit">Quit to title</button>
    </div>
  </div>
</div>

<div class="screen screen-victory" data-screen="victory" hidden role="dialog" aria-modal="true" aria-labelledby="victory-title">
  <div class="panel">
    <div class="victory-kicker">Extraction complete</div>
    <h2 id="victory-title">You made it out</h2>
    <div class="stats" id="victory-stats"></div>
    <div class="menu-buttons">
      <button class="btn btn-primary" data-act="restart">Play again</button>
      <button class="btn" data-act="quit">Quit to title</button>
    </div>
  </div>
</div>
`;

function fmtTime(sec) {
  sec = Math.max(0, sec | 0);
  const m = Math.floor(sec / 60), s = sec % 60;
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}

export class Menus {
  constructor(G, hooks) {
    this.G = G || null;
    this.hooks = hooks || {};
    this.root = document.getElementById('ui') || document.body;
    this.settings = Object.assign({ quality: 'high', resScale: 1, sensitivity: 1, invertY: false, volume: 0.8 }, this._load());
    this._current = null;
    this._prev = null;
    this._reduced = false;
    try { this._reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
    this._build();
    this._bind();
    this._syncSettings();
    this._apply(false);
    if (this._reduced) document.documentElement.classList.add('reduced');
    try {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      const self = this;
      if (mq.addEventListener) mq.addEventListener('change', function (e) { self._reduced = e.matches; document.documentElement.classList.toggle('reduced', e.matches); });
    } catch (e) {}
  }

  _build() {
    this.root.innerHTML = TPL;
    this.screens = {};
    const list = this.root.querySelectorAll('[data-screen]');
    for (let i = 0; i < list.length; i++) { const el = list[i]; this.screens[el.getAttribute('data-screen')] = el; }
    this.el = {
      loadFill: this.root.querySelector('.load-fill'),
      loadPct: this.root.querySelector('.load-pct'),
      loadTip: this.root.querySelector('.load-tip'),
      deathCause: this.root.querySelector('#death-cause'),
      victoryStats: this.root.querySelector('#victory-stats'),
      quality: this.root.querySelector('#set-quality'),
      res: this.root.querySelector('#set-res'),
      sens: this.root.querySelector('#set-sens'),
      invert: this.root.querySelector('#set-invert'),
      vol: this.root.querySelector('#set-vol'),
      valQuality: this.root.querySelector('#val-quality'),
      valRes: this.root.querySelector('#val-res'),
      valSens: this.root.querySelector('#val-sens'),
      valInvert: this.root.querySelector('#val-invert'),
      valVol: this.root.querySelector('#val-vol')
    };
  }

  _bind() {
    const self = this;
    this.root.addEventListener('click', function (e) {
      const btn = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
      if (!btn) return;
      self._action(btn.getAttribute('data-act'));
    });
    this.root.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (self._current === 'settings' || self._current === 'controls') { e.preventDefault(); self._return(); }
        else if (self._current === 'pause') { e.preventDefault(); self._action('resume'); }
      }
    });
    // The touch layer owns the device switch; a tap on a menu button is a
    // deliberate mouse-like action, so the controls must be hidden.
    this.root.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse') self._noteMouse();
    }, { capture: true, passive: true });
    /* A tap on a menu button is a deliberate mouse-like action on a hybrid
       device too: the touch controls must be hidden for it. */
    this.root.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'touch') self._noteTouch();
    }, { capture: true, passive: true });
    const bind = (el) => { if (el) el.addEventListener('input', function () { self._readSettings(); }); };
    bind(this.el.quality); bind(this.el.res); bind(this.el.sens); bind(this.el.invert); bind(this.el.vol);
  }

  _action(act) {
    switch (act) {
      case 'start': this.hide(); this._hook('onStart'); break;
      case 'demo': this.hide(); this._hook('onDemo'); break;
      case 'settings': this._prev = this._current; this.showSettings(); break;
      case 'controls': this._prev = this._current; this.showControls(); break;
      case 'resume': this.hide(); this._hook('onResume'); break;
      case 'restart': this.hide(); this._hook('onRestart'); break;
      case 'quit': this.hide(); this._hook('onQuit'); break;
      case 'settings-back': this._return(); break;
      case 'controls-back': this._return(); break;
    }
  }

  _hook(name) { const f = this.hooks[name]; if (typeof f === 'function') { try { f(); } catch (e) {} } }
  _return() { const p = this._prev || 'title'; this._prev = null; this.show(p); }

  _noteMouse() {
    const G = this.G;
    if (G && G.touch && typeof G.touch._deactivateTouch === 'function') {
      try { G.touch._deactivateTouch(); } catch (e) {}
    }
  }

  _noteTouch() {
    const G = this.G;
    if (G && G.touch && typeof G.touch._activateTouch === 'function') {
      try { G.touch._activateTouch(); } catch (e) {}
    }
  }

  show(name) {
    const keys = Object.keys(this.screens);
    for (let i = 0; i < keys.length; i++) {
      const el = this.screens[keys[i]];
      const on = keys[i] === name;
      el.classList.toggle('on', on);
      el.hidden = !on;
      el.setAttribute('aria-hidden', on ? 'false' : 'true');
    }
    this._current = name;
    if (name) {
      const el = this.screens[name];
      if (el) {
        const btn = el.querySelector('button');
        if (btn) setTimeout(function () { try { btn.focus({ preventScroll: true }); } catch (e) { btn.focus(); } }, 0);
      }
    }
    // A menu on screen means the touch controls must not be: sync immediately
    // so a paused / dead / won screen never keeps a finger-sized overlay.
    const G = this.G;
    if (G && G.touch && typeof G.touch.sync === 'function') {
      try { G.touch.sync(); } catch (e) {}
    }
  }

  hide() { this.show(null); }
  showTitle() { this.show('title'); }
  showPause() { this.show('pause'); }
  showSettings() { this._syncSettings(); this.show('settings'); }
  showControls() { this.show('controls'); }

  showLoading(p, tip) {
    const pct = Math.max(0, Math.min(1, p || 0));
    if (this.el.loadFill) this.el.loadFill.style.width = (pct * 100).toFixed(1) + '%';
    if (this.el.loadPct) this.el.loadPct.textContent = Math.round(pct * 100) + '%';
    if (tip && this.el.loadTip) this.el.loadTip.textContent = tip;
    this.show('loading');
  }

  showDeath(cause) {
    if (this.el.deathCause) this.el.deathCause.textContent = 'Cause: ' + (cause || 'unknown');
    this.show('death');
  }

  showVictory(stats) {
    stats = stats || {};
    const rows = [
      ['Time', fmtTime(stats.time || 0)],
      ['Kills', String(stats.kills || 0)],
      ['Accuracy', (stats.accuracy != null ? (stats.accuracy * 100).toFixed(1) + '%' : '—')],
      ['Headshots', String(stats.headshots || 0)],
      ['Civilians', (stats.civilians != null ? stats.civilians + '/3' : '—')]
    ];
    if (this.el.victoryStats) {
      let html = '';
      for (let i = 0; i < rows.length; i++) html += '<div class="stat"><span class="k">' + rows[i][0] + '</span><span class="v">' + rows[i][1] + '</span></div>';
      this.el.victoryStats.innerHTML = html;
    }
    this.show('victory');
  }

  _readSettings() {
    const e = this.el;
    if (e.quality) this.settings.quality = e.quality.value;
    if (e.res) this.settings.resScale = parseFloat(e.res.value) || 1;
    if (e.sens) this.settings.sensitivity = parseFloat(e.sens.value) || 1;
    if (e.invert) this.settings.invertY = !!e.invert.checked;
    if (e.vol) this.settings.volume = parseFloat(e.vol.value);
    this._syncLabels();
    this._apply(true);
  }

  _syncSettings() {
    const e = this.el, s = this.settings;
    if (e.quality) e.quality.value = s.quality;
    if (e.res) e.res.value = String(s.resScale);
    if (e.sens) e.sens.value = String(s.sensitivity);
    if (e.invert) e.invert.checked = !!s.invertY;
    if (e.vol) e.vol.value = String(s.volume);
    this._syncLabels();
  }

  _syncLabels() {
    const e = this.el, s = this.settings;
    if (e.valQuality) e.valQuality.textContent = String(s.quality).charAt(0).toUpperCase() + String(s.quality).slice(1);
    if (e.valRes) e.valRes.textContent = Math.round(s.resScale * 100) + '%';
    if (e.valSens) e.valSens.textContent = (+s.sensitivity).toFixed(2);
    if (e.valInvert) e.valInvert.textContent = s.invertY ? 'On' : 'Off';
    if (e.valVol) e.valVol.textContent = Math.round(s.volume * 100) + '%';
  }

  _apply(save) {
    const G = this.G;
    if (G) G.quality = this.settings.quality;
    if (save) { try { localStorage.setItem('last-extraction-settings', JSON.stringify(this.settings)); } catch (e) {} }
    if (G && G.events && typeof G.events.emit === 'function') { try { G.events.emit('settings', this.settings); } catch (e) {} }
    if (G && G.audio && typeof G.audio.setVolume === 'function') { try { G.audio.setVolume(this.settings.volume); } catch (e) {} }
  }

  _load() {
    try { const raw = localStorage.getItem('last-extraction-settings'); if (raw) return JSON.parse(raw) || {}; } catch (e) {}
    return {};
  }
}
