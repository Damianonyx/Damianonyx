import {
  CYL, G, STROKES,
  exhaustLift, intakeLift, pressureAt, strokeOf, theta, wrap,
} from './cycle.js';
import { createChart } from './chart.js';
import { createLoop } from './pv.js';
import { createTach } from './tach.js';

const MM = 43;

function byId(id) { return document.getElementById(id); }

function setText(el, v) {
  if (!el) return;
  if (el.__txt !== v) { el.__txt = v; el.textContent = v; }
}

function setAttr(el, name, v) {
  if (!el) return;
  const k = '__attr_' + name;
  if (el[k] !== v) { el[k] = v; el.setAttribute(name, v); }
}

function removeAttr(el, name) {
  if (!el) return;
  const k = '__attr_' + name;
  if (el[k] !== null && el[k] !== undefined) { el[k] = null; el.removeAttribute(name); }
}

function setBoolAttr(el, name, on, v = '1') {
  if (on) setAttr(el, name, v);
  else removeAttr(el, name);
}

function setProp(el, name, v) {
  if (!el) return;
  const k = '__prop_' + name;
  if (el[k] !== v) { el[k] = v; el.style.setProperty(name, v); }
}

function setStyle(el, prop, v) {
  if (!el) return;
  const k = '__style_' + prop;
  if (el[k] !== v) { el[k] = v; el.style[prop] = v; }
}

function setClass(el, cls, on) {
  if (!el) return;
  const k = '__cls_' + cls;
  if (el[k] !== on) { el[k] = on; el.classList.toggle(cls, on); }
}

function pick(s, state, key) {
  return s[key] !== undefined ? s[key] : state[key];
}

