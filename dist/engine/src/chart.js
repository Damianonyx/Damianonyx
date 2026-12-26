import { CYL, STROKES, wrap, strokeOf } from './cycle.js';
import { PAPER, INK, RED } from './materials.js';

const NS = 'http://www.w3.org/2000/svg';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const SANS = 'Geist, "Geist Variable", system-ui, -apple-system, sans-serif';
const SHORT = ['In', 'Comp', 'Power', 'Ex'];
const TINT = [0.22, 0.24, 1, 0.24];
const SOFT = '#5d636b';
const FLAG_W = 32;

function css(c) {
  if (c && c.isColor) return '#' + c.getHexString();
  if (typeof c === 'number') return '#' + c.toString(16).padStart(6, '0');
  return c || '#16181c';
}

function el(name, attrs, parent) {
  const n = document.createElementNS(NS, name);
  if (attrs) for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(n);
  return n;
}

export function createChart(svg, app) {
  const C_PAPER = css(PAPER);
  const C_INK = css(INK);
  const C_RED = css(RED);

  let W = 640, H = 160;
  let gutter = 64, plotW = 1, padTop = 22, rowBottom = 140, rowH = 28;
  let rows = [];
  let play = null;
  let built = false;
  let lastS = null, lastFollow = -1, lastSpark = null;
  let ariaLast = -1e9, ariaNow = null, ariaText = null;
  let press = null;

  svg.style.touchAction = 'none';
  svg.style.userSelect = 'none';
  svg.style.webkitUserSelect = 'none';

  function X(deg) {
    return gutter + (deg / 720) * plotW;
  }

  function layout() {
    const r = svg.getBoundingClientRect();
    W = Math.max(320, Math.round(svg.clientWidth || r.width || 640));
    H = Math.max(120, Math.round(svg.clientHeight || r.height || 160));
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('preserveAspectRatio', 'none');
    gutter = W < 560 ? 54 : 64;
    plotW = Math.max(40, W - gutter - 10);
    padTop = 22;
    rowH = (H - padTop - 20) / 4;
    rowBottom = padTop + 4 * rowH;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    rows = [];

    const axis = el('g', { class: 'axis', 'pointer-events': 'none' }, svg);
    el('line', { x1: X(0), y1: rowBottom, x2: X(720), y2: rowBottom, stroke: C_INK, 'stroke-width': 1, opacity: 0.55 }, axis);
    for (let d = 0; d <= 720; d += 90) {
      const x = X(d);
      el('line', { x1: x, y1: rowBottom, x2: x, y2: rowBottom + 4, stroke: C_INK, 'stroke-width': 1, opacity: 0.55 }, axis);
      if (d % 180 === 0) {
        el('text', { x: x, y: rowBottom + 15, 'text-anchor': d === 720 ? 'end' : 'middle', 'font-family': MONO, 'font-size': 10, fill: SOFT }, axis).textContent = d + '°';
      }
    }

    const narrow = plotW < 420;
    for (let i = 0; i < 4; i++) {
      const rowY = padTop + i * rowH;
      const cy = rowY + rowH / 2;
      const g = el('g', { 'data-row': i, class: 'row' }, svg);
      el('rect', { x: 0, y: rowY, width: W, height: rowH, fill: 'transparent' }, g);
      for (let k = 0; k < 4; k++) {
        const start = wrap(180 * k - CYL[i].offset, 720);
        const bw = plotW / 4;
        const x0 = X(start);
        const power = k === 2;
        el('rect', { x: x0 + 0.5, y: rowY + 0.5, width: bw - 1, height: rowH - 1, rx: 2, fill: css(STROKES[k].color), 'fill-opacity': TINT[k] }, g);
        el('text', {
          x: narrow ? x0 + 6 : x0 + bw / 2, y: cy,
          'text-anchor': narrow ? 'start' : 'middle', 'dominant-baseline': 'middle',
          'font-family': SANS, 'font-size': 12, 'font-weight': power ? 600 : 500,
          fill: power ? C_PAPER : C_INK, 'pointer-events': 'none'
        }, g).textContent = narrow ? SHORT[k] : (bw > 84 ? STROKES[k].name : SHORT[k]);
      }
      const spark = el('g', { class: 'spark', 'pointer-events': 'none', visibility: 'hidden' }, g);
      el('path', { d: 'M0,-5.5 L1.4,-1.4 L5.5,0 L1.4,1.4 L0,5.5 L-1.4,1.4 L-5.5,0 L-1.4,-1.4 Z', fill: C_RED, stroke: C_PAPER, 'stroke-width': 1, 'stroke-linejoin': 'round' }, spark);
      const outline = el('rect', { x: X(0) - 1, y: rowY - 1, width: plotW + 2, height: rowH + 2, rx: 3, fill: 'none', stroke: C_INK, 'stroke-width': 2, visibility: 'hidden', 'pointer-events': 'none' }, g);
      const lg = el('g', { role: 'button', tabindex: '0', 'aria-label': 'Follow cylinder ' + CYL[i].n, class: 'rowlabel', cursor: 'pointer' }, g);
      el('rect', { x: 0, y: rowY, width: gutter, height: rowH, fill: 'transparent' }, lg);
      const tri = el('path', { d: 'M0,' + (cy - 4.5) + ' L7,' + cy + ' L0,' + (cy + 4.5) + ' Z', fill: C_RED, visibility: 'hidden', 'pointer-events': 'none' }, lg);
      const lt = el('text', { x: gutter - 5, y: cy, 'text-anchor': 'end', 'dominant-baseline': 'middle', 'font-family': MONO, 'font-size': W < 560 ? 10 : 11, fill: C_INK, 'pointer-events': 'none' }, lg);
      lt.textContent = 'Cyl ' + CYL[i].n;
      rows.push({ g: g, spark: spark, outline: outline, tri: tri, lt: lt, cy: cy });
      lg.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
          e.preventDefault();
          e.stopPropagation();
          app.actions.follow(i);
        }
      });
      lg.addEventListener('click', function (e) {
        e.stopPropagation();
        app.actions.follow(i);
      });
    }

    const ph = el('g', { class: 'playhead', 'pointer-events': 'none' }, svg);
    const line = el('line', { x1: X(0), y1: 19, x2: X(0), y2: rowBottom, stroke: C_RED, 'stroke-width': 1.5 }, ph);
    const flag = el('g', {}, ph);
    el('rect', { x: -FLAG_W / 2, y: 2, width: FLAG_W, height: 13, rx: 2, fill: C_RED }, flag);
    el('path', { d: 'M-3,15 L3,15 L0,19 Z', fill: C_RED }, flag);
    const ft = el('text', { x: 0, y: 8.5, 'text-anchor': 'middle', 'dominant-baseline': 'middle', 'font-family': MONO, 'font-size': 10, 'font-weight': 700, fill: C_PAPER }, flag);
    ft.textContent = '0°';
    play = { line: line, flag: flag, ft: ft };

    built = true;
    lastFollow = -1;
    lastSpark = null;
    ariaLast = -1e9;
    ariaNow = null;
    ariaText = null;
    svg.setAttribute('aria-valuenow', '0');
    svg.setAttribute('aria-valuetext', '0 degrees, cylinder 1: intake');
    if (lastS) refresh(true);
  }

  function refresh(force) {
    if (!built || !lastS) return;
    const s = lastS;
    const a = wrap(s.A, 720);
    const px = X(a);
    play.line.setAttribute('x1', px);
    play.line.setAttribute('x2', px);
    const fx = Math.min(Math.max(px, FLAG_W / 2 + 2), W - FLAG_W / 2 - 2);
    play.flag.setAttribute('transform', 'translate(' + fx + ' 0)');
    const txt = Math.round(a) + '°';
    if (play.ft.textContent !== txt) play.ft.textContent = txt;
    if (s.cycle && s.cycle.spark != null && (force || s.cycle.spark !== lastSpark)) {
      lastSpark = s.cycle.spark;
      for (let i = 0; i < 4; i++) {
        const sx = X(wrap(s.cycle.spark - CYL[i].offset, 720));
        rows[i].spark.setAttribute('transform', 'translate(' + sx + ' ' + rows[i].cy + ')');
        rows[i].spark.setAttribute('visibility', 'visible');
      }
    }
    const f = s.follow | 0;
    if (force || f !== lastFollow) {
      lastFollow = f;
      for (let i = 0; i < 4; i++) {
        const on = i === f;
        rows[i].g.setAttribute('opacity', on ? '1' : '0.8');
        rows[i].outline.setAttribute('visibility', on ? 'visible' : 'hidden');
        rows[i].tri.setAttribute('visibility', on ? 'visible' : 'hidden');
        rows[i].lt.setAttribute('font-weight', on ? '700' : '400');
      }
    }
  }

  function update(s, dt) {
    if (!built) layout();
    lastS = s;
    refresh(false);
    const tnow = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    if (tnow - ariaLast >= 250) {
      ariaLast = tnow;
      const a = Math.round(wrap(s.A, 720));
      const f = s.follow | 0;
      const th = wrap(s.A + CYL[f].offset, 720);
      const now = String(a);
      const text = a + ' degrees, cylinder ' + CYL[f].n + ': ' + STROKES[strokeOf(th)].name.toLowerCase();
      if (now !== ariaNow) { ariaNow = now; svg.setAttribute('aria-valuenow', now); }
      if (text !== ariaText) { ariaText = text; svg.setAttribute('aria-valuetext', text); }
    }
  }

  function ensureSize() {
    if (built && (svg.clientWidth !== W || svg.clientHeight !== H)) layout();
  }

  function rowFromEvent(e) {
    let t = e.target;
    while (t && t !== svg) {
      if (t.hasAttribute && t.hasAttribute('data-row')) return Number(t.getAttribute('data-row'));
      t = t.parentNode;
    }
    return null;
  }

  function angleFromClientX(cx) {
    const r = svg.getBoundingClientRect();
    const x = (cx - r.left) * (W / Math.max(1, r.width));
    return Math.max(0, Math.min(720, ((x - gutter) / Math.max(1, plotW)) * 720));
  }

  function endPress(e, cancel) {
    if (!press) return;
    if (e && e.pointerId != null && e.pointerId !== press.id) return;
    const p = press;
    press = null;
    try { svg.releasePointerCapture(p.id); } catch (err) { /* already released */ }
    if (p.scrubbing) {
      app.actions.scrubEnd();
    } else if (!cancel && p.row != null) {
      app.actions.follow(p.row);
    }
  }

  svg.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const row = rowFromEvent(e);
    ensureSize();
    press = { id: e.pointerId, x0: e.clientX, row: row, scrubbing: false };
    try { svg.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  });

  svg.addEventListener('pointermove', function (e) {
    if (!press || e.pointerId !== press.id) return;
    if (!press.scrubbing && Math.abs(e.clientX - press.x0) > 4) {
      press.scrubbing = true;
      app.actions.scrubStart();
    }
    if (press.scrubbing) app.actions.scrub(angleFromClientX(e.clientX));
  });

  svg.addEventListener('pointerup', function (e) { endPress(e, false); });
  svg.addEventListener('pointercancel', function (e) { endPress(e, true); });
  svg.addEventListener('lostpointercapture', function (e) { endPress(e, true); });

  svg.addEventListener('keydown', function (e) {
    ensureSize();
    const s = lastS;
    const base = s ? s.A : 0;
    let handled = true;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const d = (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 15 : 5);
      app.actions.scrubStart();
      app.actions.scrub(wrap(base + d, 720));
      app.actions.scrubEnd();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const f = s ? (s.follow | 0) : 0;
      const n = wrap(f + (e.key === 'ArrowDown' ? 1 : -1), 4);
      app.actions.scrubStart();
      app.actions.follow(n);
      app.actions.scrubEnd();
    } else if (e.key === 'Home') {
      app.actions.scrubStart();
      app.actions.scrub(0);
      app.actions.scrubEnd();
    } else if (e.key === 'End') {
      app.actions.scrubStart();
      app.actions.scrub(720);
      app.actions.scrubEnd();
    } else {
      handled = false;
    }
    if (handled) e.preventDefault();
  });

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(function () {
      if (built && (svg.clientWidth !== W || svg.clientHeight !== H)) layout();
    });
    ro.observe(svg);
  }

  return { layout: layout, update: update };
}
