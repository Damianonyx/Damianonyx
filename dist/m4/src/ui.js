// ui.js — fills and wires the page's controls and readouts.
// DOM only: no Three.js, no clock reads, no random.

const NS = 'http://www.w3.org/2000/svg';
const MAX_RPM = 7500;
const WHEEL_KMH = (2 * Math.PI * 0.3395 * 60) / 1000;
const GEARS = ['P', 'R', 'N', '1', '2', '3', '4', '5', '6', '7', '8'];
const TOGGLES = [
  ['t-body', 'body'], ['t-xray', 'xray'], ['t-power', 'power'],
  ['t-air', 'air'], ['t-heat', 'heat'], ['t-labels', 'labels'], ['t-orbit', 'orbit']
];

function num(v, d = 0) {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}

function pickNum(obj, keys, fallback) {
  if (obj && typeof obj === 'object') {
    for (const k of keys) {
      const v = obj[k];
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
    }
  }
  return fallback;
}

function fmtInt(n) {
  const v = Math.round(n);
  const s = Math.abs(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (v < 0 ? '-' : '') + s;
}

function svgEl(tag, attrs) {
  const el = document.createElementNS(NS, tag);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  return el;
}

function overlaps(a, b) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

export function createUI({ app, sections, stages, spec, torqueCurve, powerLegend, heatPalette }) {
  const $ = (id) => document.getElementById(id);

  // --- cached elements -------------------------------------------------
  const sheet = $('sheet');
  const stageEl = $('stage');
  const loadingEl = $('loading');
  const loadingText = $('loading-text');
  const loadingBar = $('loading-bar');
  const sectionList = $('sections');
  const sectionInfo = $('section-info');
  const carInfo = $('car-info');
  const siTitle = $('si-title');
  const siText = $('si-text');
  const siPoints = $('si-points');
  const siDemo = $('si-demo');
  const siDot = siDemo ? siDemo.querySelector('i') : null;
  const siDemoText = siDemo ? siDemo.querySelector('span') : null;
  const siClose = $('si-close');
  const gearsEl = $('gears');
  const oGear = $('o-gear');
  const legendEl = $('legend');
  const legendTitle = $('legend-title');
  const legendBody = $('legend-body');
  const partEl = $('part');
  const partNo = $('part-no');
  const partName = $('part-name');
  const partText = $('part-text');
  const partFacts = $('part-facts');
  const partClose = $('part-close');
  const partFocus = $('part-focus');
  const tlStage = $('tl-stage');
  const tlNote = $('tl-note');
  const tlPct = $('tl-pct');
  const tlTrack = $('tl-track');
  const tlFill = $('tl-fill');
  const tlHandle = $('tl-handle');
  const tlTicks = $('tl-ticks');
  const tbScale = $('tb-scale');
  const tbState = $('tb-state');
  const filmEl = $('film');
  const curve = $('curve');

  const oSpread = $('o-spread');
  const oSpeed = $('o-speed');
  const oRpm = $('o-rpm');
  const oSteer = $('o-steer');
  const oSusp = $('o-susp');
  const oBrake = $('o-brake');
  const cSpread = $('c-spread');
  const cSpeed = $('c-speed');
  const cRpm = $('c-rpm');
  const cSteer = $('c-steer');
  const cSusp = $('c-susp');
  const cBrake = $('c-brake');

  const rTorque = $('r-torque');
  const rPower = $('r-power');
  const rPs = $('r-ps');
  const rWheel = $('r-wheel');
  const rKmh = $('r-kmh');
  const rBrake = $('r-brake');
  const rBrake2 = $('r-brake2');
  const barTorque = $('bar-torque');
  const barPower = $('bar-power');
  const barWheel = $('bar-wheel');
  const barBrake = $('bar-brake');

  // --- small DOM helpers ----------------------------------------------
  const styleCache = new WeakMap();
  const varCache = new WeakMap();
  function setText(el, txt) {
    if (el && el.textContent !== txt) el.textContent = txt;
  }
  function setAttr(el, name, val) {
    if (!el) return;
    if (val === null || val === undefined) {
      if (el.hasAttribute(name)) el.removeAttribute(name);
    } else {
      const s = String(val);
      if (el.getAttribute(name) !== s) el.setAttribute(name, s);
    }
  }
  function setStyle(el, prop, val) {
    if (!el) return;
    let m = styleCache.get(el);
    if (!m) { m = {}; styleCache.set(el, m); }
    if (m[prop] !== val) { m[prop] = val; el.style[prop] = val; }
  }
  function setStyleVar(el, name, val) {
    if (!el) return;
    let m = varCache.get(el);
    if (!m) { m = {}; varCache.set(el, m); }
    if (m[name] !== val) { m[name] = val; el.style.setProperty(name, val); }
  }
  function setPressed(el, on) {
    setAttr(el, 'aria-pressed', on ? 'true' : 'false');
  }
  function setOn(el, on) {
    setAttr(el, 'data-on', on ? '1' : null);
  }
  function setBodyData(key, val) {
    const attr = 'data-' + key;
    if (val === null || val === undefined || val === '') document.body.removeAttribute(attr);
    else document.body.setAttribute(attr, String(val));
  }

  // --- local stage lookup ---------------------------------------------
  function stageAt(p) {
    const t = Math.min(Math.max(p, 0), 1);
    if (Number.isNaN(t)) return 0;
    for (const s of stages) if (t <= s.at) return s.k;
    return stages[stages.length - 1].k;
  }

  // --- build section list ---------------------------------------------
  const sectionButtons = new Map();
  for (const s of sections) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.id = s.id;
    b.setAttribute('aria-pressed', 'false');
    const no = document.createElement('span');
    no.className = 'no';
    no.textContent = s.no;
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = s.name;
    b.append(no, nm);
    b.addEventListener('click', () => {
      app.do('section', app.state.section === s.id ? null : s.id);
    });
    li.append(b);
    sectionList.append(li);
    sectionButtons.set(s.id, b);
  }

  // --- build gear selector --------------------------------------------
  const gearButtons = new Map();
  for (const g of GEARS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.dataset.gear = g;
    b.textContent = g;
    b.setAttribute('aria-checked', 'false');
    b.tabIndex = -1;
    b.addEventListener('click', () => selectGear(g, true));
    gearsEl.append(b);
    gearButtons.set(g, b);
  }
  function selectGear(g, focus) {
    const value = /^\d+$/.test(g) ? Number(g) : g;
    app.do('control', { key: 'gear', value });
    sync();
    if (focus) gearButtons.get(g)?.focus();
  }
  gearsEl.addEventListener('keydown', (e) => {
    const idx = GEARS.indexOf(String(app.controls.gear));
    let n = idx;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') n = Math.min(GEARS.length - 1, idx + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') n = Math.max(0, idx - 1);
    else if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = GEARS.length - 1;
    else return;
    e.preventDefault();
    selectGear(GEARS[n], true);
  });

  // --- build timeline ticks -------------------------------------------
  for (let k = 0; k <= 12; k++) {
    const st = stages[k];
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tick';
    b.dataset.k = String(k);
    b.style.left = ((k / 12) * 100).toFixed(4) + '%';
    b.setAttribute('aria-label', st.name);
    b.title = st.name;
    const line = document.createElement('i');
    line.className = 'tick-line';
    const name = document.createElement('span');
    name.className = 'tick-name';
    name.textContent = st.name;
    b.append(line, name);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      app.do('stage', k);
    });
    tlTicks.append(b);
  }

  // --- curve -----------------------------------------------------------
  let curveRefs = null;
  const curveSamples = [];
  let curveMaxT = 1;
  let curveMaxP = 1;
  if (curve && typeof torqueCurve === 'function') {
    const N = 75;
    for (let i = 0; i <= N; i++) {
      const rpm = (i / N) * MAX_RPM;
      let t = 0;
      try { t = Number(torqueCurve(rpm)); } catch { t = 0; }
      if (!Number.isFinite(t)) t = 0;
      t = Math.max(0, t);
      const p = (t * rpm * Math.PI * 2) / 60 / 1000;
      curveSamples.push([rpm, t, p]);
      if (t > curveMaxT) curveMaxT = t;
      if (p > curveMaxP) curveMaxP = p;
    }
    const CL = 34, CR = 258, CT = 10, CB = 86;
    const PW = CR - CL, PH = CB - CT;
    const xOf = (rpm) => CL + Math.min(1, Math.max(0, rpm / MAX_RPM)) * PW;
    const yT = (t) => CB - Math.min(1, Math.max(0, t / curveMaxT)) * PH;
    const yP = (p) => CB - Math.min(1, Math.max(0, p / curveMaxP)) * PH;
    const frag = document.createDocumentFragment();
    frag.append(svgEl('line', { x1: CL, y1: CB, x2: CR, y2: CB, stroke: '#b9b6ac', 'stroke-width': 0.6 }));
    frag.append(svgEl('line', { x1: CL, y1: CT, x2: CL, y2: CB, stroke: '#b9b6ac', 'stroke-width': 0.6 }));
    const tl = svgEl('text', { x: 2, y: CT + 2, fill: '#6b6963', 'font-size': 7 });
    tl.textContent = 'Nm';
    const pl = svgEl('text', { x: 262, y: CT + 2, fill: '#6b6963', 'font-size': 7, 'text-anchor': 'end' });
    pl.textContent = 'kW';
    frag.append(tl, pl);
    const tPts = curveSamples.map(([r, t]) => `${xOf(r).toFixed(2)},${yT(t).toFixed(2)}`).join(' ');
    const pPts = curveSamples.map(([r, , p]) => `${xOf(r).toFixed(2)},${yP(p).toFixed(2)}`).join(' ');
    frag.append(svgEl('polyline', { fill: 'none', stroke: '#2a4fb0', 'stroke-width': 1.3, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', points: tPts }));
    frag.append(svgEl('polyline', { fill: 'none', stroke: '#e2552b', 'stroke-width': 1.3, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', points: pPts }));
    const hair = svgEl('line', { y1: CT, y2: CB, stroke: '#8a877f', 'stroke-width': 0.6, 'stroke-dasharray': '2 2' });
    const dot = svgEl('circle', { r: 2.4, fill: '#1b1a17', stroke: '#fbfbf8', 'stroke-width': 0.8 });
    frag.append(hair, dot);
    curve.replaceChildren(frag);
    curveRefs = { hair, dot, xOf, yT };
  }
  function updateCurvePoint(rpm, torque) {
    if (!curveRefs) return;
    const x = curveRefs.xOf(rpm).toFixed(2);
    const y = curveRefs.yT(torque).toFixed(2);
    curveRefs.hair.setAttribute('x1', x);
    curveRefs.hair.setAttribute('x2', x);
    curveRefs.dot.setAttribute('cx', x);
    curveRefs.dot.setAttribute('cy', y);
  }

  // --- bar maxima ------------------------------------------------------
  const specMaxT = pickNum(spec, ['maxTorque', 'torqueMax', 'torque'], curveMaxT);
  const specMaxP = pickNum(spec, ['maxPower', 'powerMax', 'power'], curveMaxP);
  const specMaxWheel = pickNum(spec, ['maxWheelRpm', 'maxWheel', 'wheelMax', 'maxWheelSpeed'], 4000);
  const specMaxTemp = pickNum(spec, ['maxBrakeTemp', 'maxTemp', 'brakeMax', 'maxBrake'], 930);

  // --- legend ----------------------------------------------------------
  const legendOrder = [];
  const prevToggles = { power: false, air: false, heat: false };
  let lastShownLegend = null;
  function legendItem(item) {
    if (typeof item === 'string') return { label: item, color: '#8a877f' };
    if (item && typeof item === 'object') {
      return {
        label: String(item.label ?? item.name ?? item.text ?? item.title ?? ''),
        color: String(item.color ?? item.hex ?? item.c ?? item.fill ?? '#8a877f')
      };
    }
    return { label: '', color: '#8a877f' };
  }
  function addKey(label, color) {
    const key = document.createElement('span');
    key.className = 'key';
    const sw = document.createElement('i');
    sw.className = 'swatch';
    sw.style.background = color;
    const lb = document.createElement('span');
    lb.textContent = label;
    key.append(sw, lb);
    legendBody.append(key);
  }
  function buildLegend(kind) {
    legendBody.replaceChildren();
    if (kind === 'power') {
      legendTitle.textContent = 'Power flow';
      const items = Array.isArray(powerLegend) ? powerLegend : [];
      for (const it of items) {
        const { label, color } = legendItem(it);
        addKey(label, color);
      }
    } else if (kind === 'heat') {
      legendTitle.textContent = 'Heat';
      const bar = document.createElement('div');
      bar.className = 'heat-bar';
      const grad = document.createElement('i');
      const stops = [];
      for (let i = 0; i <= 10; i++) {
        const t = i / 10;
        let c = '#8a877f';
        try { c = heatPalette(t); if (c && typeof c.getStyle === 'function') c = c.getStyle(); } catch { c = '#8a877f'; }
        stops.push(`${c} ${(t * 100).toFixed(0)}%`);
      }
      grad.style.background = `linear-gradient(90deg, ${stops.join(', ')})`;
      bar.append(grad);
      const marks = document.createElement('div');
      marks.className = 'heat-marks';
      const range = [[90, 0], [400, ((400 - 90) / (930 - 90)) * 100], [930, 100]];
      for (const [v, pos] of range) {
        const m = document.createElement('span');
        m.style.left = pos.toFixed(2) + '%';
        m.textContent = `${v} °C`;
        marks.append(m);
      }
      legendBody.append(bar, marks);
    } else {
      legendTitle.textContent = 'Airflow';
      addKey('Slow', '#2a4fb0');
      addKey('Free stream', '#1b9aa0');
      addKey('Fast', '#e2552b');
    }
  }
  function updateLegendOrder(st) {
    for (const key of ['power', 'air', 'heat']) {
      const on = !!st[key];
      const i = legendOrder.indexOf(key);
      if (on) {
        if (!prevToggles[key] || i === -1) {
          if (i !== -1) legendOrder.splice(i, 1);
          legendOrder.unshift(key);
        }
      } else if (i !== -1) {
        legendOrder.splice(i, 1);
      }
      prevToggles[key] = on;
    }
  }

  // --- slider painting -------------------------------------------------
  function paintSlider(el) {
    if (!el) return;
    const min = +el.min || 0;
    const max = +el.max || 100;
    const v = +el.value || 0;
    const pct = ((v - min) / (max - min)) * 100;
    setStyleVar(el, '--v', pct.toFixed(2) + '%');
  }
  const pointers = new WeakSet();
  document.addEventListener('pointerdown', (e) => { if (e.target instanceof Element) pointers.add(e.target); }, true);
  document.addEventListener('pointerup', (e) => { if (e.target instanceof Element) pointers.delete(e.target); }, true);
  document.addEventListener('pointercancel', (e) => { if (e.target instanceof Element) pointers.delete(e.target); }, true);
  function syncSlider(el, v) {
    if (!el) return;
    // don't fight the user: never overwrite a slider that is being dragged
    if (el === document.activeElement && pointers.has(el) && +el.value !== v) return;
    if (+el.value !== v) el.value = v;
    paintSlider(el);
  }
  for (const el of [cSteer, cSusp]) if (el) el.dataset.center = '50';

  function wireSlider(el, kind) {
    if (!el) return;
    el.addEventListener('input', () => {
      const v = +el.value;
      if (kind === 'spread') app.do('spread', v / 100);
      else if (kind === 'speed') app.do('speed', v / 100);
      else if (kind === 'rpm') app.do('control', { key: 'rpm', value: v });
      else if (kind === 'steer') app.do('control', { key: 'steer', value: v / 100 });
      else if (kind === 'susp') app.do('control', { key: 'susp', value: v / 100 });
      else if (kind === 'brake') app.do('control', { key: 'brake', value: v / 100 });
      sync();
      paintSlider(el);
    });
    if (kind === 'steer' || kind === 'susp' || kind === 'brake') {
      el.addEventListener('dblclick', () => {
        el.value = '0';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
  }
  wireSlider(cSpread, 'spread');
  wireSlider(cSpeed, 'speed');
  wireSlider(cRpm, 'rpm');
  wireSlider(cSteer, 'steer');
  wireSlider(cSusp, 'susp');
  wireSlider(cBrake, 'brake');

  // --- transport, toggles, sound, film ---------------------------------
  $('b-play').addEventListener('click', () => app.do('play'));
  $('b-pause').addEventListener('click', () => app.do('pause'));
  $('b-reverse').addEventListener('click', () => app.do('reverse'));
  $('b-reset').addEventListener('click', () => app.do('reset'));
  $('b-sound').addEventListener('click', () => app.do('sound'));
  $('b-film').addEventListener('click', () => app.do('film'));
  for (const [id, key] of TOGGLES) $(id).addEventListener('click', () => app.do('toggle', key));

  // --- section info ----------------------------------------------------
  let currentSection = null;
  function renderDemoLine() {
    if (!currentSection || !siDemo) return;
    const demo = !!app.state.demo;
    siDemo.classList.toggle('resume', !demo);
    if (siDot) setStyle(siDot, 'display', demo ? '' : 'none');
    setText(siDemoText, demo ? currentSection.demoText : 'Resume the demonstration');
    if (demo) {
      siDemo.removeAttribute('role');
      siDemo.removeAttribute('tabindex');
    } else {
      siDemo.setAttribute('role', 'button');
      siDemo.tabIndex = 0;
    }
  }
  function setSection(section) {
    currentSection = section;
    if (!section) {
      sectionInfo.hidden = true;
      carInfo.hidden = false;
      return;
    }
    sectionInfo.hidden = false;
    carInfo.hidden = true;
    setText(siTitle, section.title);
    setText(siText, section.text);
    const pts = section.points || [];
    const frag = document.createDocumentFragment();
    for (const p of pts) {
      const li = document.createElement('li');
      li.textContent = p;
      frag.append(li);
    }
    siPoints.replaceChildren(frag);
    renderDemoLine();
  }
  siClose.addEventListener('click', () => app.do('section', null));
  siDemo.addEventListener('click', () => {
    if (!app.state.demo) app.do('demo', true);
  });
  siDemo.addEventListener('keydown', (e) => {
    if (!app.state.demo && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      app.do('demo', true);
    }
  });

  // --- part info -------------------------------------------------------
  let currentPartId = null;
  function setInfo(part) {
    if (!part) {
      partEl.hidden = true;
      currentPartId = null;
      return;
    }
    partEl.hidden = false;
    currentPartId = part.id;
    setText(partNo, String(part.no).padStart(2, '0'));
    setText(partName, part.name);
    setText(partText, part.text);
    const facts = part.facts || [];
    const frag = document.createDocumentFragment();
    for (const [k, v] of facts) {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      frag.append(dt, dd);
    }
    partFacts.replaceChildren(frag);
  }
  partClose.addEventListener('click', () => app.do('part', null));
  partFocus.addEventListener('click', () => {
    if (currentPartId) app.do('focus', currentPartId);
  });

  // --- timeline --------------------------------------------------------
  let dragging = false;
  let pending = null;          // pointerdown on a tick: { x, id, pending }
  let dragHappened = false;    // a drag began since the last pointerdown
  function pFromEvent(e) {
    const r = tlTrack.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  }
  tlTrack.style.touchAction = 'none';
  tlTrack.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) {
      pending = { x: e.clientX, id: e.pointerId, pending: true };
      dragHappened = false;
      return;
    }
    pending = null;
    dragging = true;
    dragHappened = true;
    try { tlTrack.setPointerCapture(e.pointerId); } catch {}
    app.do('progress', pFromEvent(e));
    e.preventDefault();
  });
  tlTrack.addEventListener('pointermove', (e) => {
    if (!dragging && pending && pending.pending && pending.id === e.pointerId &&
        Math.abs(e.clientX - pending.x) > 4) {
      pending.pending = false;
      dragging = true;
      dragHappened = true;
      try { tlTrack.setPointerCapture(e.pointerId); } catch {}
    }
    if (!dragging) return;
    app.do('progress', pFromEvent(e));
  });
  function endDrag() {
    if (!dragging && !pending) return;
    dragging = false;
    pending = null;
  }
  tlTrack.addEventListener('click', (e) => {
    if (dragHappened) {
      dragHappened = false;
      e.stopPropagation();
      e.preventDefault();
    }
  }, true);
  tlTrack.addEventListener('pointerup', endDrag);
  tlTrack.addEventListener('pointercancel', endDrag);
  tlTrack.addEventListener('keydown', (e) => {
    const p = num(app.state.p, 1);
    const k = stageAt(p);
    let np = p;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') np = Math.max(0, p - 0.01);
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') np = Math.min(1, p + 0.01);
    else if (e.key === 'PageUp') { app.do('stage', Math.min(12, k + 1)); e.preventDefault(); return; }
    else if (e.key === 'PageDown') { app.do('stage', Math.max(0, k - 1)); e.preventDefault(); return; }
    else if (e.key === 'Home') np = 0;
    else if (e.key === 'End') np = 1;
    else return;
    e.preventDefault();
    app.do('progress', np);
  });
  function renderTimelinePos() {
    const pct = (num(app.state.p, 1) * 100).toFixed(2) + '%';
    setStyle(tlFill, 'width', pct);
    setStyle(tlHandle, 'left', pct);
    setStyleVar(tlTrack, '--v', pct);
  }
  function renderTimelineText() {
    const p = num(app.state.p, 1);
    const k = stageAt(p);
    let label;
    if (p <= 0) label = 'Bare chassis';
    else if (p >= 1) label = 'Fully assembled';
    else label = `Stage ${k} of 12 · ${stages[k].name}`;
    setText(tlStage, label);
    setText(tlNote, stages[k].note);
    setText(tlPct, `${Math.round(p * 100)} %`);
    setAttr(tlTrack, 'aria-valuenow', String(Math.round(p * 100)));
    setAttr(tlTrack, 'aria-valuetext', p <= 0 ? 'Bare chassis' : p >= 1 ? 'Fully assembled' : stages[k].name);
  }

  // --- tabs ------------------------------------------------------------
  const tabs = Array.from(document.querySelectorAll('.tabs [role="tab"]'));
  function setTab(tab) {
    if (sheet) sheet.dataset.tab = tab;
    for (const b of tabs) {
      const on = b.dataset.tab === tab;
      setAttr(b, 'aria-selected', on ? 'true' : 'false');
      const ti = on ? 0 : -1;
      if (b.tabIndex !== ti) b.tabIndex = ti;
    }
  }
  for (const b of tabs) {
    b.addEventListener('click', () => setTab(b.dataset.tab));
    b.addEventListener('keydown', (e) => {
      const i = tabs.indexOf(b);
      let n = i;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') n = (i + 1) % tabs.length;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') n = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') n = 0;
      else if (e.key === 'End') n = tabs.length - 1;
      else return;
      e.preventDefault();
      setTab(tabs[n].dataset.tab);
      tabs[n].focus();
    });
  }
  setTab('left');

  // --- document shortcuts ---------------------------------------------
  function isEditable(t) {
    return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
  }
  document.addEventListener('keydown', (e) => {
    if (isEditable(e.target)) return;
    if (e.key === 'Escape') {
      if (app.state.part) { app.do('part', null); e.preventDefault(); }
      else if (app.state.section) { app.do('section', null); e.preventDefault(); }
      return;
    }
    if (e.key === ' ' || e.key === 'Spacebar') {
      const t = e.target;
      if (t && t.closest && t.closest('button,[role="radio"],[role="tab"],[role="slider"],a')) return;
      e.preventDefault();
      app.do(app.state.playing === 1 ? 'pause' : 'play');
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    switch (e.key.toLowerCase()) {
      case 'r': app.do('reset'); break;
      case 'l': app.do('toggle', 'labels'); break;
      case 'x': app.do('toggle', 'xray'); break;
      case 'b': app.do('toggle', 'body'); break;
    }
  });

  // --- text helpers ----------------------------------------------------
  function steerText(s) {
    const deg = Math.round(s * 450);
    if (Math.abs(deg) < 1) return 'straight';
    return `${Math.abs(deg)}° ${deg > 0 ? 'right' : 'left'}`;
  }
  function suspText(s) {
    if (Math.abs(s) < 1e-6) return 'level';
    const mm = Math.round(s > 0 ? s * 45 : s * 30);
    return `${mm} mm`;
  }

  // --- sync ------------------------------------------------------------
  function sync() {
    const st = app.state;
    const c = app.controls;
    for (const [id, key] of TOGGLES) setPressed($(id), !!st[key]);
    setPressed($('b-sound'), !!st.sound);
    setPressed($('b-film'), !!st.film);
    const playing = st.playing ?? 0;
    setOn($('b-play'), playing === 1);
    setOn($('b-pause'), playing === 0);
    setOn($('b-reverse'), playing === -1);
    for (const [id, b] of sectionButtons) setAttr(b, 'aria-pressed', st.section === id ? 'true' : 'false');

    syncSlider(cSpread, Math.round(num(st.spread) * 100));
    syncSlider(cSpeed, Math.round(num(st.speed, 1) * 100));
    syncSlider(cRpm, Math.round(num(c.rpm, 750)));
    syncSlider(cSteer, Math.round(num(c.steer) * 100));
    syncSlider(cSusp, Math.round(num(c.susp) * 100));
    syncSlider(cBrake, Math.round(num(c.brake) * 100));

    setText(oSpread, `${Math.round(num(st.spread) * 100)} %`);
    setText(oSpeed, `${num(st.speed, 1).toFixed(1)}×`);
    setText(oRpm, `${fmtInt(num(c.rpm, 750))} rpm`);
    setText(oSteer, steerText(num(c.steer)));
    setText(oSusp, suspText(num(c.susp)));
    setText(oBrake, `${Math.round(num(c.brake) * 100)} %`);
    setText(oGear, String(c.gear ?? 'P'));

    const req = String(c.gear ?? 'P');
    for (const [g, b] of gearButtons) {
      setAttr(b, 'aria-checked', g === req ? 'true' : 'false');
      const ti = g === req ? 0 : -1;
      if (b.tabIndex !== ti) b.tabIndex = ti;
    }

    setBodyData('section', st.section || null);
    setBodyData('film', st.film ? '1' : null);
    setBodyData('xray', st.xray ? '1' : null);

    if (filmEl) {
      const hidden = !st.film;
      if (filmEl.hidden !== hidden) filmEl.hidden = hidden;
      setAttr(filmEl, 'aria-hidden', hidden ? 'true' : 'false');
    }

    updateLegendOrder(st);
    const shown = legendOrder[0] || null;
    if (shown !== lastShownLegend) {
      lastShownLegend = shown;
      if (shown) {
        legendEl.hidden = false;
        buildLegend(shown);
      } else {
        legendEl.hidden = true;
      }
    }

    if (currentSection) renderDemoLine();
    renderTimelinePos();
    renderTimelineText();
  }

  // --- update ----------------------------------------------------------
  let textFrames = 7;
  let lastGearLive = null;
  function simVals(S, c) {
    const rpm = num(S.rpm, num(c.rpm, 750));
    const torque = num(S.torque);
    const power = num(S.power);
    let wheel = num(S.wheelRpm, -1);
    if (wheel < 0) wheel = num(S.wheel, -1);
    if (wheel < 0) wheel = num(S.wheelSpeed, -1);
    if (wheel < 0) wheel = num(S.wheels, 0);
    let frontT, rearT;
    const bt = S.brakeTemp;
    if (Array.isArray(bt)) {
      frontT = Math.max(num(bt[0]), num(bt[1]));
      rearT = Math.max(num(bt[2]), num(bt[3]));
    } else if (bt && typeof bt === 'object') {
      frontT = num(bt.front ?? bt.hottest);
      rearT = num(bt.rear);
    } else {
      frontT = num(S.brakeTemp ?? S.frontTemp ?? S.tempFront ?? S.brakeFront);
      rearT = num(S.brakeTempRear ?? S.rearTemp ?? S.tempRear ?? S.brakeRear);
    }
    return { rpm, torque, power, wheel, frontT, rearT };
  }
  function setBar(el, ratio) {
    const k = Math.max(0, Math.min(1, ratio)).toFixed(3);
    setStyleVar(el, '--k', k);
  }
  function renderText(live, v) {
    setText(rTorque, String(Math.round(v.torque)));
    setText(rPower, String(Math.round(v.power)));
    setText(rPs, `${Math.round(v.power * 1.3596)} PS`);
    setText(rWheel, String(Math.round(v.wheel)));
    setText(rKmh, `${Math.round(v.wheel * WHEEL_KMH)} km/h`);
    setText(rBrake, String(Math.round(v.frontT)));
    setText(rBrake2, `rear ${Math.round(v.rearT)} °C`);
    if (live) {
      setText(tbScale, live.scale ?? '');
      setText(tbState, live.stateText ?? '');
    }
    renderTimelineText();
  }
  function update(S, live) {
    S = S || {};
    const c = app.controls;
    const v = simVals(S, c);
    renderTimelinePos();
    setBar(barTorque, v.torque / specMaxT);
    setBar(barPower, v.power / specMaxP);
    setBar(barWheel, v.wheel / specMaxWheel);
    setBar(barBrake, v.frontT / specMaxTemp);
    updateCurvePoint(v.rpm, v.torque);

    const liveGear = S.gear == null ? '' : String(S.gear);
    if (liveGear !== lastGearLive) {
      lastGearLive = liveGear;
      for (const [g, b] of gearButtons) {
        if (g === liveGear) setAttr(b, 'data-live', '1');
        else setAttr(b, 'data-live', null);
      }
    }

    textFrames++;
    if (textFrames >= 8) {
      textFrames = 0;
      sync();
      renderText(live, v);
    }
  }

  // --- loading ---------------------------------------------------------
  function setLoading(fraction, text) {
    if (loadingEl) loadingEl.hidden = false;
    if (text != null) setText(loadingText, text);
    const f = Math.min(1, Math.max(0, num(fraction)));
    setStyle(loadingBar, 'width', `${Math.round(f * 100)}%`);
  }
  function hideLoading() {
    if (loadingEl) loadingEl.hidden = true;
  }

  // --- insets ----------------------------------------------------------
  function insets() {
    const r = stageEl.getBoundingClientRect();
    const small = 16;
    let left = small, right = small, top = small, bottom = small;
    const nav = document.querySelector('nav.left');
    const aside = document.querySelector('aside.right');
    const header = document.querySelector('header.top');
    const footer = document.querySelector('footer.bottom');
    if (nav) {
      const b = nav.getBoundingClientRect();
      if (overlaps(b, r)) left = Math.max(0, b.right - r.left);
    }
    if (aside) {
      const b = aside.getBoundingClientRect();
      if (overlaps(b, r)) right = Math.max(0, r.right - b.left);
    }
    if (header) {
      const b = header.getBoundingClientRect();
      if (overlaps(b, r)) top = Math.max(0, b.bottom - r.top);
    }
    if (footer) {
      const b = footer.getBoundingClientRect();
      if (overlaps(b, r)) bottom = Math.max(0, r.bottom - b.top);
    }
    return { left, right, top, bottom };
  }

  sync();
  return { sync, update, setInfo, setSection, setLoading, hideLoading, insets };
}
