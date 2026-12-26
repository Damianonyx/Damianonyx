import { Vector3 } from 'three';

/* ================================================================== *
 *  labels.js — numbered drafting balloons, leader lines, dimension
 *  lines and value tags, drawn as an SVG/HTML overlay above the canvas.
 *
 *  createLabels({ host, svg, box, stage, assembly, onPick, onHover })
 *    -> { update(dt, view), layout(insets) }
 *
 *  host  : #stage element (overlay coordinates are host CSS px)
 *  svg   : #leaders, covers the host
 *  box   : #balloons, absolute overlay (pointer-events none)
 *  stage : { project(v, out) -> out.x, out.y, out.behind }
 *  assembly : { list, anchorWorld(id, target) }
 * ================================================================== */

const SVGNS = 'http://www.w3.org/2000/svg';

const CIRCLE = 24;      // balloon diameter (px)
const HALF = CIRCLE / 2;
const GAP = 27;         // minimum vertical balloon spacing (px)
const EASE = 0.16;      // position easing time constant (s)
const FADE = 0.2;       // opacity ramp duration (s)
const STUB = 14;        // leader stub, numbers mode (px)
const NAME_GAP = 6;     // gap between circle and name (px)
const SIDE_BAND = 40;   // side hysteresis (px)
const ORDER_BAND = 8;   // ordering hysteresis (px)
const NAME_FONT = '11.5px "Geist", system-ui, sans-serif';
const MONO = '"Geist Mono", ui-monospace, monospace';

const CSS = `
#balloons .balloon{position:absolute;left:0;top:0;width:24px;height:24px;margin:0;padding:0;border:0;background:none;overflow:visible;pointer-events:auto;cursor:pointer;opacity:0;display:none;appearance:none;-webkit-appearance:none;-webkit-tap-highlight-color:transparent;touch-action:manipulation;user-select:none;-webkit-user-select:none;will-change:transform,opacity}
#balloons .balloon .bnum{position:absolute;inset:0;box-sizing:border-box;display:flex;align-items:center;justify-content:center;border-radius:50%;font:11px/1 var(--label-mono,"Geist Mono",ui-monospace,monospace);color:var(--label-ink,#26282c);background:var(--label-paper,#f6f3ec);border:1px solid var(--label-ink,#26282c)}
#balloons .balloon .bname{position:absolute;bottom:calc(50% + 4px);font:11.5px/1.2 var(--label-sans,"Geist",system-ui,sans-serif);color:var(--label-ink,#26282c);white-space:nowrap;display:none}
#balloons.mode-names .balloon .bname{display:block}
#balloons .balloon.at-left .bname{left:30px}
#balloons .balloon.at-right .bname{right:30px;text-align:right}
#balloons .balloon.is-active{z-index:2}
#balloons .balloon.is-active .bnum{border-color:var(--label-red,#c8321f);color:var(--label-red,#c8321f)}
`;

// Dimension lines: a/b are the line ends, fa/fb the car features the
// extension lines start from. Extension ends sit 0.06 m beyond the line.
const DIMS = [
  { text: '2,857', small: true, a: [1.4285, 0, 1.30], b: [-1.4285, 0, 1.30], fa: [1.4285, 0, 0.8085], fb: [-1.4285, 0, 0.8085] },
  { text: '4,794', a: [2.294, 0, 1.62], b: [-2.500, 0, 1.62], fa: [2.294, 0, 0], fb: [-2.500, 0, 0] },
  { text: '1,887', a: [2.75, 0, -0.9435], b: [2.75, 0, 0.9435], fa: [1.4285, 0, -0.9435], fb: [1.4285, 0, 0.9435] },
  { text: '1,393', small: true, a: [-2.95, 0, 0.94], b: [-2.95, 1.393, 0.94], fa: [-2.500, 0, 0.94], fb: [-0.10, 1.393, 0.94] },
].map(d => {
  const a = new Vector3(d.a[0], d.a[1], d.a[2]);
  const b = new Vector3(d.b[0], d.b[1], d.b[2]);
  const fa = new Vector3(d.fa[0], d.fa[1], d.fa[2]);
  const fb = new Vector3(d.fb[0], d.fb[1], d.fb[2]);
  const ea = a.clone().addScaledVector(a.clone().sub(fa).normalize(), 0.06);
  const eb = b.clone().addScaledVector(b.clone().sub(fb).normalize(), 0.06);
  return { text: d.text, small: !!d.small, a, b, fa, fb, ea, eb, drawn: false, tr: '' };
});

