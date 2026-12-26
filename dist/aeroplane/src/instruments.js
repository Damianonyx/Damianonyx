import { critical } from './physics.js';

const NS = 'http://www.w3.org/2000/svg';
const DEG = Math.PI / 180;
const G = 9.80665;
const S_WING = 122.6;
const RHO_SL = 1.225;

const INK = '#16181c';
const RED = '#c8321f';
const PAPER = '#fdfdfb';
const SKY = '#e6eef3';
const FACE = '#ffffff';
const MONO = 'Geist Mono, monospace';

function el(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  if (attrs) {
    for (const k in attrs) e.setAttribute(k, attrs[k]);
  }
  if (parent) parent.appendChild(e);
  return e;
}

function fmt(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function setRadial(line, cx, cy, r0, r1, aDeg) {
  const s = Math.sin(aDeg * DEG), c = Math.cos(aDeg * DEG);
  line.setAttribute('x1', cx + r0 * s);
  line.setAttribute('y1', cy - r0 * c);
  line.setAttribute('x2', cx + r1 * s);
  line.setAttribute('y2', cy - r1 * c);
}

function arcD(a0, a1, r) {
  const s0 = Math.sin(a0 * DEG), c0 = Math.cos(a0 * DEG);
  const s1 = Math.sin(a1 * DEG), c1 = Math.cos(a1 * DEG);
  const x0 = 100 + r * s0, y0 = 100 - r * c0;
  const x1 = 100 + r * s1, y1 = 100 - r * c1;
  const large = (a1 - a0) > 180 ? 1 : 0;
  return 'M ' + x0 + ' ' + y0 + ' A ' + r + ' ' + r + ' 0 ' + large + ' 1 ' + x1 + ' ' + y1;
}

// 270 deg of scale from 225 deg through the top to 135 deg; 90 deg free at the bottom.
function angleFor(v) {
  const c = v < 40 ? 40 : (v > 400 ? 400 : v);
  return 225 + (c - 40) / 360 * 270;
}

function buildASI(svg) {
  svg.setAttribute('viewBox', '0 0 200 200');
  svg.setAttribute('class', 'instrument asi');

  el('circle', { cx: 100, cy: 100, r: 96, fill: FACE, stroke: INK, 'stroke-width': 3 }, svg);

  const redArc = el('path', { fill: 'none', stroke: RED, 'stroke-width': 6 }, svg);
  const inkArc = el('path', { fill: 'none', stroke: INK, 'stroke-width': 6 }, svg);

  const tickG = el('g', { stroke: INK }, svg);
  for (let v = 50; v <= 400; v += 25) {
    const a = angleFor(v);
    const major = (v % 50 === 0);
    const r0 = major ? 82 : 83, r1 = 86;
    const s = Math.sin(a * DEG), c = Math.cos(a * DEG);
    el('line', {
      x1: 100 + r0 * s, y1: 100 - r0 * c,
      x2: 100 + r1 * s, y2: 100 - r1 * c,
      'stroke-width': major ? 3 : 2
    }, tickG);
  }

  const numeralG = el('g', {
    'text-anchor': 'middle', 'dominant-baseline': 'central',
    'font-family': MONO, 'font-size': 21, fill: INK
  }, svg);
  // 400 is left out: the digital readout sits where its numeral would be
  for (const v of [100, 200, 300]) {
    const a = angleFor(v);
    const s = Math.sin(a * DEG), c = Math.cos(a * DEG);
    const t = el('text', { x: 100 + 62 * s, y: 100 - 62 * c }, numeralG);
    t.textContent = v;
  }

  const vsLine = el('line', { stroke: RED, 'stroke-width': 3 }, svg);

  const needle = el('g', {}, svg);
  el('polygon', { points: '96,100 99,20 101,20 104,100', fill: INK }, needle);
  el('circle', { cx: 100, cy: 100, r: 7, fill: INK }, svg);

  // centred on the dial axis, 40 % of the radius below the hub, at 78 % size
  const asiText = el('text', {
    x: 100, y: 138, 'text-anchor': 'middle', 'dominant-baseline': 'central',
    'font-family': MONO, 'font-size': 21, 'font-weight': 600, fill: INK
  }, svg);
  const asiUnit = el('text', {
    x: 100, y: 154, 'text-anchor': 'middle', 'dominant-baseline': 'central',
    'font-family': MONO, 'font-size': 12, fill: INK
  }, svg);
  asiUnit.textContent = 'kt';

  let lastAngle = -1, lastRounded = -1, lastMass = -1, lastFlap = -1;

  return {
    update(S) {
      const iasKt = S.ias * 1.94384;
      const v = iasKt < 40 ? 40 : (iasKt > 400 ? 400 : iasKt);
      const angle = 225 + (v - 40) / 360 * 270;
      if (Math.abs(angle - lastAngle) > 0.01) {
        needle.setAttribute('transform', 'rotate(' + angle + ',100,100)');
        lastAngle = angle;
      }
      const rounded = Math.round(iasKt);
      if (rounded !== lastRounded) {
        asiText.textContent = String(rounded);
        lastRounded = rounded;
      }
      if (Math.abs(S.mass - lastMass) > 50 || Math.abs(S.flap - lastFlap) > 0.01) {
        lastMass = S.mass;
        lastFlap = S.flap;
        const clMax = critical(S.flap).CL;
        const vs = Math.sqrt(2 * S.mass * G / (RHO_SL * S_WING * clMax));
        if (vs > 40) {
          redArc.setAttribute('d', arcD(225, angleFor(vs), 90.5));
          redArc.removeAttribute('display');
        } else {
          redArc.setAttribute('display', 'none');
        }
        const lo = 1.2 * vs;
        if (lo < 350) {
          inkArc.setAttribute('d', arcD(angleFor(lo), angleFor(350), 90.5));
          inkArc.removeAttribute('display');
        } else {
          inkArc.setAttribute('display', 'none');
        }
        setRadial(vsLine, 100, 100, 85, 93, angleFor(vs));
      }
    }
  };
}

function buildHorizon(svg) {
  svg.setAttribute('viewBox', '0 0 200 200');
  svg.setAttribute('class', 'instrument horizon');

  const defs = el('defs', {}, svg);
  const clip = el('clipPath', { id: 'hor-clip' }, defs);
  el('circle', { cx: 100, cy: 100, r: 84 }, clip);
  // the ladder stays well inside the inner edge (r 84) so it never reaches the bank scale
  const ladderClip = el('clipPath', { id: 'hor-ladder-clip' }, defs);
  el('circle', { cx: 100, cy: 100, r: 74 }, ladderClip);
  const pat = el('pattern', {
    id: 'hor-hatch', patternUnits: 'userSpaceOnUse',
    width: 8, height: 8, patternTransform: 'rotate(45)'
  }, defs);
  el('rect', { width: 8, height: 8, fill: PAPER }, pat);
  el('line', { x1: 0, y1: 0, x2: 0, y2: 8, stroke: INK, 'stroke-width': 0.8, opacity: 0.45 }, pat);

  el('circle', { cx: 100, cy: 100, r: 96, fill: FACE, stroke: INK, 'stroke-width': 3 }, svg);
  // sky is a static full disc; only ground, ladder and path marker move
  el('circle', { cx: 100, cy: 100, r: 84, fill: SKY }, svg);

  // the clip stays fixed to the bezel; only the groups inside it move
  const worldClip = el('g', { 'clip-path': 'url(#hor-clip)' }, svg);
  const world = el('g', {}, worldClip);
  el('rect', { x: -200, y: 100, width: 600, height: 400, fill: 'url(#hor-hatch)' }, world);
  el('line', { x1: -200, y1: 100, x2: 400, y2: 100, stroke: INK, 'stroke-width': 3 }, world);

  const ladderClipG = el('g', { 'clip-path': 'url(#hor-ladder-clip)' }, svg);
  const ladder = el('g', { stroke: INK, 'stroke-width': 2 }, ladderClipG);
  for (let a = -30; a <= 30; a += 5) {
    if (a === 0) continue;
    const y = 100 - a * 2.6;
    const long = (a % 10 === 0);
    const half = long ? 24 : 14;
    el('line', { x1: 100 - half, y1: y, x2: 100 + half, y2: y }, ladder);
    if (long) {
      const t = el('text', {
        x: 127, y: y, 'text-anchor': 'start', 'dominant-baseline': 'central',
        'font-family': MONO, 'font-size': 17, fill: INK,
        stroke: PAPER, 'stroke-width': 5, 'paint-order': 'stroke', 'stroke-linejoin': 'round'
      }, ladder);
      t.textContent = Math.abs(a);
    }
  }

  const fpm = el('g', { stroke: INK, 'stroke-width': 2.5, fill: 'none' }, world);
  el('circle', { cx: 100, cy: 100, r: 6 }, fpm);
  el('line', { x1: 94, y1: 100, x2: 86, y2: 100 }, fpm);
  el('line', { x1: 106, y1: 100, x2: 114, y2: 100 }, fpm);
  const title = el('title', {}, fpm);
  title.textContent = 'Flight path marker';

  const bank = el('g', { stroke: INK, 'stroke-width': 3 }, svg);
  const bankAngles = [0, 10, -10, 20, -20, 30, -30, 45, -45];
  for (let i = 0; i < bankAngles.length; i++) {
    const a = bankAngles[i];
    const s = Math.sin(a * DEG), c = Math.cos(a * DEG);
    el('line', {
      x1: 100 + 85 * s, y1: 100 - 85 * c,
      x2: 100 + 93 * s, y2: 100 - 93 * c
    }, bank);
  }

  // +phi points at the +phi tick on the fixed scale
  const bankPtr = el('polygon', { points: '100,16 95,24 105,24', fill: INK }, svg);

  const ac = el('g', { stroke: RED, 'stroke-width': 5 }, svg);
  el('line', { x1: 66, y1: 100, x2: 95, y2: 100 }, ac);
  el('line', { x1: 105, y1: 100, x2: 134, y2: 100 }, ac);
  el('circle', { cx: 100, cy: 100, r: 3.5, fill: RED, stroke: 'none' }, ac);

  let lastTheta = 1e9, lastPhi = 1e9, lastGamma = 1e9, lastBankPhi = 1e9;
  let lastFpm = 1e9;

  return {
    update(S) {
      const thetaDeg = S.theta / DEG;
      const phiDeg = S.phi / DEG;
      const gammaDeg = S.gamma / DEG;
      if (Math.abs(thetaDeg - lastTheta) > 0.001 || Math.abs(phiDeg - lastPhi) > 0.001) {
        const tr = 'translate(0,' + (thetaDeg * 2.6) + ') rotate(' + (-phiDeg) + ',100,100)';
        world.setAttribute('transform', tr);
        ladder.setAttribute('transform', tr);
        lastTheta = thetaDeg;
        lastPhi = phiDeg;
      }
      if (Math.abs(gammaDeg - lastGamma) > 0.001) {
        fpm.setAttribute('transform', 'translate(0,' + (-gammaDeg * 2.6) + ')');
        lastGamma = gammaDeg;
      }
      const fpmVisible = Math.abs(gammaDeg - thetaDeg) * 2.6 <= 58;
      if (fpmVisible !== lastFpm) {
        if (fpmVisible) fpm.removeAttribute('display');
        else fpm.setAttribute('display', 'none');
        lastFpm = fpmVisible;
      }
      if (Math.abs(phiDeg - lastBankPhi) > 0.001) {
        bankPtr.setAttribute('transform', 'rotate(' + phiDeg + ',100,100)');
        lastBankPhi = phiDeg;
      }
    }
  };
}

function buildAltimeter(svg) {
  svg.setAttribute('viewBox', '0 0 200 200');
  svg.setAttribute('class', 'instrument altimeter');

  el('circle', { cx: 100, cy: 100, r: 96, fill: FACE, stroke: INK, 'stroke-width': 3 }, svg);

  const tickG = el('g', { stroke: INK }, svg);
  for (let i = 0; i < 20; i++) {
    const a = i * 18;
    const major = (i % 2 === 0);
    const r0 = major ? 79 : 83, r1 = 89;
    const s = Math.sin(a * DEG), c = Math.cos(a * DEG);
    el('line', {
      x1: 100 + r0 * s, y1: 100 - r0 * c,
      x2: 100 + r1 * s, y2: 100 - r1 * c,
      'stroke-width': major ? 3 : 2
    }, tickG);
  }

  const numeralG = el('g', {
    'text-anchor': 'middle', 'dominant-baseline': 'central',
    'font-family': MONO, 'font-size': 21, fill: INK
  }, svg);
  for (const n of [0, 2, 8]) {
    const a = n * 36;
    const s = Math.sin(a * DEG), c = Math.cos(a * DEG);
    const t = el('text', { x: 100 + 66 * s, y: 100 - 66 * c }, numeralG);
    t.textContent = n;
  }

  // 4 and 6 fall under the readout box; draw them outside its corners only if they fit
  for (const n of [4, 6]) {
    const a = n * 36;
    const s = Math.sin(a * DEG), c = Math.cos(a * DEG);
    const x = 100 + 66 * s, y = 100 - 66 * c;
    const outside = x > 158 || x < 42 || y > 174;
    if (outside) {
      const t = el('text', { x: x, y: y }, numeralG);
      t.textContent = n;
    }
  }

  const thou = el('g', {}, svg);
  el('line', { x1: 100, y1: 100, x2: 100, y2: 56, stroke: INK, 'stroke-width': 6, 'stroke-linecap': 'round' }, thou);
  const hund = el('g', {}, svg);
  el('line', { x1: 100, y1: 112, x2: 100, y2: 32, stroke: INK, 'stroke-width': 2.5, 'stroke-linecap': 'round' }, hund);
  el('circle', { cx: 100, cy: 100, r: 5, fill: INK }, svg);

  // readout last, on opaque paper, so a hand never crosses the digits
  el('rect', { x: 48, y: 122, width: 104, height: 46, fill: PAPER, stroke: INK, 'stroke-width': 1.5 }, svg);

  const altText = el('text', {
    x: 100, y: 145, 'text-anchor': 'middle',
    'font-family': MONO, 'font-size': 25, 'font-weight': 600, fill: INK
  }, svg);
  const ftText = el('text', {
    x: 100, y: 164, 'text-anchor': 'middle',
    'font-family': MONO, 'font-size': 15, fill: INK
  }, svg);
  ftText.textContent = 'ft';

  let lastHund = -1, lastThou = -1, lastRounded = -1;

  return {
    update(S) {
      const A = S.h * 3.28084;
      const ha = ((A / 1000) * 360) % 360;
      const ta = ((A / 10000) * 360) % 360;
      if (Math.abs(ha - lastHund) > 0.01) {
        hund.setAttribute('transform', 'rotate(' + ha + ',100,100)');
        lastHund = ha;
      }
      if (Math.abs(ta - lastThou) > 0.01) {
        thou.setAttribute('transform', 'rotate(' + ta + ',100,100)');
        lastThou = ta;
      }
      const rounded = Math.round(A / 10) * 10;
      if (rounded !== lastRounded) {
        altText.textContent = fmt(rounded);
        lastRounded = rounded;
      }
    }
  };
}

export function createInstruments({ asi, horizon, alti }) {
  const a = buildASI(asi);
  const h = buildHorizon(horizon);
  const al = buildAltimeter(alti);
  return {
    update(S) {
      a.update(S);
      h.update(S);
      al.update(S);
    }
  };
}