export function createPanels(app) {
  const strokeEl = byId('stroke');
  const sCyl = byId('s-cyl');
  const sNum = byId('s-num');
  const sName = byId('s-name');
  const sNick = byId('s-nick');
  const sText = byId('s-text');
  const sList = byId('s-list');
  const strokeBtns = sList ? Array.from(sList.querySelectorAll('button[data-stroke]')) : [];

  const rCrank = byId('r-crank');
  const rInt = byId('r-int');
  const rExh = byId('r-exh');
  const rSpark = byId('r-spark');
  const rPress = byId('r-press');
  const bInt = byId('b-int');
  const bExh = byId('b-exh');
  const bPress = byId('b-press');

  const toggles = [
    ['casing', byId('t-casing')],
    ['gas', byId('t-gas')],
    ['labels', byId('t-labels')],
    ['orbit', byId('t-orbit')],
  ];
  const slowBtns = Array.from(document.querySelectorAll('[data-slow]'));
  const play = byId('play');
  const playWord = byId('play-word');
  const back = byId('back');
  const next = byId('next');
  const pedal = byId('pedal');
  const pedalV = byId('pedal-v');

  const tachSvg = byId('tach');
  const pvSvg = byId('pv');
  const chartSvg = byId('chart');

  const tach = createTach(tachSvg);
  const loop = createLoop(pvSvg);
  const chart = createChart(chartSvg, app);

  for (const [name, btn] of toggles) {
    if (btn) btn.addEventListener('click', () => app.actions.toggle(name));
  }
  for (const btn of slowBtns) {
    btn.addEventListener('click', () => app.actions.slow(Number(btn.dataset.slow)));
  }
  if (play) play.addEventListener('click', () => app.actions.playPause());
  if (back) back.addEventListener('click', () => app.actions.back());
  if (next) next.addEventListener('click', () => app.actions.next());
  for (const btn of strokeBtns) {
    btn.addEventListener('click', () => app.actions.stroke(Number(btn.dataset.stroke)));
  }
  if (pedal) {
    pedal.addEventListener('input', () => {
      const v = Number(pedal.value);
      app.actions.pedal(v / 100);
      pedal.style.setProperty('--v', v + '%');
      setText(pedalV, v + '%');
    });
  }

  function onKey(e) {
    if (e.defaultPrevented) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    const tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    if (e.code === 'Space' || e.key === ' ') {
      if (tag === 'BUTTON' || tag === 'A') return;
      e.preventDefault();
      app.actions.playPause();
      return;
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      app.actions.back();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      app.actions.next();
    } else if (e.key >= '1' && e.key <= '4') {
      app.actions.follow(Number(e.key) - 1);
    }
  }
  window.addEventListener('keydown', onKey);

  let acc = 0;
  let lastFollow = -1;
  let lastPlaying = null;

  const snap = {
    A: 0,
    follow: 0,
    th: 0,
    k: -1,
    st: STROKES[0],
    cyl: CYL[0],
    cyc: undefined,
  };

  function refreshSnapshot(s, state, A, follow) {
    const th = theta(A, follow);
    const k = strokeOf(th);
    snap.A = A;
    snap.follow = follow;
    snap.th = th;
    snap.k = k;
    snap.st = STROKES[k];
    snap.cyl = CYL[follow];
    snap.cyc = pick(s, state, 'cycle');
    renderStrokePanel();
    updateReadings(snap.th, snap.cyc, snap.A);
  }

  function renderStrokePanel() {
    const k = snap.k;
    const st = snap.st;
    const cyl = snap.cyl;
    setText(sCyl, String(cyl.n));
    setText(sNum, String(k + 1));
    setText(sName, st.name);
    setText(sNick, st.nick);
    setText(sText, st.text);
    setProp(strokeEl, '--stroke', st.color);
    for (let i = 0; i < strokeBtns.length; i++) {
      const on = i === k;
      setBoolAttr(strokeBtns[i], 'data-on', on, '1');
      if (on) setAttr(strokeBtns[i], 'aria-current', 'step');
      else removeAttr(strokeBtns[i], 'aria-current');
    }
  }

  function update(s, dt) {
    dt = dt || 0;
    const state = app.state || {};
    const A = pick(s, state, 'A') ?? 0;
    const follow = Math.max(0, Math.min(3, (pick(s, state, 'follow') ?? 0) | 0));
    const throttle = pick(s, state, 'throttle') ?? 0;
    const playing = pick(s, state, 'playing') !== undefined ? !!pick(s, state, 'playing') : true;
    const slow = pick(s, state, 'slow');
    const show = pick(s, state, 'show') || {};
    const rpm = pick(s, state, 'rpm') ?? 0;

    const followChanged = follow !== lastFollow;
    const playingChanged = playing !== lastPlaying;
    lastFollow = follow;
    lastPlaying = playing;

    if (!playing || state.scrubbing || followChanged || playingChanged) {
      acc = 0;
      refreshSnapshot(s, state, A, follow);
    } else {
      const w = Math.abs((rpm * 6) / (slow || 1));
      if (w >= 500) {
        acc += dt;
        if (acc >= 0.3) {
          acc = 0;
          refreshSnapshot(s, state, A, follow);
        }
      } else {
        const kNow = strokeOf(theta(A, follow));
        if (kNow !== snap.k) {
          acc = 0;
          refreshSnapshot(s, state, A, follow);
        } else {
          acc += dt;
          if (acc >= 0.05) {
            acc = 0;
            refreshSnapshot(s, state, A, follow);
          }
        }
      }
    }

    for (const [name, btn] of toggles) {
      setAttr(btn, 'aria-pressed', show[name] ? 'true' : 'false');
    }
    for (const btn of slowBtns) {
      setAttr(btn, 'aria-pressed', Number(btn.dataset.slow) === Number(slow) ? 'true' : 'false');
    }
    setAttr(play, 'data-playing', playing ? '1' : '0');
    setAttr(play, 'aria-label', playing ? 'Pause' : 'Play');
    setText(playWord, playing ? 'Pause' : 'Play');

    const pct = Math.round(throttle * 100);
    if (pedal) {
      const pv = String(pct);
      if (pedal.value !== pv) pedal.value = pv;
      setProp(pedal, '--v', pct + '%');
      setText(pedalV, pct + '%');
    }

    if (tach) tach.update(rpm, dt);
    if (loop) loop.update(s);
    if (chart) chart.update(s, dt);
  }

  function updateReadings(th, cyc, A) {
    setText(rCrank, Math.floor(wrap(A)) + '°');
    const li = intakeLift(th);
    const le = exhaustLift(th);
    const mmi = li * MM;
    const mme = le * MM;
    setText(rInt, mmi < 0.02 ? 'shut' : mmi.toFixed(1) + ' mm open');
    setText(rExh, mme < 0.02 ? 'shut' : mme.toFixed(1) + ' mm open');

    const spark = cyc ? cyc.spark : 0;
    const adv = cyc ? cyc.advance : 0;
    const ds = wrap(th - spark, 720);
    const flash = ds <= 16;
    setText(rSpark, flash ? 'FLASH' : 'fires ' + Math.round(adv) + '° before top');
    setClass(rSpark, 'flash', flash);
    setStyle(rSpark, 'color', flash ? 'var(--red)' : '');

    const p = cyc ? pressureAt(cyc, th) : 1;
    setText(rPress, (p < 10 ? p.toFixed(1) : String(Math.round(p))) + ' bar');
    setStyle(bInt, 'width', (Math.max(0, Math.min(1, li / G.camLift)) * 100).toFixed(1) + '%');
    setStyle(bExh, 'width', (Math.max(0, Math.min(1, le / G.camLift)) * 100).toFixed(1) + '%');
    setStyle(bPress, 'width', (Math.min(100, Math.sqrt(Math.max(0, p) / 70) * 100)).toFixed(1) + '%');
  }

  function layout() {
    if (tach && tach.layout) tach.layout();
    if (loop && loop.layout) loop.layout();
    if (chart && chart.layout) chart.layout();
  }

  return { update, layout };
}
