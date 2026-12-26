import { STROKES, strokeOf, theta } from './cycle.js';

const NS = 'http://www.w3.org/2000/svg';
const INK = '#16181c';
const RED = '#c8321f';
const MONO = "'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace";
const P_MAX = 72;

function el(name, attrs) {
  const n = document.createElementNS(NS, name);
  if (attrs) for (const k in attrs) n.setAttribute(k, attrs[k]);
  return n;
}

export function createLoop(svg) {
  let W = 320, H = 240;
  let plot = { x0: 38, y0: 30, x1: 302, y1: 210 };
  let vMin = 55, vMax = 555;
  let built = false;
  let lastCycle = null;
  let lastBuildTime = -1e9;
  let dot, dropX, dropY, fillPath;
  let strokes = [];

  function layout() {
    W = Math.max(180, svg.clientWidth || 320);
    H = Math.max(140, svg.clientHeight || 240);
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    const m = { l: 34, r: 14, t: 30, b: 30 };
    plot = { x0: m.l, y0: m.t, x1: W - m.r, y1: H - m.b };

    const staticG = el('g', { class: 'pv-static' });
    svg.appendChild(staticG);

    const ax = el('g', { stroke: INK, 'stroke-width': 1, fill: 'none' });
    ax.appendChild(el('line', { x1: plot.x0, y1: plot.y1, x2: plot.x1 + 8, y2: plot.y1 }));
    ax.appendChild(el('line', { x1: plot.x0, y1: plot.y1, x2: plot.x0, y2: plot.y0 - 8 }));
    ax.appendChild(el('path', { d: `M ${plot.x1 + 2} ${plot.y1 - 3} L ${plot.x1 + 8} ${plot.y1} L ${plot.x1 + 2} ${plot.y1 + 3}`, fill: INK, stroke: 'none' }));
    ax.appendChild(el('path', { d: `M ${plot.x0 - 3} ${plot.y0 - 2} L ${plot.x0} ${plot.y0 - 8} L ${plot.x0 + 3} ${plot.y0 - 2}`, fill: INK, stroke: 'none' }));
    staticG.appendChild(ax);

    const txt = el('g', { fill: INK, 'font-family': MONO, 'font-size': 10 });
    const vol = el('text', { x: (plot.x0 + plot.x1) / 2, y: plot.y1 + 16, 'text-anchor': 'middle' });
    vol.textContent = 'volume';
    txt.appendChild(vol);
    const pres = el('text', { x: plot.x0 - 6, y: plot.y0 - 12, 'text-anchor': 'start' });
    pres.textContent = 'pressure, bar';
    txt.appendChild(pres);
    staticG.appendChild(txt);

    [0, 20, 40, 60].forEach(p => {
      const q = Math.sqrt(p / P_MAX);
      const y = plot.y1 - q * (plot.y1 - plot.y0);
      staticG.appendChild(el('line', { x1: plot.x0 - 3, y1: y, x2: plot.x0, y2: y, stroke: INK, 'stroke-width': 1, opacity: 0.45 }));
      const t = el('text', { x: plot.x0 - 6, y: y + 3.5, 'text-anchor': 'end', 'font-family': MONO, 'font-size': 10, fill: INK, opacity: 0.65 });
      t.textContent = String(p);
      staticG.appendChild(t);
    });

    staticG.appendChild(el('line', { x1: plot.x0, y1: plot.y1, x2: plot.x0, y2: plot.y1 + 3, stroke: INK, 'stroke-width': 1, opacity: 0.45 }));
    staticG.appendChild(el('line', { x1: plot.x1, y1: plot.y1, x2: plot.x1, y2: plot.y1 + 3, stroke: INK, 'stroke-width': 1, opacity: 0.45 }));
    const tdcT = el('text', { x: plot.x0, y: plot.y1 + 16, 'text-anchor': 'middle', 'font-family': MONO, 'font-size': 10, fill: INK, opacity: 0.65 });
    tdcT.textContent = 'TDC';
    staticG.appendChild(tdcT);
    const bdcT = el('text', { x: plot.x1, y: plot.y1 + 16, 'text-anchor': 'middle', 'font-family': MONO, 'font-size': 10, fill: INK, opacity: 0.65 });
    bdcT.textContent = 'BDC';
    staticG.appendChild(bdcT);

    const curveG = el('g', { fill: 'none', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
    svg.appendChild(curveG);

    fillPath = el('path', { fill: RED, 'fill-opacity': 0.12, stroke: 'none' });
    curveG.appendChild(fillPath);

    strokes = STROKES.map(st => {
      const p = el('polyline', { fill: 'none', stroke: st.color, 'stroke-width': 2 });
      curveG.appendChild(p);
      return p;
    });

    const dotG = el('g', {});
    svg.appendChild(dotG);
    dropX = el('line', { stroke: INK, 'stroke-width': 1, 'stroke-dasharray': '3 3', opacity: 0.55 });
    dropY = el('line', { stroke: INK, 'stroke-width': 1, 'stroke-dasharray': '3 3', opacity: 0.55 });
    dotG.appendChild(dropX);
    dotG.appendChild(dropY);
    dot = el('circle', { r: 5, fill: STROKES[0].color, stroke: INK, 'stroke-width': 1.5 });
    dotG.appendChild(dot);

    built = true;
    lastCycle = null;
    lastBuildTime = -1e9;
  }

  function rebuild(cycle) {
    let vmin = Infinity, vmax = -Infinity;
    for (let i = 0; i <= 720; i++) {
      const v = cycle.v[i];
      if (v < vmin) vmin = v;
      if (v > vmax) vmax = v;
    }
    vMin = vmin;
    vMax = vmax;
    const dv = Math.max(1e-6, vMax - vMin);
    const px = plot.x1 - plot.x0;
    const py = plot.y1 - plot.y0;
    const pts = [];

    for (let s = 0; s < 4; s++) {
      const st = STROKES[s];
      const arr = [];
      for (let a = st.from; a <= st.to; a++) {
        const i = a % 721;
        const v = cycle.v[i];
        const p = cycle.p[i];
        const x = plot.x0 + ((v - vMin) / dv) * px;
        const q = Math.sqrt(Math.max(0, p) / P_MAX);
        const y = plot.y1 - q * py;
        arr.push(x.toFixed(2) + ',' + y.toFixed(2));
      }
      pts.push(arr);
      strokes[s].setAttribute('points', arr.join(' '));
    }

    const comp = pts[1];
    const exp = pts[2];
    const d = 'M ' + comp.join(' L ') + ' L ' + exp.slice(1).join(' L ') + ' Z';
    fillPath.setAttribute('d', d);
  }

  function update(s) {
    if (!built) layout();
    if (!s.cycle) return;

    const now = s.time || 0;
    if (s.cycle !== lastCycle && now - lastBuildTime >= 0.08) {
      rebuild(s.cycle);
      lastCycle = s.cycle;
      lastBuildTime = now;
    }

    const th = theta(s.A, s.follow);
    const idx = Math.round(th) % 721;
    const cyc = s.cycle;
    const v = cyc.v[idx];
    const p = cyc.p[idx];
    const dv = Math.max(1e-6, vMax - vMin);
    const x = plot.x0 + ((v - vMin) / dv) * (plot.x1 - plot.x0);
    const q = Math.sqrt(Math.max(0, p) / P_MAX);
    const y = plot.y1 - q * (plot.y1 - plot.y0);

    dot.setAttribute('cx', x.toFixed(2));
    dot.setAttribute('cy', y.toFixed(2));
    const st = strokeOf(th);
    dot.setAttribute('fill', STROKES[st].color);

    dropX.setAttribute('x1', x.toFixed(2));
    dropX.setAttribute('y1', y.toFixed(2));
    dropX.setAttribute('x2', x.toFixed(2));
    dropX.setAttribute('y2', plot.y1);
    dropY.setAttribute('x1', x.toFixed(2));
    dropY.setAttribute('y1', y.toFixed(2));
    dropY.setAttribute('x2', plot.x0);
    dropY.setAttribute('y2', y.toFixed(2));
  }

  return { layout, update };
}
