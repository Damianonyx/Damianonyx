// Tachometer: an open 240 degree dial, 0..7000 rpm, in the sheet's drafting style.
// No imports: everything is built with createElementNS and written only when the value changes.
const NS = 'http://www.w3.org/2000/svg';
const INK = '#16181c', PAPER = '#fdfdfb', RED = '#c8321f', SOFT = '#5d636b';
const MONO = "'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace";
const SERIF = "'Instrument Serif', 'Times New Roman', serif";

const CX = 130, CY = 122, R = 104;       // dial centre and radius
const A0 = 210, SWEEP = 240, MAX = 7000; // arc runs 210 deg -> -30 deg, scale 0..7000 rpm
const LIFT = -9;                         // the 210/-30 tips sit 4px low; lift the dial into the 170px viewBox

function pt(r, a) {
  const t = a * Math.PI / 180;
  return [CX + r * Math.cos(t), CY - r * Math.sin(t)];
}
function r2(v) { return Math.round(v * 100) / 100; }
function el(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  parent.appendChild(e);
  return e;
}
function arcPath(r, a0, a1, large, sweep) {
  const p = pt(r, a0), q = pt(r, a1);
  return 'M ' + r2(p[0]) + ' ' + r2(p[1]) + ' A ' + r + ' ' + r + ' 0 ' + large + ' ' + sweep + ' ' + r2(q[0]) + ' ' + r2(q[1]);
}

export function createTach(svg) {
  svg.setAttribute('viewBox', '0 0 260 170');
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  const dial = el('g', { transform: 'translate(0 ' + LIFT + ')' }, svg);

  // thin ink arc, 210 deg to -30 deg (240 degree sweep, large-arc + clockwise)
  el('path', { d: arcPath(R, A0, A0 - SWEEP, 1, 1), fill: 'none', stroke: INK, 'stroke-width': 1 }, dial);

  // red zone 6000..7000: 5px band just outside the thin arc
  el('path', { d: arcPath(R + 4, A0 - SWEEP * 6 / 7, A0 - SWEEP, 0, 1), fill: 'none', stroke: RED, 'stroke-width': 5 }, dial);

  // ticks: minor every 200 rpm, major every 1000 rpm
  for (let v = 0; v <= MAX; v += 200) {
    const a = A0 - SWEEP * v / MAX, major = v % 1000 === 0;
    const p = pt(R - 1, a), q = pt(major ? 91 : 96.5, a);
    el('line', {
      x1: r2(p[0]), y1: r2(p[1]), x2: r2(q[0]), y2: r2(q[1]),
      stroke: INK, 'stroke-width': major ? 1.1 : 0.55
    }, dial);
  }

  // numerals 0..7 in 19px Instrument Serif, inside the ticks
  for (let v = 0; v <= 7; v++) {
    const p = pt(79, A0 - SWEEP * v / 7);
    el('text', {
      x: r2(p[0]), y: r2(p[1]), dy: '0.34em', 'text-anchor': 'middle',
      'font-family': SERIF, 'font-size': 21, fill: INK
    }, dial).textContent = String(v);
  }

  // '× 1000 rpm' below the numerals, centred between them and the hub
  el('text', {
    x: CX, y: CY - 44, 'text-anchor': 'middle', 'font-family': MONO,
    'font-size': 9.5, fill: SOFT, 'letter-spacing': 0.5
  }, dial).textContent = '× 1000 rpm';

  // needle: slim long red triangle plus a counterweight, rotated about the hub
  const needle = el('g', { transform: 'rotate(-120 ' + CX + ' ' + CY + ')' }, dial);
  el('path', {
    d: 'M ' + CX + ' 34 L ' + (CX + 2.4) + ' ' + CY + ' L ' + (CX - 2.4) + ' ' + CY + ' Z'
      + ' M ' + (CX - 2.8) + ' ' + (CY + 2) + ' L ' + (CX + 2.8) + ' ' + (CY + 2) + ' L ' + CX + ' ' + (CY + 19) + ' Z',
    fill: RED
  }, needle);

  // hub: paper filled, ink outline
  el('circle', { cx: CX, cy: CY, r: 7, fill: PAPER, stroke: INK, 'stroke-width': 1.2 }, dial);

  // digital value below the hub
  const readout = el('text', {
    x: CX, y: 163, 'text-anchor': 'middle', 'font-family': MONO,
    'font-size': 27, 'font-weight': 500, fill: INK
  }, dial);
  readout.textContent = '0';

  let acc = 0;
  let shown = null;
  let first = true;
  return {
    update(rpm, dt) {
      const v = Math.max(0, Math.min(MAX, Math.round(Number(rpm) || 0)));
      // needle tracks rpm on every call; only the digits are rate-limited
      needle.setAttribute('transform', 'rotate(' + r2(-120 + 240 * v / MAX) + ' ' + CX + ' ' + CY + ')');

      const d = Number(dt) || 0;
      acc += d;
      if (first || !(d > 0) || acc >= 0.12) {
        acc = 0;
        first = false;
        // hysteresis: only move the digits when rpm is clearly away from the value shown
        if (shown === null || Math.abs(v - shown) > 8) {
          shown = Math.round(v / 10) * 10;
          readout.textContent = String(shown);
        }
      }
    }
  };
}