const SMALL_WIDTH = 620; // below this stage width, the wheelbase/height dims are dropped

function noop() {}

export function createLabels({ host, svg, box, stage, assembly, onPick, onHover }) {
  onPick = onPick || noop;
  onHover = onHover || noop;

  // ---- themeable palette (CSS custom properties with drafting fallbacks) ----
  const rootStyle = getComputedStyle(document.documentElement);
  const cv = (name, fb) => (rootStyle.getPropertyValue(name) || '').trim() || fb;
  const INK = cv('--label-ink', '#26282c');
  const RED = cv('--label-red', '#c8321f');
  const BLUE = cv('--label-blue', '#2b5fa3');
  const PAPER = cv('--label-paper', '#f6f3ec');
  const TONES = { ink: INK, red: RED, blue: BLUE };

  // ---- stylesheet (injected once) ----
  if (!document.getElementById('labels-module-styles')) {
    const styleEl = document.createElement('style');
    styleEl.id = 'labels-module-styles';
    styleEl.textContent = CSS;
    document.head.appendChild(styleEl);
  }

  // ---- overlay plumbing ----
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');
  svg.style.pointerEvents = 'none';
  box.style.pointerEvents = 'none';

  const svgEl = (tag, attrs) => {
    const el = document.createElementNS(SVGNS, tag);
    if (attrs) for (const k in attrs) el.setAttribute(k, attrs[k]);
    return el;
  };
  const labelStyle = (el, size) => {
    el.style.font = size + 'px ' + MONO;
    el.style.paintOrder = 'stroke';
    el.style.stroke = PAPER;
    el.style.strokeWidth = (size > 10 ? 3.5 : 3) + 'px';
    el.style.strokeLinejoin = 'round';
  };

  // dimension lines: one path for extension lines, one for the lines and
  // arrowheads, plus a pooled mono label per dimension.
  const gDims = svgEl('g', { opacity: '0' });
  gDims.style.display = 'none';
  const extPath = svgEl('path', { fill: 'none', stroke: INK, 'stroke-width': '0.7', opacity: '0.55', 'stroke-linecap': 'round' });
  const dimPath = svgEl('path', { fill: 'none', stroke: INK, 'stroke-width': '0.8', opacity: '0.9', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  gDims.appendChild(extPath);
  gDims.appendChild(dimPath);
  const dimTexts = DIMS.map(d => {
    const t = svgEl('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: INK });
    labelStyle(t, 10.5);
    t.textContent = d.text;
    gDims.appendChild(t);
    return t;
  });
  svg.appendChild(gDims);

  // leaders: one path for normal, one for highlighted, one for the dots.
  const normalPath = svgEl('path', { fill: 'none', stroke: INK, 'stroke-width': '0.7', opacity: '0.36', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  const hiPath = svgEl('path', { fill: 'none', stroke: RED, 'stroke-width': '1.4', opacity: '0.95', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  const dotsPath = svgEl('path', { fill: INK, stroke: 'none', opacity: '0.6' });
  svg.appendChild(normalPath);
  svg.appendChild(hiPath);
  svg.appendChild(dotsPath);

  // value tags
  const gTags = svgEl('g', {});
  gTags.style.display = 'none';
  svg.appendChild(gTags);
  const tagPool = [];

  // ---- state ----
  const state = {
    w: 1, h: 1,
    insets: { left: 0, right: 0, top: 0, bottom: 0 },
    mode: 'numbers',
    hovered: null,
    lastCounts: { L: 0, R: 0 },
    colOrder: { L: [], R: [] },
    sideOf: new Map(),
    dimsOn: false, dimsOp: '',
    dNormal: '', dHi: '', dDots: '', dExt: '', dDim: '',
    opN: '', opH: '', opD: '',
  };
  const pool = [];
  const live = new Map();

  // reusable temporaries (no per-frame allocation of arrays/maps)
  const elig = [];
  const xs = [];
  const byId = new Map();
  const placed = new Set();
  const seen = new Set();
  const tmpArr = [];
  const colBuild = { L: [], R: [] };
  const tmpV = new Vector3();
  const out = { x: 0, y: 0, behind: false };
  const measureCtx = document.createElement('canvas').getContext('2d');
  const widthCache = new Map();


  // re-measure names once webfonts arrive
  const clearWidths = () => { widthCache.clear(); };
  if (document.fonts) {
    if (document.fonts.ready) document.fonts.ready.then(clearWidths);
    if (document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', clearWidths);
  }

  function nameWidth(id, name) {
    let w = widthCache.get(id);
    if (w === undefined) {
      if (measureCtx) {
        measureCtx.font = NAME_FONT;
        w = measureCtx.measureText(name).width;
      } else {
        w = name.length * 6.2;
      }
      widthCache.set(id, w);
    }
    return w;
  }

  function setHover(id) {
    if (state.hovered === id) return;
    state.hovered = id;
    onHover(id);
  }

  function dotPath(x, y, r) {
    return 'M' + (x - r).toFixed(1) + ' ' + y.toFixed(1) +
      'a' + r + ' ' + r + ' 0 1 0 ' + (2 * r) + ' 0' +
      'a' + r + ' ' + r + ' 0 1 0 ' + (-2 * r) + ' 0';
  }

  function setD(el, d, key) {
    if (d !== state[key]) {
      el.setAttribute('d', d);
      state[key] = d;
    }
  }

  // ---- balloon DOM pool ----
  function acquire(e) {
    let r = pool.pop();
    if (r === undefined) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'balloon';
      const num = document.createElement('span');
      num.className = 'bnum';
      const name = document.createElement('span');
      name.className = 'bname';
      btn.appendChild(num);
      btn.appendChild(name);
      btn.addEventListener('click', () => { if (r.id) onPick(r.id); });
      btn.addEventListener('pointerenter', () => setHover(r.id));
      btn.addEventListener('pointerleave', () => { if (state.hovered === r.id) setHover(null); });
      btn.addEventListener('focus', () => setHover(r.id));
      btn.addEventListener('blur', () => { if (state.hovered === r.id) setHover(null); });
      box.appendChild(btn);
      r = {
        btn, num, name, id: null, part: null, side: 'L',
        cx: 0, cy: 0, tx: 0, ty: 0, ax: 0, ay: 0,
        op: 0, opTarget: 1,
        lastX: -1e9, lastY: -1e9, lastOp: -1, lastSide: '', lastActive: null, lastNo: '', lastName: '',
      };
    }
    r.id = e.id;
    r.part = e.part;
    r.side = e.side;
    r.lastX = -1e9; r.lastY = -1e9; r.lastOp = -1;
    r.lastSide = ''; r.lastActive = null; r.lastNo = ''; r.lastName = '';
    r.btn.style.display = 'block';
    r.btn.style.pointerEvents = '';
    return r;
  }

  function release(r) {
    if (state.hovered === r.id) setHover(null);
    r.btn.style.display = 'none';
    r.btn.style.pointerEvents = '';
    r.id = null;
    r.part = null;
    pool.push(r);
  }

  function writeRecord(r, view) {
    const btn = r.btn;
    const x = r.cx - HALF, y = r.cy - HALF;
    if (Math.abs(x - r.lastX) >= 0.1 || Math.abs(y - r.lastY) >= 0.1) {
      btn.style.transform = 'translate3d(' + x.toFixed(2) + 'px,' + y.toFixed(2) + 'px,0)';
      r.lastX = x; r.lastY = y;
    }
    if (Math.abs(r.op - r.lastOp) >= 0.004) {
      btn.style.opacity = r.op.toFixed(3);
      r.lastOp = r.op;
    }
    if (r.side !== r.lastSide) {
      btn.classList.toggle('at-left', r.side === 'L');
      btn.classList.toggle('at-right', r.side === 'R');
      r.lastSide = r.side;
    }
    const active = view.selected === r.id || state.hovered === r.id;
    if (active !== r.lastActive) {
      btn.classList.toggle('is-active', active);
      r.lastActive = active;
    }
    const no = String(r.part.cat.no);
    const nm = r.part.cat.name;
    if (no !== r.lastNo || nm !== r.lastName) {
      r.num.textContent = no;
      r.name.textContent = nm;
      btn.setAttribute('aria-label', no + ' ' + nm);
      r.lastNo = no; r.lastName = nm;
    }
  }

  // ---- public: refresh cached host metrics (call on resize) ----
  function layout(insets) {
    if (insets) {
      state.insets = {
        left: +insets.left || 0, right: +insets.right || 0,
        top: +insets.top || 0, bottom: +insets.bottom || 0,
      };
    }
    state.w = host.clientWidth || 1;
    state.h = host.clientHeight || 1;
  }

  // ---- dimension lines ----
  function updateDims(view) {
    const op = view.dims;
    if (!(op > 0.01) || !view.on) {
      if (state.dimsOn) {
        gDims.style.display = 'none';
        state.dimsOn = false;
      }
      return;
    }
    if (!state.dimsOn) {
      gDims.style.display = '';
      state.dimsOn = true;
    }
    const opStr = op.toFixed(3);
    if (opStr !== state.dimsOp) {
      gDims.setAttribute('opacity', opStr);
      state.dimsOp = opStr;
    }

    let dExt = '', dDim = '';
    for (let i = 0; i < DIMS.length; i++) DIMS[i].drawn = false;

    // narrow stages drop the small (wheelbase/height) dimensions entirely
    const free = view.free;
    const freeW = state.w - ((free && free.left) || 0) - ((free && free.right) || 0);

    for (let i = 0; i < DIMS.length; i++) {
      const d = DIMS[i];
      if (d.small && freeW < SMALL_WIDTH) continue;
      stage.project(d.a, out); if (out.behind) continue; const ax = out.x, ay = out.y;
      stage.project(d.b, out); if (out.behind) continue; const bx = out.x, by = out.y;
      stage.project(d.fa, out); if (out.behind) continue; const fax = out.x, fay = out.y;
      stage.project(d.fb, out); if (out.behind) continue; const fbx = out.x, fby = out.y;
      stage.project(d.ea, out); if (out.behind) continue; const eax = out.x, eay = out.y;
      stage.project(d.eb, out); if (out.behind) continue; const ebx = out.x, eby = out.y;
      const dx = bx - ax, dy = by - ay;
      const len = Math.hypot(dx, dy);
      if (len < 60) continue;
      d.drawn = true;

      dExt += 'M' + fax.toFixed(1) + ' ' + fay.toFixed(1) + 'L' + eax.toFixed(1) + ' ' + eay.toFixed(1) +
        'M' + fbx.toFixed(1) + ' ' + fby.toFixed(1) + 'L' + ebx.toFixed(1) + ' ' + eby.toFixed(1);

      // slim arrowheads at both ends
      const ux = dx / len, uy = dy / len;
      const ca = 0.9781, sa = 0.2079;           // cos/sin 12°
      const L = 7;
      const a1x = ax + L * (ux * ca - uy * sa), a1y = ay + L * (ux * sa + uy * ca);
      const a2x = ax + L * (ux * ca + uy * sa), a2y = ay + L * (ux * sa - uy * ca);
      const b1x = bx + L * (-ux * ca + uy * sa), b1y = by + L * (-ux * sa - uy * ca);
      const b2x = bx + L * (-ux * ca - uy * sa), b2y = by + L * (-ux * sa + uy * ca);
      dDim += 'M' + ax.toFixed(1) + ' ' + ay.toFixed(1) + 'L' + bx.toFixed(1) + ' ' + by.toFixed(1) +
        'M' + ax.toFixed(1) + ' ' + ay.toFixed(1) + 'L' + a1x.toFixed(1) + ' ' + a1y.toFixed(1) +
        'M' + ax.toFixed(1) + ' ' + ay.toFixed(1) + 'L' + a2x.toFixed(1) + ' ' + a2y.toFixed(1) +
        'M' + bx.toFixed(1) + ' ' + by.toFixed(1) + 'L' + b1x.toFixed(1) + ' ' + b1y.toFixed(1) +
        'M' + bx.toFixed(1) + ' ' + by.toFixed(1) + 'L' + b2x.toFixed(1) + ' ' + b2y.toFixed(1);

      // label rides the line, kept upright within ±90°
      const mx = (ax + bx) * 0.5, my = (ay + by) * 0.5;
      let ang = Math.atan2(dy, dx) * 57.29578;
      while (ang > 90) ang -= 180;
      while (ang < -90) ang += 180;
      const tr = 'translate(' + mx.toFixed(1) + ' ' + my.toFixed(1) + ') rotate(' + ang.toFixed(1) + ')';
      if (tr !== d.tr) {
        dimTexts[i].setAttribute('transform', tr);
        d.tr = tr;
      }
    }
    for (let i = 0; i < DIMS.length; i++) {
      const show = DIMS[i].drawn;
      dimTexts[i].style.display = show ? '' : 'none';
    }
    setD(extPath, dExt, 'dExt');
    setD(dimPath, dDim, 'dDim');
  }

  // ---- value tags ----
  function updateTags(view) {
    const tags = view.tags || [];
    const need = view.on ? tags.length : 0;
    while (tagPool.length < need) {
      const el = svgEl('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central' });
      labelStyle(el, 10);
      el.style.display = 'none';
      gTags.appendChild(el);
      tagPool.push({ el, text: '', tone: '', x: -1e9, y: -1e9, shown: false });
    }
    let any = false;
    for (let i = 0; i < tagPool.length; i++) {
      const t = tagPool[i];
      if (i >= need) {
        if (t.shown) { t.el.style.display = 'none'; t.shown = false; }
        continue;
      }
      const tag = tags[i];
      stage.project(tag.pos, out);
      if (out.behind) {
        if (t.shown) { t.el.style.display = 'none'; t.shown = false; }
        continue;
      }
      any = true;
      if (!t.shown) { t.el.style.display = ''; t.shown = true; }
      if (tag.text !== t.text) { t.el.textContent = tag.text; t.text = tag.text; }
      const tone = TONES[tag.tone] || INK;
      if (tone !== t.tone) { t.el.setAttribute('fill', tone); t.tone = tone; }
      if (Math.abs(out.x - t.x) >= 0.1 || Math.abs(out.y - t.y) >= 0.1) {
        t.el.setAttribute('transform', 'translate(' + out.x.toFixed(1) + ' ' + out.y.toFixed(1) + ')');
        t.x = out.x; t.y = out.y;
      }
    }
    const vis = any ? '' : 'none';
    if (gTags.style.display !== vis) gTags.style.display = vis;
  }

  // ---- per-frame layout + paint ----
  function update(dt, view) {
    dt = dt > 0 ? Math.min(dt, 0.1) : 0;
    const on = !!view.on;
    const mode = view.mode === 'names' ? 'names' : 'numbers';
    if (mode !== state.mode) {
      state.mode = mode;
      box.classList.toggle('mode-names', mode === 'names');
    }

    const free = view.free || state.insets;
    const w = state.w, h = state.h;
    const freeL = free.left, freeR = w - free.right;
    const freeT = free.top, freeB = h - free.bottom;
    const leftX = freeL + HALF, rightX = freeR - HALF;
    const topY = freeT + HALF, botY = freeB - HALF;
    const cap = Math.max(1, Math.floor((freeB - freeT) / GAP));

    // ---- eligible parts, anchors projected ----
    elig.length = 0;
    xs.length = 0;
    if (on) {
      const filter = view.filter;
      const showInner = !!view.showInner;
      const parts = assembly.list;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        const st = p.state;
        if (st && (st.fade || 0) >= 0.4) continue;
        if (filter && !filter.has(p.id)) continue;
        if (p.cat && p.cat.inner && !showInner && !(p.open > 0.35)) continue;
        assembly.anchorWorld(p.id, tmpV);
        stage.project(tmpV, out);
        if (out.behind) continue;
        elig.push({ id: p.id, part: p, x: out.x, y: out.y, side: 'L', ty: 0 });
        xs.push(out.x);
      }
    }

    // median anchor x of all eligible parts
    let medianX = 0;
    if (xs.length) {
      xs.sort((a, b) => a - b);
      const m = xs.length >> 1;
      medianX = (xs.length & 1) ? xs[m] : (xs[m - 1] + xs[m]) * 0.5;
    }

    // ---- priority: selected first, then catalogue order; hard limits ----
    const sel = view.selected;
    if (sel) {
      for (let i = 0; i < elig.length; i++) {
        if (elig[i].id === sel) {
          if (i > 0) { const e = elig[i]; elig.splice(i, 1); elig.unshift(e); }
          break;
        }
      }
    }
    const maxLabels = (typeof view.maxLabels === 'number' && view.maxLabels > 0) ? Math.floor(view.maxLabels) : 60;
    if (elig.length > maxLabels) elig.length = maxLabels;
    const capTotal = cap * 2;
    if (elig.length > capTotal) elig.length = capTotal;

    // ---- side assignment: median split with hysteresis, capacity aware ----
    const sideOf = state.sideOf;
    const lastCounts = state.lastCounts;
    let nL = 0, nR = 0;
    for (let i = 0; i < elig.length; i++) {
      const e = elig[i];
      let s = sideOf.get(e.id);
      if (s === undefined) {
        s = e.x < medianX ? 'L' : 'R';
      } else if (s === 'L') {
        if (e.x - medianX > SIDE_BAND && lastCounts.R < cap) s = 'R';
      } else if (medianX - e.x > SIDE_BAND && lastCounts.L < cap) {
        s = 'L';
      }
      e.side = s;
      sideOf.set(e.id, s);
      if (s === 'L') nL++; else nR++;
    }
    // overflow goes to the other column (parts nearest the median move first)
    if (nL > cap) {
      const over = nL - cap;
      tmpArr.length = 0;
      for (let i = 0; i < elig.length; i++) if (elig[i].side === 'L') tmpArr.push(elig[i]);
      tmpArr.sort((a, b) => b.x - a.x);
      for (let i = 0; i < over; i++) { tmpArr[i].side = 'R'; sideOf.set(tmpArr[i].id, 'R'); }
      nL -= over; nR += over;
    } else if (nR > cap) {
      const over = nR - cap;
      tmpArr.length = 0;
      for (let i = 0; i < elig.length; i++) if (elig[i].side === 'R') tmpArr.push(elig[i]);
      tmpArr.sort((a, b) => a.x - b.x);
      for (let i = 0; i < over; i++) { tmpArr[i].side = 'L'; sideOf.set(tmpArr[i].id, 'L'); }
      nR -= over; nL += over;
    }
    lastCounts.L = nL; lastCounts.R = nR;

    // ---- per-column order (hysteresis) + vertical relaxation ----
    byId.clear();
    for (let i = 0; i < elig.length; i++) byId.set(elig[i].id, elig[i]);
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? 'L' : 'R';
      const prev = state.colOrder[side];
      const arr = colBuild[side];
      arr.length = 0;
      seen.clear();
      for (let i = 0; i < prev.length; i++) {
        const e = byId.get(prev[i].id);
        if (e && e.side === side) { arr.push(e); seen.add(e.id); }
      }
      for (let i = 0; i < elig.length; i++) {
        const e = elig[i];
        if (e.side === side && !seen.has(e.id)) { arr.push(e); seen.add(e.id); }
      }
      // neighbours swap only when their order differs by more than ORDER_BAND
      for (let i = 1; i < arr.length; i++) {
        const cur = arr[i];
        let j = i;
        while (j > 0 && arr[j - 1].y - cur.y > ORDER_BAND) { arr[j] = arr[j - 1]; j--; }
        arr[j] = cur;
      }
      // relaxation: near anchor y, at least GAP apart, inside the free area
      const n = arr.length;
      for (let i = 0; i < n; i++) {
        const y = arr[i].y;
        arr[i].ty = y < topY ? topY : (y > botY ? botY : y);
      }
      for (let i = 1; i < n; i++) {
        const min = arr[i - 1].ty + GAP;
        if (arr[i].ty < min) arr[i].ty = min;
      }
      for (let i = n - 2; i >= 0; i--) {
        const max = arr[i + 1].ty - GAP;
        if (arr[i].ty > max) arr[i].ty = max;
      }
      if (n) {
        if (arr[0].ty < topY) {
          arr[0].ty = topY;
          for (let i = 1; i < n; i++) { const min = arr[i - 1].ty + GAP; if (arr[i].ty < min) arr[i].ty = min; }
        } else if (arr[n - 1].ty > botY) {
          arr[n - 1].ty = botY;
          for (let i = n - 2; i >= 0; i--) { const max = arr[i + 1].ty - GAP; if (arr[i].ty > max) arr[i].ty = max; }
        }
      }
      state.colOrder[side] = arr;
      colBuild[side] = prev;
    }

    // ---- acquire/place balloons ----
    placed.clear();
    const k = 1 - Math.exp(-dt / EASE);
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? 'L' : 'R';
      const arr = state.colOrder[side];
      const bx = side === 'L' ? leftX : rightX;
      for (let i = 0; i < arr.length; i++) {
        const e = arr[i];
        placed.add(e.id);
        let r = live.get(e.id);
        if (r === undefined) {
          r = acquire(e);
          live.set(e.id, r);
          r.cx = bx; r.cy = e.ty; r.op = 0;
        }
        r.part = e.part; r.id = e.id; r.side = side;
        r.tx = bx; r.ty = e.ty; r.ax = e.x; r.ay = e.y;
        if (r.opTarget !== 1) {
          r.opTarget = 1;
          r.btn.style.pointerEvents = '';
        }
      }
    }
    // fade out the rest
    for (const [id, r] of live) {
      if (!placed.has(id) && r.opTarget !== 0) {
        r.opTarget = 0;
        r.btn.style.pointerEvents = 'none';
        if (state.hovered === id) setHover(null);
      }
    }
    // ease positions, ramp opacity, recycle finished balloons
    for (const [id, r] of live) {
      r.cx += (r.tx - r.cx) * k;
      r.cy += (r.ty - r.cy) * k;
      const step = dt / FADE;
      const dop = r.opTarget - r.op;
      r.op += dop > step ? step : (dop < -step ? -step : dop);
      if (r.opTarget === 0 && r.op <= 0) {
        release(r);
        live.delete(id);
        continue;
      }
      writeRecord(r, view);
    }

    // ---- leaders ----
    let dN = '', dH = '', dD = '';
    let oN = 0, oH = 0;
    const namesMode = state.mode === 'names';
    for (const [id, r] of live) {
      const dir = r.side === 'L' ? 1 : -1;
      const ix = r.cx + HALF * dir;
      const stub = namesMode ? nameWidth(id, r.part.cat.name) + NAME_GAP : STUB;
      const sx = ix + dir * stub;
      const seg = 'M' + ix.toFixed(1) + ' ' + r.cy.toFixed(1) +
        'L' + sx.toFixed(1) + ' ' + r.cy.toFixed(1) +
        'L' + r.ax.toFixed(1) + ' ' + r.ay.toFixed(1);
      if (view.selected === id || state.hovered === id) { dH += seg; oH = Math.max(oH, r.op); } else { dN += seg; oN = Math.max(oN, r.op); }
      dD += dotPath(r.ax, r.ay, 2.2);
    }
    setD(normalPath, dN, 'dNormal');
    setD(hiPath, dH, 'dHi');
    setD(dotsPath, dD, 'dDots');
    const sN = (0.36 * oN).toFixed(3);
    if (sN !== state.opN) { normalPath.setAttribute('opacity', sN); state.opN = sN; }
    const sH = (0.95 * oH).toFixed(3);
    if (sH !== state.opH) { hiPath.setAttribute('opacity', sH); state.opH = sH; }
    const sD = (0.6 * Math.max(oN, oH)).toFixed(3);
    if (sD !== state.opD) { dotsPath.setAttribute('opacity', sD); state.opD = sD; }

    updateDims(view);
    updateTags(view);
  }

  layout();
  return { update, layout };
}
