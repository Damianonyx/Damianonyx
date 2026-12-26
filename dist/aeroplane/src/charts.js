import { PHASES, DURATION } from './flight.js';
import { DEG, steadyCL, critical } from './physics.js';

const NS = 'http://www.w3.org/2000/svg';
const PAPER = '#fdfdfb';
const INK = '#16181c';
const GRID = '#c9d0d4';
const MUTED = '#5d636b';
const LIFT = '#1f5fbf';
const DRAG = '#c8321f';
const THRUST = '#2e8b4a';
const WEIGHT = '#d9781a';
const CLEAN = '#aab2b8';
const MONO = 'Geist Mono, monospace';
const SANS = 'Geist, sans-serif';
const TAU = Math.PI * 2;
const POLAR_MIN = -4;
const POLAR_MAX = 24;
const POLAR_CL = 2.6;
const TRAIL_N = 40;
const STRIP_CAP = 400;
const NICE = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
let nextId = 0;

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function el(tag, attrs, parent) {
  const node = document.createElementNS(NS, tag);
  if (attrs) {
    for (const k in attrs) {
      const v = attrs[k];
      if (v !== undefined && v !== null) node.setAttribute(k, String(v));
    }
  }
  if (parent) parent.appendChild(node);
  return node;
}

function attr(node, name, value) {
  const v = String(value);
  if (node.getAttribute(name) !== v) node.setAttribute(name, v);
}

function setContent(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function measure(svg, fallbackW, fallbackH) {
  svg.removeAttribute('viewBox');
  const w = Math.max(120, Math.round(svg.clientWidth || fallbackW));
  const h = Math.max(80, Math.round(svg.clientHeight || fallbackH));
  svg.setAttribute('width', String(w));
  svg.setAttribute('height', String(h));
  return { w, h };
}

function comma(v) {
  return String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function round1(v) {
  const r = Math.round(v * 10) / 10;
  return r === 0 ? 0 : r;
}

function signed1(v) {
  const r = round1(v);
  return (r < 0 ? '-' : '+') + Math.abs(r).toFixed(1) + '°';
}

function deg1(rad) {
  return (rad / DEG).toFixed(1) + '°';
}

function formatTime(t) {
  const total = Math.max(0, Math.floor(t + 1e-6));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m + ':' + (s < 10 ? '0' : '') + s;
}

function formatAlt(h) {
  const r = Math.round(h / 100) * 100;
  return r === 0 ? '0' : comma(r) + ' m';
}

function phaseIndexAt(t) {
  for (let i = PHASES.length - 1; i >= 0; i--) {
    if (t >= PHASES[i].t0 - 1e-9) return i;
  }
  return 0;
}

function niceCeil(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log(v) / Math.LN10));
  const f = v / p;
  for (let i = 0; i < NICE.length; i++) {
    if (f <= NICE[i] + 1e-9) return NICE[i] * p;
  }
  return 10 * p;
}

function arcPath(cx, cy, r, a0, a1) {
  let d = a1 - a0;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  if (Math.abs(d) < 0.0005) return '';
  const x0 = cx + r * Math.cos(a0);
  const y0 = cy + r * Math.sin(a0);
  const x1 = cx + r * Math.cos(a0 + d);
  const y1 = cy + r * Math.sin(a0 + d);
  const sweep = d > 0 ? 1 : 0;
  return 'M' + x0.toFixed(1) + ' ' + y0.toFixed(1)
    + 'A' + r.toFixed(1) + ' ' + r.toFixed(1) + ' 0 0 ' + sweep
    + ' ' + x1.toFixed(1) + ' ' + y1.toFixed(1);
}

function separateLabels(yA, yB, minY, maxY, out) {
  const available = Math.max(0, maxY - minY);
  const sep = Math.min(13, available);
  let a = clamp(yA, minY, maxY);
  let b = clamp(yB, minY, maxY);
  let lo = Math.min(a, b);
  let hi = Math.max(a, b);
  if (hi - lo < sep) {
    const mid = (lo + hi) * 0.5;
    lo = mid - sep * 0.5;
    hi = mid + sep * 0.5;
  }
  if (lo < minY) {
    hi += minY - lo;
    lo = minY;
  }
  if (hi > maxY) {
    lo -= hi - maxY;
    hi = maxY;
  }
  if (lo < minY) lo = minY;
  if (hi > maxY) hi = maxY;
  if (a <= b) {
    out[0] = lo;
    out[1] = hi;
  } else {
    out[0] = hi;
    out[1] = lo;
  }
}

export function createCharts({ polar, angles, timeline, lw, td }, flight) {
  let currentS = null;

  const polarC = createPolar(polar);
  const anglesC = createAngles(angles);
  const timelineC = createTimeline(timeline);
  const lwC = createStrip(lw, true);
  const tdC = createStrip(td, false);

  function update(S) {
    currentS = S;
    polarC.update(S);
    anglesC.update(S);
    timelineC.update(S);
    lwC.update(S);
    tdC.update(S);
  }

  function resize() {
    polarC.resize();
    anglesC.resize();
    timelineC.resize();
    lwC.resize();
    tdC.resize();
  }

  resize();
  return { update, resize };

  function createPolar(svg) {
    let w = 300, h = 210;
    let left = 38, right = 284, top = 26, bottom = 164;
    let pw = 246, ph = 138;
    let band, cleanPath, steadyPath, critLine, critLabel, stallLabel;
    let guideX, guideY, trail, point, grad;
    let drawnFlap = 0;
    let lastS = null;
    const clipId = 'polarClip' + (++nextId);
    const gradId = 'polarTrail' + (++nextId);
    const trailA = new Float32Array(TRAIL_N);
    const trailC = new Float32Array(TRAIL_N);
    const trailT = new Float32Array(TRAIL_N);
    let trailHead = 0, trailTail = 0, trailCount = 0;
    let trailSampleTime = -1e9;
    let hasFrame = false, lastFrameTime = 0, lastPlanT = 0;

    function alphaX(a) {
      return left + (a - POLAR_MIN) / (POLAR_MAX - POLAR_MIN) * pw;
    }

    function clY(c) {
      return bottom - c / POLAR_CL * ph;
    }

    function resize() {
      const m = measure(svg, 320, 220);
      w = m.w;
      h = m.h;
      left = 38;
      right = w - 16;
      top = 26;
      bottom = h - 46;
      pw = Math.max(10, right - left);
      ph = Math.max(10, bottom - top);
      build();
      if (lastS) update(lastS);
    }

    function build() {
      clear(svg);
      const defs = el('defs', null, svg);
      const clip = el('clipPath', { id: clipId }, defs);
      el('rect', { x: left, y: top, width: pw, height: ph }, clip);
      grad = el('linearGradient', {
        id: gradId, gradientUnits: 'userSpaceOnUse',
        x1: left, y1: top, x2: right, y2: top
      }, defs);
      el('stop', { offset: '0%', 'stop-color': LIFT, 'stop-opacity': 0 }, grad);
      el('stop', { offset: '100%', 'stop-color': LIFT, 'stop-opacity': 0.48 }, grad);

      band = el('rect', { y: top, height: ph, fill: DRAG, 'fill-opacity': 0.10 }, svg);
      stallLabel = el('text', {
        y: top + 12, fill: DRAG, 'font-family': MONO, 'font-size': 11,
        'text-anchor': 'middle'
      }, svg);
      setContent(stallLabel, 'stall');

      for (let i = 0; i < 5; i++) {
        const a = i * 5;
        const x = alphaX(a);
        el('line', { x1: x, y1: top, x2: x, y2: bottom, stroke: GRID, 'stroke-width': 0.7 }, svg);
        const tx = el('text', {
          x, y: bottom + 15, fill: MUTED, 'font-family': MONO,
          'font-size': 11, 'text-anchor': 'middle'
        }, svg);
        setContent(tx, String(a));
      }
      for (let i = 0; i < 2; i++) {
        const c = i + 1;
        const y = clY(c);
        el('line', { x1: left, y1: y, x2: right, y2: y, stroke: GRID, 'stroke-width': 0.7 }, svg);
        const ty = el('text', {
          x: left - 6, y: y + 4, fill: MUTED, 'font-family': MONO,
          'font-size': 11, 'text-anchor': 'end'
        }, svg);
        setContent(ty, String(c));
      }
      el('line', { x1: left, y1: top, x2: left, y2: bottom, stroke: INK, 'stroke-width': 0.9 }, svg);
      el('line', { x1: left, y1: bottom, x2: right, y2: bottom, stroke: INK, 'stroke-width': 0.9 }, svg);

      const curveG = el('g', { 'clip-path': 'url(#' + clipId + ')' }, svg);
      cleanPath = el('path', {
        fill: 'none', stroke: CLEAN, 'stroke-width': 1.2, opacity: 0
      }, curveG);
      steadyPath = el('path', { fill: 'none', stroke: LIFT, 'stroke-width': 2 }, curveG);
      critLine = el('path', {
        fill: 'none', stroke: DRAG, 'stroke-width': 1, 'stroke-dasharray': '4 3'
      }, curveG);

      guideX = el('line', {
        stroke: INK, 'stroke-opacity': 0.35, 'stroke-width': 0.8, 'stroke-dasharray': '2 3'
      }, svg);
      guideY = el('line', {
        stroke: INK, 'stroke-opacity': 0.35, 'stroke-width': 0.8, 'stroke-dasharray': '2 3'
      }, svg);
      trail = el('polyline', {
        fill: 'none', stroke: 'url(#' + gradId + ')', 'stroke-width': 1.4,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round', visibility: 'hidden'
      }, svg);
      point = el('circle', {
        r: 2.5, fill: LIFT, stroke: PAPER, 'stroke-width': 0.8
      }, svg);

      critLabel = el('text', {
        y: bottom + 30, fill: DRAG, 'font-family': MONO, 'font-size': 11
      }, svg);
      const clLabel = el('text', {
        x: 8, y: 14, fill: MUTED, 'font-family': MONO, 'font-size': 11
      }, svg);
      setContent(clLabel, 'CL');
      const alphaLabel = el('text', {
        x: right, y: h - 4, fill: MUTED, 'font-family': MONO, 'font-size': 11,
        'text-anchor': 'end'
      }, svg);
      setContent(alphaLabel, 'angle of attack');
      drawStatic(drawnFlap);
    }

    function drawStatic(flap) {
      const crit = critical(flap);
      const critDeg = crit.alpha / DEG;
      const cx = alphaX(clamp(critDeg, POLAR_MIN, POLAR_MAX));
      let d = '', dc = '';
      for (let i = 0; i <= 140; i++) {
        const a = POLAR_MIN + (POLAR_MAX - POLAR_MIN) * i / 140;
        const x = alphaX(a);
        const cmd = i === 0 ? 'M' : 'L';
        const y = clY(steadyCL(a * DEG, flap));
        const yc = clY(steadyCL(a * DEG, 0));
        d += cmd + x.toFixed(1) + ' ' + y.toFixed(1);
        dc += cmd + x.toFixed(1) + ' ' + yc.toFixed(1);
      }
      attr(steadyPath, 'd', d);
      attr(cleanPath, 'd', dc);
      attr(cleanPath, 'opacity', flap > 0.004 ? 0.55 : 0);
      attr(band, 'x', cx);
      attr(band, 'width', Math.max(0, right - cx));
      attr(critLine, 'd', 'M' + cx.toFixed(1) + ' ' + top.toFixed(1)
        + 'L' + cx.toFixed(1) + ' ' + bottom.toFixed(1));
      const labelLeft = cx > right - 70;
      attr(critLabel, 'x', cx + (labelLeft ? -4 : 4));
      attr(critLabel, 'text-anchor', labelLeft ? 'end' : 'start');
      setContent(critLabel, deg1(crit.alpha));
      const bandW = right - cx;
      attr(stallLabel, 'x', bandW < 36 ? right - 2 : (cx + right) * 0.5);
      attr(stallLabel, 'text-anchor', bandW < 36 ? 'end' : 'middle');
      drawnFlap = flap;
    }

    function clearTrail() {
      trailHead = 0;
      trailTail = 0;
      trailCount = 0;
      trailSampleTime = -1e9;
    }

    function pushTrail(S) {
      if (trailCount === TRAIL_N) trailTail = (trailTail + 1) % TRAIL_N;
      else trailCount++;
      trailA[trailHead] = S.alpha / DEG;
      trailC[trailHead] = S.CL;
      trailT[trailHead] = S.time;
      trailHead = (trailHead + 1) % TRAIL_N;
      trailSampleTime = S.time;
      while (trailCount > 0 && S.time - trailT[trailTail] > 3.0001) {
        trailTail = (trailTail + 1) % TRAIL_N;
        trailCount--;
      }
    }

    function updateTrail(S) {
      const planJump = hasFrame && (S.t < lastPlanT - 0.25 || S.t > lastPlanT + 1.0);
      if (!hasFrame || S.time < lastFrameTime - 1e-6 || planJump) clearTrail();
      if (S.dt > 0 && !S.paused) {
        if (trailCount === 0 || S.time - trailSampleTime >= 0.075) pushTrail(S);
      } else if (trailCount === 0) {
        pushTrail(S);
      }
      lastFrameTime = S.time;
      lastPlanT = S.t;
      hasFrame = true;
    }

    function update(S) {
      lastS = S;
      if (Math.abs(S.flap - drawnFlap) > 0.004) drawStatic(S.flap);
      updateTrail(S);
      if (trailCount > 1) {
        let pts = '';
        for (let i = 0; i < trailCount; i++) {
          const j = (trailTail + i) % TRAIL_N;
          const x = alphaX(clamp(trailA[j], POLAR_MIN, POLAR_MAX));
          const y = clY(clamp(trailC[j], 0, POLAR_CL));
          pts += x.toFixed(1) + ',' + y.toFixed(1) + ' ';
        }
        attr(trail, 'points', pts);
        attr(trail, 'visibility', 'visible');
        const oi = trailTail;
        const ni = (trailTail + trailCount - 1) % TRAIL_N;
        const ox = alphaX(clamp(trailA[oi], POLAR_MIN, POLAR_MAX));
        const oy = clY(clamp(trailC[oi], 0, POLAR_CL));
        const nx = alphaX(clamp(trailA[ni], POLAR_MIN, POLAR_MAX));
        const ny = clY(clamp(trailC[ni], 0, POLAR_CL));
        attr(grad, 'x1', ox);
        attr(grad, 'y1', oy);
        attr(grad, 'x2', Math.abs(nx - ox) + Math.abs(ny - oy) < 1 ? ox + 1 : nx);
        attr(grad, 'y2', ny);
      } else {
        attr(trail, 'visibility', 'hidden');
      }
      const x = alphaX(clamp(S.alpha / DEG, POLAR_MIN, POLAR_MAX));
      const y = clY(clamp(S.CL, 0, POLAR_CL));
      attr(guideX, 'x1', x);
      attr(guideX, 'x2', x);
      attr(guideX, 'y1', y);
      attr(guideX, 'y2', bottom);
      attr(guideY, 'x1', left);
      attr(guideY, 'x2', x);
      attr(guideY, 'y1', y);
      attr(guideY, 'y2', y);
      attr(point, 'cx', x);
      attr(point, 'cy', y);
      attr(point, 'fill', S.stalled ? DRAG : LIFT);
    }

    return { resize, update };
  }

  function createAngles(svg) {
    let w = 300, h = 190;
    let cx = 150, cy = 60, u = 1, rAlpha = 45, rPitch = 57;
    let flightG, aircraft, alphaArc, pitchArc;
    let gammaName, gammaVal, alphaName, alphaVal, pitchName, pitchVal, rule;
    let lastS = null;

    function resize() {
      const m = measure(svg, 320, 190);
      w = m.w;
      h = m.h;
      build();
      if (lastS) update(lastS);
    }

    function build() {
      clear(svg);
      const textH = 76;
      const bottom = h - textH;
      cy = Math.max(32, bottom * 0.48);
      cx = w * 0.5;
      u = clamp(Math.min(w / 175, h / 190), 0.5, 1.2);
      const maxR = Math.max(18, Math.min(w * 0.22, bottom - cy - 4));
      rPitch = maxR;
      rAlpha = Math.max(12, rPitch - 12 * u);

      el('line', {
        x1: 10, y1: cy, x2: w - 10, y2: cy,
        stroke: INK, 'stroke-opacity': 0.45, 'stroke-width': 0.9, 'stroke-dasharray': '4 4'
      }, svg);
      pitchArc = el('path', {
        fill: 'none', stroke: INK, 'stroke-opacity': 0.62, 'stroke-width': 1.1
      }, svg);
      alphaArc = el('path', { fill: 'none', stroke: INK, 'stroke-width': 1.6 }, svg);

      flightG = el('g', null, svg);
      el('line', {
        x1: 42 * u, y1: 0, x2: -70 * u, y2: 0,
        stroke: INK, 'stroke-width': 1.1
      }, flightG);
      el('path', {
        d: 'M' + (-82 * u).toFixed(1) + ' 0L' + (-66 * u).toFixed(1) + ' ' + (-4 * u).toFixed(1)
          + 'L' + (-66 * u).toFixed(1) + ' ' + (4 * u).toFixed(1) + 'Z',
        fill: INK
      }, flightG);

      aircraft = el('g', null, svg);
      const k = u;
      const silhouette = 'M' + (-52 * k).toFixed(1) + ' 0'
        + 'Q' + (-48 * k).toFixed(1) + ' ' + (-5 * k).toFixed(1) + ' ' + (-38 * k).toFixed(1) + ' ' + (-5 * k).toFixed(1)
        + 'L' + (-12 * k).toFixed(1) + ' ' + (-5 * k).toFixed(1)
        + 'L' + (8 * k).toFixed(1) + ' ' + (-5 * k).toFixed(1)
        + 'L' + (24 * k).toFixed(1) + ' ' + (-17 * k).toFixed(1)
        + 'L' + (34 * k).toFixed(1) + ' ' + (-17 * k).toFixed(1)
        + 'L' + (29 * k).toFixed(1) + ' ' + (-5 * k).toFixed(1)
        + 'L' + (43 * k).toFixed(1) + ' ' + (-3 * k).toFixed(1)
        + 'L' + (50 * k).toFixed(1) + ' 0'
        + 'L' + (43 * k).toFixed(1) + ' ' + (3 * k).toFixed(1)
        + 'L' + (25 * k).toFixed(1) + ' ' + (4 * k).toFixed(1)
        + 'L' + (-12 * k).toFixed(1) + ' ' + (5 * k).toFixed(1)
        + 'L' + (-38 * k).toFixed(1) + ' ' + (5 * k).toFixed(1)
        + 'Q' + (-48 * k).toFixed(1) + ' ' + (5 * k).toFixed(1) + ' ' + (-52 * k).toFixed(1) + ' 0Z';
      el('path', {
        d: silhouette, fill: '#e6e8ea', stroke: INK, 'stroke-width': 1.4,
        'stroke-linejoin': 'round'
      }, aircraft);
      el('line', {
        x1: -62 * u, y1: 0, x2: 62 * u, y2: 0,
        stroke: INK, 'stroke-opacity': 0.55, 'stroke-width': 0.8
      }, aircraft);

      const fs = clamp(w / 14.2, 9.5, 11.5);
      const y1 = h - 60, y2 = h - 44, y3 = h - 14;
      const base = {
        'font-family': MONO, 'font-size': fs, 'xml:space': 'preserve'
      };
      gammaName = el('text', Object.assign({
        x: 4, y: y1, fill: INK, 'text-anchor': 'start'
      }, base), svg);
      gammaVal = el('text', Object.assign({
        x: w - 4, y: y1, fill: INK, 'text-anchor': 'end'
      }, base), svg);
      alphaName = el('text', Object.assign({
        x: 4, y: y2, fill: INK, 'text-anchor': 'start', 'font-weight': 600
      }, base), svg);
      alphaVal = el('text', Object.assign({
        x: w - 4, y: y2, fill: INK, 'text-anchor': 'end', 'font-weight': 600
      }, base), svg);
      rule = el('line', {
        x1: 4, y1: h - 32, x2: w - 4, y2: h - 32, stroke: INK, 'stroke-width': 0.8
      }, svg);
      pitchName = el('text', Object.assign({
        x: 4, y: y3, fill: INK, 'text-anchor': 'start'
      }, base), svg);
      pitchVal = el('text', Object.assign({
        x: w - 4, y: y3, fill: INK, 'text-anchor': 'end'
      }, base), svg);
      setContent(gammaName, 'flight path');
      setContent(alphaName, 'angle of attack');
      setContent(pitchName, 'pitch');
    }

    function update(S) {
      lastS = S;
      const theta = S.theta;
      const gamma = S.gamma;
      attr(aircraft, 'transform', 'translate(' + cx.toFixed(1) + ' ' + cy.toFixed(1)
        + ') rotate(' + (theta / DEG).toFixed(1) + ')');
      attr(flightG, 'transform', 'translate(' + cx.toFixed(1) + ' ' + cy.toFixed(1)
        + ') rotate(' + (gamma / DEG).toFixed(1) + ')');
      attr(alphaArc, 'd', arcPath(cx, cy, rAlpha, Math.PI + gamma, Math.PI + theta));
      const arcColor = S.stalled ? DRAG : INK;
      attr(alphaArc, 'stroke', arcColor);
      attr(pitchArc, 'd', arcPath(cx, cy, rPitch, Math.PI, Math.PI + theta));
      const g = round1(gamma / DEG);
      const a = round1(S.alpha / DEG);
      const p = round1(g + a);
      setContent(gammaVal, signed1(g));
      setContent(alphaVal, signed1(a));
      setContent(pitchVal, signed1(p));
      attr(alphaName, 'fill', arcColor);
      attr(alphaVal, 'fill', arcColor);
    }

    return { resize, update };
  }

  function createTimeline(svg) {
    let w = 600, h = 170;
    let left = 8, right = 592, top = 6, cellH = 40;
    let profileTop = 68, bottom = 150, pw = 584, ph = 82;
    let staticG, dynG, playLine, flag, flagText, handle, youRing, youText;
    let cellRects = [], cellNums = [], cellNames = [];
    let cutXs = [];
    let plan = null, duration = DURATION, seenVersion = -1;
    let drag = null;

    svg.setAttribute('role', 'slider');
    svg.setAttribute('tabindex', '0');
    svg.setAttribute('aria-label', 'Flight plan timeline');
    svg.setAttribute('aria-valuemin', '0');
    svg.setAttribute('aria-valuemax', String(DURATION));
    svg.style.touchAction = 'pan-y';

    function xAt(t) {
      return left + clamp(t / duration, 0, 1) * pw;
    }

    function timeAtX(x) {
      return clamp((x - left) / Math.max(1, pw), 0, 1) * duration;
    }

    function altAt(t) {
      if (!plan || !plan.series || !plan.n) return 0;
      const series = plan.series;
      const n = plan.n;
      const f = clamp(t / plan.dt, 0, n - 1);
      const i = Math.floor(f);
      const j = Math.min(n - 1, i + 1);
      const u = f - i;
      return series.h[i] + (series.h[j] - series.h[i]) * u;
    }

    function altY(height) {
      return bottom - Math.sqrt(clamp(height, 0, 11500) / 11500) * ph;
    }

    function resize() {
      const m = measure(svg, 640, 170);
      w = m.w;
      h = m.h;
      left = 8;
      right = w - 8;
      top = 6;
      cellH = 40;
      profileTop = 68;
      bottom = h - 20;
      pw = Math.max(10, right - left);
      ph = Math.max(10, bottom - profileTop);
      rebuild();
      if (currentS) updateDynamic(currentS);
    }

    function rebuild() {
      plan = flight.plan || null;
      duration = plan && plan.duration ? plan.duration : DURATION;
      seenVersion = flight.planVersion;
      clear(svg);
      staticG = el('g', null, svg);
      dynG = el('g', null, svg);
      cellRects = [];
      cellNums = [];
      cellNames = [];
      cutXs = [];

      const stallX = xAt(PHASES[4].t0);
      const stallW = xAt(PHASES[4].t1) - stallX;
      el('rect', {
        x: stallX, y: top, width: stallW, height: bottom - top,
        fill: DRAG, 'fill-opacity': 0.06
      }, staticG);

      for (let i = 0; i < PHASES.length; i++) {
        const p = PHASES[i];
        const x0 = xAt(p.t0);
        const x1 = xAt(p.t1);
        const cw = Math.max(0, x1 - x0);
        const rect = el('rect', {
          x: x0, y: top, width: cw, height: cellH,
          fill: i === 4 ? DRAG : PAPER, 'fill-opacity': i === 4 ? 0.10 : 1,
          stroke: INK, 'stroke-width': 0.7
        }, staticG);
        const num = el('text', {
          x: x0 + 7, y: top + 16, fill: i === 4 ? INK : MUTED,
          'font-family': SANS, 'font-size': 12.5
        }, staticG);
        setContent(num, String(i + 1));
        const name = el('text', {
          x: (x0 + x1) * 0.5, y: top + 32, fill: INK,
          'font-family': SANS, 'font-size': 12.5, 'text-anchor': 'middle'
        }, staticG);
        setContent(name, p.name);
        const natural = p.name.length * 6.6;
        if (natural > cw - 6 && cw > 12) {
          attr(name, 'textLength', Math.max(10, cw - 6));
          attr(name, 'lengthAdjust', 'spacingAndGlyphs');
        }
        cellRects.push(rect);
        cellNums.push(num);
        cellNames.push(name);
      }

      el('line', {
        x1: left, y1: bottom, x2: right, y2: bottom,
        stroke: GRID, 'stroke-width': 0.8
      }, staticG);
      buildProfile();
      buildAltitudeLabels();
      buildBreaks();

      playLine = el('line', {
        y1: profileTop, y2: bottom, stroke: DRAG, 'stroke-width': 1.5
      }, dynG);
      flag = el('rect', {
        y: profileTop - 21, width: 42, height: 17, rx: 1,
        fill: DRAG, stroke: DRAG, 'stroke-width': 1
      }, dynG);
      flagText = el('text', {
        y: profileTop - 9, fill: PAPER, 'font-family': MONO, 'font-size': 11,
        'text-anchor': 'middle'
      }, dynG);
      handle = el('circle', {
        r: 3.5, fill: DRAG, stroke: DRAG, 'stroke-width': 1.2
      }, dynG);
      youRing = el('circle', {
        r: 5, fill: 'none', stroke: DRAG, 'stroke-width': 1.5, visibility: 'hidden'
      }, dynG);
      youText = el('text', {
        fill: DRAG, 'font-family': MONO, 'font-size': 11,
        'paint-order': 'stroke', stroke: PAPER, 'stroke-width': 3,
        visibility: 'hidden'
      }, dynG);
      setContent(youText, 'you are here');
    }

    function buildProfile() {
      for (let i = 1; i < PHASES.length; i++) {
        if (PHASES[i].cut) cutXs.push(PHASES[i].t0);
      }
      let t0 = 0, x0 = left;
      for (let i = 0; i < cutXs.length; i++) {
        const cut = cutXs[i];
        const cx = xAt(cut);
        addSegment(t0, cut, x0, cx - 4);
        t0 = cut;
        x0 = cx + 4;
      }
      addSegment(t0, duration, x0, right);
    }

    function addSegment(t0, t1, x0, x1) {
      if (x1 - x0 < 1 || t1 <= t0) return;
      const steps = Math.max(2, Math.ceil((x1 - x0) / 2));
      let line = '';
      for (let j = 0; j <= steps; j++) {
        const f = j / steps;
        const t = t0 + (t1 - t0) * f;
        const x = x0 + (x1 - x0) * f;
        const y = altY(altAt(t));
        line += (j === 0 ? 'M' : 'L') + x.toFixed(1) + ' ' + y.toFixed(1);
      }
      const fill = line + 'L' + x1.toFixed(1) + ' ' + bottom.toFixed(1)
        + 'L' + x0.toFixed(1) + ' ' + bottom.toFixed(1) + 'Z';
      el('path', { d: fill, fill: INK, 'fill-opacity': 0.055, stroke: 'none' }, staticG);
      el('path', { d: line, fill: 'none', stroke: INK, 'stroke-width': 1.6 }, staticG);
    }

    function zigzag(x, dir) {
      const n = 12;
      let d = '';
      for (let i = 0; i <= n; i++) {
        const y = profileTop + ph * i / n;
        const xx = x + (i % 2 ? dir * 2.2 : -dir * 2.2);
        d += (i === 0 ? 'M' : 'L') + xx.toFixed(1) + ' ' + y.toFixed(1);
      }
      return d;
    }

    function buildBreaks() {
      for (let i = 0; i < cutXs.length; i++) {
        const cx = xAt(cutXs[i]);
        el('rect', {
          x: cx - 3.5, y: profileTop, width: 7, height: ph, fill: PAPER
        }, staticG);
        el('path', {
          d: zigzag(cx - 3.5, -1), fill: 'none', stroke: INK,
          'stroke-opacity': 0.7, 'stroke-width': 0.8
        }, staticG);
        el('path', {
          d: zigzag(cx + 3.5, 1), fill: 'none', stroke: INK,
          'stroke-opacity': 0.7, 'stroke-width': 0.8
        }, staticG);
      }
    }

    function buildAltitudeLabels() {
      const placed = [];
      for (let i = 0; i < PHASES.length; i++) {
        const p = PHASES[i];
        const x0 = xAt(p.t0) + (i > 0 && p.cut ? 4 : 0);
        const x1 = xAt(p.t1) - (i < PHASES.length - 1 && PHASES[i + 1].cut ? 4 : 0);
        const segW = x1 - x0;
        if (segW < 10) continue;
        const spanT = p.t1 - p.t0;
        const startT = p.t0 + Math.min(0.8, spanT * 0.04);
        const value = altAt(startT);
        const str = formatAlt(value);
        const tw = str.length * 6.4;
        if (segW < tw + 12) continue;
        const x = (x0 + x1) * 0.5;
        const lineY = altY(value);
        const below = bottom - lineY >= 20;
        const y = clamp(below ? lineY + 15 : lineY - 7, profileTop + 10, bottom - 2);
        const node = el('text', {
          x, y, fill: MUTED, 'font-family': MONO, 'font-size': 11,
          'text-anchor': 'middle', 'paint-order': 'stroke', stroke: PAPER,
          'stroke-width': 4, 'stroke-linejoin': 'round'
        }, staticG);
        setContent(node, str);
        placed.push({ x: x - tw * 0.5 - 2, y: y - 10, w: tw + 4, h: 14 });
      }
    }

    function updateDynamic(S) {
      if (!playLine) return;
      const t = clamp(S.t, 0, duration);
      const px = xAt(t);
      const manual = !!(S.manual && S.manual.any);
      attr(playLine, 'x1', px);
      attr(playLine, 'x2', px);
      attr(playLine, 'stroke-opacity', manual ? 0.38 : 1);
      attr(playLine, 'stroke-dasharray', manual ? '3 3' : 'none');
      const fx = clamp(px - 21, left, right - 42);
      attr(flag, 'x', fx);
      attr(flag, 'fill', manual ? PAPER : DRAG);
      setContent(flagText, formatTime(t));
      attr(flagText, 'x', fx + 21);
      attr(flagText, 'fill', manual ? DRAG : PAPER);
      const hy = altY(altAt(t));
      attr(handle, 'cx', px);
      attr(handle, 'cy', hy);
      attr(handle, 'fill', manual ? PAPER : DRAG);

      if (manual) {
        const ry = altY(S.h);
        attr(youRing, 'cx', px);
        attr(youRing, 'cy', ry);
        attr(youRing, 'visibility', 'visible');
        const onRight = px < w - 100;
        attr(youText, 'x', onRight ? px + 8 : px - 8);
        attr(youText, 'text-anchor', onRight ? 'start' : 'end');
        attr(youText, 'y', clamp(ry < profileTop + 24 ? ry + 16 : ry - 8, 12, h - 4));
        attr(youText, 'visibility', 'visible');
      } else {
        attr(youRing, 'visibility', 'hidden');
        attr(youText, 'visibility', 'hidden');
      }

      const ph = S.phase >= 0 && S.phase <= 5 ? Math.round(S.phase) : phaseIndexAt(t);
      for (let i = 0; i < cellRects.length; i++) {
        const present = i === ph;
        attr(cellRects[i], 'fill', present ? INK : (i === 4 ? DRAG : PAPER));
        attr(cellRects[i], 'fill-opacity', present ? 1 : (i === 4 ? 0.10 : 1));
        attr(cellNums[i], 'fill', present ? PAPER : MUTED);
        attr(cellNames[i], 'fill', present ? PAPER : INK);
      }
      const ap = phaseIndexAt(t);
      const seconds = Math.round(t);
      attr(svg, 'aria-valuenow', String(seconds));
      attr(svg, 'aria-valuetext', PHASES[ap].name + ', ' + seconds + ' seconds');
    }

    function update(S) {
      if (seenVersion !== flight.planVersion) rebuild();
      updateDynamic(S);
    }

    function localPoint(e) {
      const r = svg.getBoundingClientRect();
      return {
        x: (e.clientX - r.left) * w / Math.max(1, r.width),
        y: (e.clientY - r.top) * h / Math.max(1, r.height)
      };
    }

    function cellAt(x, y) {
      if (y < top || y > top + cellH) return -1;
      for (let i = 0; i < PHASES.length; i++) {
        if (x >= xAt(PHASES[i].t0) && x <= xAt(PHASES[i].t1)) return i;
      }
      return -1;
    }

    function seekEvent(e, d) {
      const p = localPoint(e);
      const t = clamp((p.x - left) / Math.max(1, pw) * duration, 0, duration);
      if (!d || !(Math.abs(t - d.lastT) < 0.0005)) {
        flight.seek(t);
        if (d) d.lastT = t;
      }
    }

    function capture(e) {
      if (svg.setPointerCapture) {
        try { svg.setPointerCapture(e.pointerId); } catch (err) { /* pointer already ended */ }
      }
    }

    function release(e) {
      if (svg.hasPointerCapture && svg.hasPointerCapture(e.pointerId)) {
        try { svg.releasePointerCapture(e.pointerId); } catch (err) { /* already released */ }
      }
    }

    function onDown(e) {
      if (e.button !== 0 || drag) return;
      if (svg.focus) svg.focus({ preventScroll: true });
      const p = localPoint(e);
      drag = {
        id: e.pointerId, type: e.pointerType, startX: p.x, startY: p.y,
        wasPlaying: currentS ? !currentS.paused : true,
        active: false, cancelled: false, moved: false,
        cell: cellAt(p.x, p.y), lastT: -1
      };
      if (e.pointerType !== 'touch') {
        drag.active = true;
        flight.pause();
        capture(e);
        seekEvent(e, drag);
        e.preventDefault();
      }
    }

    function onMove(e) {
      if (!drag || e.pointerId !== drag.id) return;
      const p = localPoint(e);
      const dx = p.x - drag.startX;
      const dy = p.y - drag.startY;
      if (Math.sqrt(dx * dx + dy * dy) > 4) drag.moved = true;
      if (drag.type === 'touch' && !drag.active) {
        if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy)) {
          drag.active = true;
          flight.pause();
          capture(e);
          seekEvent(e, drag);
          e.preventDefault();
        } else if (Math.abs(dy) > 6 && Math.abs(dy) > Math.abs(dx)) {
          drag = null;
          return;
        } else {
          return;
        }
      }
      if (drag.active) {
        seekEvent(e, drag);
        e.preventDefault();
      }
    }

    function onUp(e) {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag;
      const p = localPoint(e);
      const dist = Math.sqrt((p.x - d.startX) * (p.x - d.startX) + (p.y - d.startY) * (p.y - d.startY));
      if (!d.cancelled) {
        if (dist < 4 && d.cell >= 0) {
          flight.goPhase(d.cell);
        } else {
          if (!d.active && dist < 4) seekEvent(e, d);
          if (d.wasPlaying) flight.play();
        }
      }
      release(e);
      drag = null;
    }

    function onCancel(e) {
      if (!drag || e.pointerId !== drag.id) return;
      if (drag.active && drag.wasPlaying) flight.play();
      release(e);
      drag = null;
    }

    function onKey(e) {
      if (!currentS) return;
      const t = currentS.t;
      let target = null;
      if (e.key === 'ArrowLeft') target = t - (e.shiftKey ? 5 : 1);
      else if (e.key === 'ArrowRight') target = t + (e.shiftKey ? 5 : 1);
      else if (e.key === 'Home') target = 0;
      else if (e.key === 'End') target = duration;
      else if (e.key === 'PageUp') {
        const i = phaseIndexAt(t);
        const p = t <= PHASES[i].t0 + 0.01 ? Math.max(0, i - 1) : i;
        target = PHASES[p].t0;
      } else if (e.key === 'PageDown') {
        const i = phaseIndexAt(t);
        target = i < PHASES.length - 1 ? PHASES[i + 1].t0 : duration;
      }
      if (target !== null) {
        e.preventDefault();
        flight.seek(clamp(target, 0, duration));
      }
    }

    svg.addEventListener('pointerdown', onDown, { passive: false });
    svg.addEventListener('pointermove', onMove, { passive: false });
    svg.addEventListener('pointerup', onUp);
    svg.addEventListener('pointercancel', onCancel);
    svg.addEventListener('keydown', onKey);

    return { resize, update };
  }

  function createStrip(svg, isLW) {
    let w = 320, h = 120;
    let left = 44, right = 275, top = 18, bottom = 100;
    let areaPath, gapPath, pathA, pathB, valA, valB, topLabel, winLabel;
    let scale = isLW ? 1000 : 250;
    let acc = 1;
    let span = 20;
    let lastS = null;
    const times = new Float32Array(STRIP_CAP);
    const av = new Float32Array(STRIP_CAP);
    const bv = new Float32Array(STRIP_CAP);
    const xs = new Float32Array(STRIP_CAP);
    const ya = new Float32Array(STRIP_CAP);
    const yb = new Float32Array(STRIP_CAP);
    const tmp = { t: 0, L: 0, W: 0, T: 0, D: 0, gap: 0 };
    const labelYs = new Float32Array(2);
    const colorA = isLW ? LIFT : THRUST;
    const colorB = isLW ? WEIGHT : DRAG;

    function resize() {
      const m = measure(svg, 340, 120);
      w = m.w;
      h = m.h;
      left = 44;
      right = Math.max(left + 30, w - 38);
      top = 18;
      bottom = h - 20;
      build();
      if (lastS) draw(lastS, 1 / 30);
    }

    function build() {
      clear(svg);
      areaPath = el('path', { fill: colorA, 'fill-opacity': 0.10, stroke: 'none', visibility: 'hidden' }, svg);
      el('line', { x1: left, y1: top, x2: right, y2: top, stroke: GRID, 'stroke-width': 0.7 }, svg);
      el('line', { x1: left, y1: bottom, x2: right, y2: bottom, stroke: GRID, 'stroke-width': 0.7 }, svg);
      topLabel = el('text', {
        x: 4, y: top - 5, fill: MUTED, 'font-family': MONO, 'font-size': 11
      }, svg);
      const zero = el('text', {
        x: 4, y: bottom + 13, fill: MUTED, 'font-family': MONO, 'font-size': 11
      }, svg);
      setContent(zero, '0');
      winLabel = el('text', {
        x: right, y: bottom + 13, fill: MUTED, 'font-family': MONO,
        'font-size': 10, 'text-anchor': 'end'
      }, svg);
      gapPath = el('path', {
        fill: 'none', stroke: GRID, 'stroke-width': 1, 'stroke-dasharray': '2 3',
        opacity: 0.75, visibility: 'hidden'
      }, svg);
      pathA = el('path', { fill: 'none', stroke: colorA, 'stroke-width': 1.6 }, svg);
      pathB = el('path', { fill: 'none', stroke: colorB, 'stroke-width': 1.6 }, svg);
      valA = el('text', {
        x: right + 7, fill: colorA, 'font-family': MONO, 'font-size': 11, 'font-weight': 600
      }, svg);
      valB = el('text', {
        x: right + 7, fill: colorB, 'font-family': MONO, 'font-size': 11, 'font-weight': 600
      }, svg);
    }

    function update(S) {
      lastS = S;
      acc += S.rdt;
      if (acc < 1 / 30) return;
      const used = acc;
      acc = 0;
      draw(S, used);
    }

    function draw(S, rdt) {
      const hist = flight.history;
      const pa = (isLW ? S.L : S.T) / 1000;
      const pb = (isLW ? S.W : S.D) / 1000;
      let n = 0;
      let newest = 0;
      let maxKn = Math.max(0, pa, pb);

      if (hist && hist.count > 0 && hist.at(0, tmp)) {
        newest = tmp.t;
        const cutoff = newest - 30;
        for (let k = 0; k < hist.count; k++) {
          if (!hist.at(k, tmp)) break;
          if (tmp.t < cutoff - 1e-6) break;
          n++;
        }
        for (let j = 0; j < n; j++) {
          hist.at(n - 1 - j, tmp);
          times[j] = tmp.t;
          av[j] = (isLW ? tmp.L : tmp.T) / 1000;
          bv[j] = (isLW ? tmp.W : tmp.D) / 1000;
          if (av[j] > maxKn) maxKn = av[j];
          if (bv[j] > maxKn) maxKn = bv[j];
        }
      }

      let target;
      if (isLW) {
        target = Math.max(1000, niceCeil(maxKn * 1.06));
      } else {
        if (maxKn < 80) target = 100;
        else if (maxKn <= 250) target = 250;
        else target = niceCeil(maxKn * 1.06);
      }
      const ease = 1 - Math.exp(-Math.max(0, rdt) * 5);
      scale += (target - scale) * ease;
      if (Math.abs(target - scale) < 0.05) scale = target;
      setContent(topLabel, comma(scale) + ' kN');

      let winTarget = 20;
      if (n > 0) {
        let start = 0;
        for (let j = 1; j < n; j++) {
          if (times[j] - times[j - 1] > 0.35 || times[j] <= times[j - 1]) start = j;
        }
        winTarget = Math.max(4, Math.min(20, newest - times[start]));
      }
      span += (winTarget - span) * ease;
      if (Math.abs(winTarget - span) < 0.05) span = winTarget;
      setContent(winLabel, 'last ' + Math.round(span) + ' s');

      let dA = '', dB = '', areaD = '', gapD = '';
      const plotW = Math.max(1, right - left);
      const plotH = Math.max(1, bottom - top);
      if (n > 0) {
        for (let j = 0; j < n; j++) {
          const x = clamp(right - (newest - times[j]) / span * plotW, left, right);
          xs[j] = x;
          ya[j] = bottom - clamp(av[j] / scale, 0, 1) * plotH;
          yb[j] = bottom - clamp(bv[j] / scale, 0, 1) * plotH;
        }
        let segStart = 0;
        for (let j = 0; j <= n; j++) {
          const isEnd = j === n;
          const isGap = !isEnd && j > 0 && (times[j] - times[j - 1] > 0.35 || times[j] <= times[j - 1]);
          if (!isEnd && !isGap) continue;
          for (let k = segStart; k < j; k++) {
            const cmd = k === segStart ? 'M' : 'L';
            dA += cmd + xs[k].toFixed(1) + ' ' + ya[k].toFixed(1);
            dB += cmd + xs[k].toFixed(1) + ' ' + yb[k].toFixed(1);
          }
          if (j - 1 > segStart) {
            areaD += 'M' + xs[segStart].toFixed(1) + ' ' + ya[segStart].toFixed(1);
            for (let k = segStart + 1; k < j; k++) {
              areaD += 'L' + xs[k].toFixed(1) + ' ' + ya[k].toFixed(1);
            }
            for (let k = j - 1; k >= segStart; k--) {
              areaD += 'L' + xs[k].toFixed(1) + ' ' + yb[k].toFixed(1);
            }
            areaD += 'Z';
          }
          if (isGap) {
            const gx = (xs[j] + xs[j - 1]) * 0.5;
            gapD += 'M' + gx.toFixed(1) + ' ' + top.toFixed(1)
              + 'L' + gx.toFixed(1) + ' ' + bottom.toFixed(1);
          }
          segStart = j;
        }
      }

      attr(areaPath, 'd', areaD);
      attr(areaPath, 'visibility', areaD ? 'visible' : 'hidden');
      attr(areaPath, 'fill', isLW ? (pa >= pb ? LIFT : WEIGHT) : (pa >= pb ? THRUST : DRAG));
      attr(gapPath, 'd', gapD);
      attr(gapPath, 'visibility', gapD ? 'visible' : 'hidden');
      attr(pathA, 'd', dA);
      attr(pathB, 'd', dB);

      const minY = top + 7;
      const maxY = bottom - 2;
      separateLabels(bottom - clamp(pa / scale, 0, 1) * plotH,
        bottom - clamp(pb / scale, 0, 1) * plotH, minY, maxY, labelYs);
      attr(valA, 'y', labelYs[0] + 4);
      attr(valB, 'y', labelYs[1] + 4);
      setContent(valA, comma(pa));
      setContent(valB, comma(pb));
    }

    return { resize, update };
  }
}
