import { XS, NX, NL, NP } from './airfoil.js';
import { PAPER, INK } from './materials.js';

const TAU = Math.PI * 2;
const RED = '#c8321f';
const VIOLET = '#7a4fc0';
const SLATE = '#5c6672';
const LIFT = '#1f5fbf';
const SOFT = '#5d636b';
const PARTICLE = '#2c343b';
const SHADE_COLORS = ['#c3c9cd', '#9aa5ad', '#59646c', '#1f262c'];
const SHADE_WIDTHS = [0.9, 1.1, 1.35, 1.8];
const SHADE_ALPHAS = [0.65, 0.85, 0.95, 1];
const COMBS = [0.25, 0.55, 0.80];
const CUTS = [0.12, 0.72];
const PW = 84;
const PH = 42;
const INTERVAL = 0.42;
const MAX_COLS = 80;

function clamp(x, lo, hi) {
  return x < lo ? lo : (x > hi ? hi : x);
}

function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function speedShade(speed) {
  return speed < 0.78 ? 0 : (speed < 1.08 ? 1 : (speed < 1.38 ? 2 : 3));
}

export function createSection(canvas, readEl, api) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const pressureCanvas = document.createElement('canvas');
  pressureCanvas.width = PW;
  pressureCanvas.height = PH;
  const pctx = pressureCanvas.getContext('2d');
  const pressureImage = pctx.createImageData(PW, PH);
  const pressureData = pressureImage.data;

  let W = 0;
  let H = 0;
  let dpr = 1;
  let wide = false;
  let k = 1;
  let cx = 0;
  let cy = 0;
  let ca = 1;
  let sa = 0;

  let activeLines = null;
  let outline = null;
  let lastFlowVersion = -1;
  let maxTime = 4;
  let tau = 0;
  let sepLabelX = 0;
  let sepLabelY = 0;
  let sepLabelOn = false;
  let downDrawn = false;
  let downTipX = 0;
  let downTipY = 0;

  let pressureFade = 0;
  let lastPressureVersion = -1;
  let lastPressureTime = -1e9;
  let pressureDirty = true;
  let cpTop = 1.6;

  let latestAlphaDeg = 0;
  let targetDeg = null;

  let readDirty = true;
  let lastRead = '';

  const record = new URLSearchParams(location.search).has('record');
  let drawAvg = 0;
  let skipDraw = false;
  let skipDt = 0;
  let skipRdt = 0;

  const pointer = { x: 0, y: 0, active: false, air: true, overWing: false };
  let dragging = false;
  let dragId = -1;
  let dragStartY = 0;
  let dragStartAngle = 0;

  const P = new Float64Array(2);
  const D = new Float64Array(2);
  const U = new Float64Array(2);
  const lineTimes = new Float32Array(NL * NP);
  const lineTotals = new Float32Array(NL);
  const screenX = new Float32Array(NL * NP);
  const screenY = new Float32Array(NL * NP);
  const dotX = new Float32Array(NL);
  const dotY = new Float32Array(NL);
  const dotValid = new Uint8Array(NL);
  const uSX = new Float32Array(14);
  const uSY = new Float32Array(14);
  const uTX = new Float32Array(14);
  const uTY = new Float32Array(14);
  const lSX = new Float32Array(10);
  const lSY = new Float32Array(10);
  const lTX = new Float32Array(10);
  const lTY = new Float32Array(10);
  const sampleOut = { inside: false, dead: 0, u: 0, v: 0, speed: 0, cp: 1 };
  const pressureSample = { inside: false, dead: 0, u: 0, v: 0, speed: 0, cp: 1 };
  let posX = 0;
  let posY = 0;
  let posValid = false;

  function resize() {
    W = canvas.clientWidth;
    H = canvas.clientHeight;
    if (W < 1 || H < 1) {
      canvas.width = 0;
      canvas.height = 0;
      W = 0;
      H = 0;
      return;
    }
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(W * dpr));
    canvas.height = Math.max(1, Math.round(H * dpr));
    wide = W > 620;
    k = wide ? Math.min(W * 0.44, H * 1.25) : W * 0.62;
    cx = wide ? W * 0.40 : W * 0.46;
    cy = H * 0.50;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    pressureDirty = true;
    readDirty = true;
  }

  function project(x, y, out) {
    const dx = x - 0.42;
    const xw = dx * ca + y * sa;
    const yw = -dx * sa + y * ca;
    out[0] = cx + xw * k;
    out[1] = cy - yw * k;
  }

  function projectAngle(x, y, angle, out) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const dx = x - 0.42;
    const xw = dx * c + y * s;
    const yw = -dx * s + y * c;
    out[0] = cx + xw * k;
    out[1] = cy - yw * k;
  }

  function projectDir(dx, dy, out) {
    const xw = dx * ca + dy * sa;
    const yw = -dx * sa + dy * ca;
    const sx = xw;
    const sy = -yw;
    const len = Math.hypot(sx, sy) || 1;
    out[0] = sx / len;
    out[1] = sy / len;
  }

  function unproject(px, py, out) {
    const xw = (px - cx) / k;
    const yw = (cy - py) / k;
    const dx = xw * ca - yw * sa;
    const dy = xw * sa + yw * ca;
    out[0] = dx + 0.42;
    out[1] = dy;
  }

  function cpAt(table, x) {
    const last = NX - 1;
    if (x <= XS[0]) return table[0];
    if (x >= XS[last]) return table[last];
    let lo = 0;
    let hi = last;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (XS[mid] <= x) lo = mid;
      else hi = mid;
    }
    const dx = XS[hi] - XS[lo];
    const t = dx > 1e-9 ? (x - XS[lo]) / dx : 0;
    return table[lo] + (table[hi] - table[lo]) * t;
  }

  function buildTimeTables() {
    const lines = activeLines;
    let max = 0;
    for (let line = 0; line < NL; line++) {
      const base = line * NP;
      let total = 0;
      lineTimes[base] = 0;
      for (let j = 1; j < NP; j++) {
        const i = base + j;
        const a = i * 4;
        const b = a - 4;
        const dx = lines[a] - lines[b];
        const dy = lines[a + 1] - lines[b + 1];
        const ds = Math.sqrt(dx * dx + dy * dy);
        const speed = clamp((lines[a + 2] + lines[b + 2]) * 0.5, 0.035, 3);
        total += ds / speed;
        lineTimes[i] = total;
      }
      lineTotals[line] = total;
      if (total > max) max = total;
    }
    maxTime = Math.max(1, max);
  }

  function positionAt(line, age) {
    posValid = false;
    const total = lineTotals[line];
    if (age < 0 || total <= 1e-7) return;
    const base = line * NP;
    const lines = activeLines;
    if (age >= total) {
      const idx = base + NP - 1;
      const a = idx * 4;
      project(lines[a], lines[a + 1], P);
      const speed = clamp(lines[a + 2], 0.2, 2);
      posX = P[0] + (age - total) * k * speed;
      posY = P[1];
      posValid = true;
      return;
    }
    let lo = 0;
    let hi = NP - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (lineTimes[base + mid] <= age) lo = mid;
      else hi = mid;
    }
    const t0 = lineTimes[base + lo];
    const t1 = lineTimes[base + hi];
    const f = t1 > t0 ? (age - t0) / (t1 - t0) : 0;
    const i0 = (base + lo) * 4;
    const i1 = (base + hi) * 4;
    const x = lines[i0] + (lines[i1] - lines[i0]) * f;
    const y = lines[i0 + 1] + (lines[i1 + 1] - lines[i0 + 1]) * f;
    project(x, y, P);
    posX = P[0];
    posY = P[1];
    posValid = true;
  }

  function computeDots(age) {
    for (let line = 0; line < NL; line++) {
      positionAt(line, age);
      dotX[line] = posX;
      dotY[line] = posY;
      dotValid[line] = posValid ? 1 : 0;
    }
  }

  function drawColumnLinks() {
    ctx.strokeStyle = INK;
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 0.7;
    for (let pass = 0; pass < 2; pass++) {
      const start = pass === 0 ? 0 : 6;
      const end = pass === 0 ? 5 : 11;
      ctx.beginPath();
      let open = false;
      for (let line = start; line <= end; line++) {
        if (!dotValid[line]) {
          open = false;
          continue;
        }
        if (!open) {
          ctx.moveTo(dotX[line], dotY[line]);
          open = true;
        } else {
          ctx.lineTo(dotX[line], dotY[line]);
        }
      }
      ctx.stroke();
    }
  }

  function drawParticles(S) {
    if (S.V < 10) return;
    tau += S.dt * clamp(S.V / 90, 0, 2) * INTERVAL;
    const baseIndex = Math.floor(tau / INTERVAL);
    const phase = tau - baseIndex * INTERVAL;
    for (let n = 0; n < MAX_COLS; n++) {
      const age = phase + n * INTERVAL;
      if (age > maxTime + INTERVAL) break;
      const id = baseIndex - n;
      const major = ((id % 4) + 4) % 4 === 0;
      computeDots(age);
      if (major) drawColumnLinks();
      const r = major ? 2.4 : 1.7;
      ctx.fillStyle = PARTICLE;
      ctx.globalAlpha = 0.92;
      ctx.beginPath();
      for (let line = 0; line < NL; line++) {
        if (!dotValid[line]) continue;
        const x = dotX[line];
        const y = dotY[line];
        if (x < -8 || x > W + 8 || y < -8 || y > H + 8) continue;
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, TAU);
      }
      for (let gap = 0; gap < NL - 1; gap++) {
        if (gap === 5) continue;
        if (!dotValid[gap] || !dotValid[gap + 1]) continue;
        for (let m = 1; m <= 3; m++) {
          const f = m / 4;
          const x = dotX[gap] + (dotX[gap + 1] - dotX[gap]) * f;
          const y = dotY[gap] + (dotY[gap + 1] - dotY[gap]) * f;
          if (x < -8 || x > W + 8 || y < -8 || y > H + 8) continue;
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, TAU);
        }
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawStreamlines(flow) {
    const lines = flow.lines;
    for (let line = 0; line < NL; line++) {
      const base = line * NP;
      for (let j = 0; j < NP; j++) {
        const i = base + j;
        const a = i * 4;
        project(lines[a], lines[a + 1], P);
        screenX[i] = P[0];
        screenY[i] = P[1];
      }
    }
    for (let shade = 0; shade < 4; shade++) {
      ctx.beginPath();
      for (let line = 0; line < NL; line++) {
        const base = line * NP;
        const first = base * 4;
        if (speedShade(lines[first + 2]) === shade) {
          ctx.moveTo(-20, screenY[base]);
          ctx.lineTo(screenX[base], screenY[base]);
        }
        for (let j = 1; j < NP; j++) {
          const i = base + j;
          const a = i * 4;
          const b = a - 4;
          const speed = (lines[a + 2] + lines[b + 2]) * 0.5;
          if (speedShade(speed) !== shade) continue;
          ctx.moveTo(screenX[i - 1], screenY[i - 1]);
          ctx.lineTo(screenX[i], screenY[i]);
        }
        const last = base + NP - 1;
        const a = last * 4;
        if (speedShade(lines[a + 2]) === shade) {
          ctx.moveTo(screenX[last], screenY[last]);
          ctx.lineTo(W + 20, screenY[last]);
        }
      }
      ctx.strokeStyle = SHADE_COLORS[shade];
      ctx.lineWidth = SHADE_WIDTHS[shade];
      ctx.globalAlpha = SHADE_ALPHAS[shade];
      ctx.stroke();
    }
    ctx.beginPath();
    for (let line = 0; line < NL; line++) {
      const base = line * NP;
      for (let j = 1; j < NP; j++) {
        const i = base + j;
        const a = i * 4;
        if (lines[a + 3] > 0.3 || lines[a - 1] > 0.3) {
          ctx.moveTo(screenX[i - 1], screenY[i - 1]);
          ctx.lineTo(screenX[i], screenY[i]);
        }
      }
    }
    ctx.strokeStyle = RED;
    ctx.lineWidth = 1.4;
    ctx.globalAlpha = 0.85;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawDeadAir(flow, S, show) {
    const sep = flow.separated;
    if (sep <= 0.02) {
      sepLabelX = 0;
      sepLabelY = 0;
      sepLabelOn = false;
      return;
    }
    const xs = flow.xs;
    const end = 2.0;
    const steps = 40;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const x = xs + (end - xs) * i / steps;
      project(x, flow.wakeLow(x), P);
      if (i === 0) ctx.moveTo(P[0], P[1]);
      else ctx.lineTo(P[0], P[1]);
    }
    for (let i = steps; i >= 0; i--) {
      const x = xs + (end - xs) * i / steps;
      project(x, flow.shear(x), P);
      ctx.lineTo(P[0], P[1]);
    }
    ctx.closePath();
    ctx.fillStyle = RED;
    ctx.globalAlpha = 0.10 * sep;
    ctx.fill();

    const span = Math.max(0.2, 2.05 - xs);
    const drift = S.time * 0.35 * clamp(S.V / 90, 0, 2) / span;
    for (let i = 0; i < 8; i++) {
      const age = (drift + i / 8) % 1;
      const x = xs + age * span;
      const low = flow.wakeLow(x);
      const high = flow.shear(x);
      const gap = Math.max(0.004, high - low);
      const y = low + gap * (0.5 + 0.08 * Math.sin(S.time * 1.3 + i));
      project(x, y, P);
      const ex = P[0];
      const ey = P[1];
      const r = Math.max(0, gap * k * 0.4 * Math.sqrt(age));
      const fade = Math.min(1, age * 10) * Math.min(1, (1 - age) * 6) * sep;
      if (r > 1 && fade > 0.01) {
        const spin = S.time * 2.2 + i * 1.91;
        ctx.beginPath();
        for (let j = 0; j <= 26; j++) {
          const t = j / 26;
          const rr = r * (0.12 + 0.88 * t);
          const a = spin + t * 1.25 * TAU;
          const px = ex + Math.cos(a) * rr;
          const py = ey + Math.sin(a) * rr;
          if (j === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = RED;
        ctx.globalAlpha = 0.55 * fade;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        for (let d = 0; d < 2; d++) {
          const a = spin + S.time * 1.6 + d * Math.PI + i;
          const rr = r * 0.55;
          ctx.beginPath();
          ctx.arc(ex + Math.cos(a) * rr, ey + Math.sin(a) * rr, 1.2, 0, TAU);
          ctx.fillStyle = RED;
          ctx.globalAlpha = 0.7 * fade;
          ctx.fill();
        }
      }
    }

    ctx.beginPath();
    for (let i = 0; i <= 32; i++) {
      const x = xs + (end - xs) * i / 32;
      project(x, flow.shear(x), P);
      if (i === 0) ctx.moveTo(P[0], P[1]);
      else ctx.lineTo(P[0], P[1]);
    }
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = RED;
    ctx.globalAlpha = 0.65 * sep;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.setLineDash([]);

    if (show.labels) {
      project(xs, flow.surfU(xs), P);
      const px = P[0];
      const py = P[1];
      let lx = clamp(px, 60, W - 60);
      const ly = Math.max(14, py - 60);
      const half = 46;
      const top = ly - 11;
      const bottom = ly + 3;
      if (show.forces && S.CL > 0.3) {
        project(0.27, 0, P);
        const ax = P[0];
        const ay = P[1];
        const tip = ay - Math.max(0, S.CL) * 0.30 * k;
        const liftBox = { x0: ax - 4, x1: ax + 46, y0: Math.min(tip, ay) - 12, y1: ay + 4 };
        const box = { x0: lx - half, x1: lx + half, y0: top, y1: bottom };
        if (box.x1 > liftBox.x0 && box.x0 < liftBox.x1 && box.y1 > liftBox.y0 && box.y0 < liftBox.y1) {
          lx = liftBox.x1 + 14 + half;
        }
      }
      sepLabelX = lx;
      sepLabelY = ly;
      sepLabelOn = true;
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(px, py);
      ctx.strokeStyle = RED;
      ctx.globalAlpha = 0.6;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.globalAlpha = 1;
      label('separation point', lx, ly, RED, 11, 'center', 1);
    }
    ctx.globalAlpha = 1;
  }

  function drawBoundary(flow, S, show) {
    const xs = flow.xs;
    if (xs > 0.002) {
      const steps = 48;
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const x = xs * i / steps;
        project(x, flow.surfU(x), P);
        if (i === 0) ctx.moveTo(P[0], P[1]);
        else ctx.lineTo(P[0], P[1]);
      }
      for (let i = steps; i >= 0; i--) {
        const x = xs * i / steps;
        project(x, flow.surfU(x) + flow.boundary(x), P);
        ctx.lineTo(P[0], P[1]);
      }
      ctx.closePath();
      ctx.fillStyle = INK;
      ctx.globalAlpha = 0.10;
      ctx.fill();
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const x = xs * i / steps;
        project(x, flow.surfU(x) + flow.boundary(x), P);
        if (i === 0) ctx.moveTo(P[0], P[1]);
        else ctx.lineTo(P[0], P[1]);
      }
      ctx.strokeStyle = INK;
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    for (let c = 0; c < COMBS.length; c++) {
      const x = COMBS[c];
      const h = 0.002;
      const xa = Math.max(0, x - h);
      const xb = Math.min(1, x + h);
      const m = (flow.surfU(xb) - flow.surfU(xa)) / (xb - xa);
      const nl = Math.hypot(m, 1) || 1;
      const nx = -m / nl;
      const ny = 1 / nl;
      const y0 = flow.surfU(x);
      const b = flow.boundary(x);
      const loss = smoothstep(0.35, Math.max(0.36, xs), x) * 0.65;
      for (let j = 0; j < 6; j++) {
        const f = (j + 0.5) / 6;
        let prof = Math.pow(f, 0.45) * (1 - loss * (1 - f));
        let reversed = false;
        if (x > xs + 0.005) {
          if (j < 2) {
            prof = -(0.30 - 0.12 * j);
            reversed = true;
          } else {
            prof *= 0.55;
          }
        }
        const height = b * f;
        project(x + nx * height, y0 + ny * height, P);
        const px = P[0];
        const py = P[1];
        projectDir(1, m, D);
        let len = k * 0.060 * Math.abs(prof);
        len = clamp(len, 1.5, 28);
        let dx = D[0];
        let dy = D[1];
        if (reversed) {
          dx = -dx;
          dy = -dy;
        }
        ctx.globalAlpha = 0.62;
        drawArrow(px, py, px + dx * len, py + dy * len, reversed ? RED : INK, 0.8, 2.5);
      }
    }

    if (wide && show.labels && !show.pressure && flow.separated <= 0.5) {
      const x = 0.3;
      const y = flow.surfU(x) + flow.boundary(x) + 0.10;
      project(x, y, P);
      const bx = clamp(P[0], 8, Math.max(8, W * 0.72 - 224));
      const by = clamp(P[1] - 8, 64, H - 20);
      label('boundary layer, drawn thicker', bx, by, SOFT, 11);
    }
    ctx.globalAlpha = 1;
  }

  function drawSection(flow, S) {
    const ol = flow.outline;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    ctx.beginPath();
    for (let i = 0; i < 161; i++) {
      project(ol[i * 2], ol[i * 2 + 1], P);
      const x = P[0];
      const y = P[1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = PAPER;
    ctx.globalAlpha = 1;
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = INK;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    for (let c = minX - maxY; c <= maxX - minY; c += 7) {
      ctx.moveTo(c + minY, minY);
      ctx.lineTo(c + maxY, maxY);
    }
    ctx.stroke();
    ctx.restore();

    ctx.beginPath();
    for (let i = 0; i < 161; i++) {
      project(ol[i * 2], ol[i * 2 + 1], P);
      if (i === 0) ctx.moveTo(P[0], P[1]);
      else ctx.lineTo(P[0], P[1]);
    }
    ctx.closePath();
    ctx.strokeStyle = INK;
    ctx.globalAlpha = 1;
    ctx.lineWidth = 2;
    ctx.stroke();

    if (S.flap > 0.03) {
      ctx.beginPath();
      for (let i = 0; i < CUTS.length; i++) {
        const x = CUTS[i];
        project(x, flow.surfL(x), P);
        ctx.moveTo(P[0], P[1]);
        project(x, flow.surfU(x), P);
        ctx.lineTo(P[0], P[1]);
      }
      ctx.strokeStyle = INK;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.setLineDash([9, 4, 2, 4]);
    ctx.beginPath();
    project(-0.12, 0, P);
    ctx.moveTo(P[0], P[1]);
    project(1.12, 0, P);
    ctx.lineTo(P[0], P[1]);
    ctx.strokeStyle = INK;
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  function pressureSet(flow, count, table, surf, upper, envColor, sX, sY, tX, tY) {
    for (let i = 0; i < count; i++) {
      const x = (i + 0.5) / count;
      const cp = cpAt(table, x);
      const y = surf(x);
      const h = 0.002;
      const xa = Math.max(0, x - h);
      const xb = Math.min(1, x + h);
      const m = (surf(xb) - surf(xa)) / (xb - xa);
      let nx;
      let ny;
      if (upper) {
        nx = -m;
        ny = 1;
      } else {
        nx = m;
        ny = -1;
      }
      const nl = Math.hypot(nx, ny) || 1;
      nx /= nl;
      ny /= nl;
      projectDir(nx, ny, D);
      project(x, y, P);
      const sx = P[0];
      const sy = P[1];
      const len = Math.min(Math.abs(cp) * 0.16, 0.42) * k;
      sX[i] = sx;
      sY[i] = sy;
      tX[i] = sx + D[0] * len;
      tY[i] = sy + D[1] * len;
    }
    ctx.beginPath();
    ctx.moveTo(tX[0], tY[0]);
    for (let i = 1; i < count; i++) ctx.lineTo(tX[i], tY[i]);
    ctx.strokeStyle = envColor;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 1;
    ctx.stroke();
    for (let i = 0; i < count; i++) {
      const len = Math.hypot(tX[i] - sX[i], tY[i] - sY[i]);
      if (len < 1) continue;
      const x = (i + 0.5) / count;
      const cp = cpAt(table, x);
      ctx.globalAlpha = 0.9;
      if (cp < 0) {
        drawArrow(sX[i], sY[i], tX[i], tY[i], VIOLET, 1.2, 4);
      } else {
        drawArrow(tX[i], tY[i], sX[i], sY[i], SLATE, 1.2, 4);
      }
    }
  }

  function drawPressureArrows(flow) {
    pressureSet(flow, 14, flow.cpU, flow.surfU, true, VIOLET, uSX, uSY, uTX, uTY);
    pressureSet(flow, 10, flow.cpL, flow.surfL, false, SLATE, lSX, lSY, lTX, lTY);
    ctx.globalAlpha = 1;
  }

  function drawAngles(S, flow, show) {
    project(0, 0, P);
    const nx = P[0];
    const ny = P[1];
    project(0.27, 0, P);
    const qxPos = P[0];
    const qyPos = P[1];
    const L = Math.min(k * 0.42, 150);
    let leX = nx;
    let leY = ny;
    downDrawn = false;

    if (targetDeg !== null && Math.abs(targetDeg - latestAlphaDeg) > 0.05) {
      const a = targetDeg * Math.PI / 180;
      ctx.beginPath();
      projectAngle(-0.45, 0, a, P);
      ctx.moveTo(P[0], P[1]);
      projectAngle(1.12, 0, a, P);
      ctx.lineTo(P[0], P[1]);
      ctx.strokeStyle = RED;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }

    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(nx - L, ny);
    ctx.lineTo(nx + k * 0.05, ny);
    ctx.strokeStyle = SOFT;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);
    drawArrow(nx - L + 6, ny, nx - L + 34, ny, SOFT, 1, 4);
    if (show.labels) {
      const alphaText = 'α ' + (S.alpha * 180 / Math.PI).toFixed(1) + '°';
      const alphaLeft = leX - 26 - alphaText.length * 7.3;
      const airY = alphaLeft < 80 ? ny + 40 : ny + 24;
      label('oncoming air', 14, airY, SOFT, 11);
    }

    ctx.setLineDash([8, 4, 2, 4]);
    ctx.beginPath();
    project(-0.45, 0, P);
    ctx.moveTo(P[0], P[1]);
    project(-0.12, 0, P);
    ctx.lineTo(P[0], P[1]);
    ctx.strokeStyle = SOFT;
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);
    project(-0.12, 0, P);
    leX = P[0];
    leY = P[1];

    const alpha = S.alpha;
    if (Math.abs(alpha) > 0.0005) {
      const r = Math.min(38, k * 0.11);
      const col = alpha > (S.alphaCrit || 0) ? RED : INK;
      ctx.beginPath();
      ctx.arc(nx, ny, r, Math.PI, Math.PI + alpha, alpha < 0);
      ctx.strokeStyle = col;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      const lx = leX - 26;
      const ly = leY - 12;
      if (sepLabelOn) {
        const box = { x0: lx - 62, x1: lx + 4, y0: ly - 12, y1: ly + 3 };
        const sbox = { x0: sepLabelX - 46, x1: sepLabelX + 46, y0: sepLabelY - 11, y1: sepLabelY + 3 };
        if (box.x1 > sbox.x0 && box.x0 < sbox.x1 && box.y1 > sbox.y0 && box.y0 < sbox.y1) {
          sepLabelX = box.x1 + 14 + 46;
        }
      }
      if (show.forces && sepLabelOn) {
        const liftLen = Math.max(0, S.CL) * 0.30 * k;
        const liftBox = { x0: qxPos - 6, x1: qxPos + 40, y0: Math.min(qyPos - liftLen, qyPos) - 12, y1: qyPos + 4 };
        const sbox = { x0: sepLabelX - 46, x1: sepLabelX + 46, y0: sepLabelY - 11, y1: sepLabelY + 3 };
        if (liftBox.x1 > sbox.x0 && liftBox.x0 < sbox.x1 && liftBox.y1 > sbox.y0 && liftBox.y0 < sbox.y1) {
          sepLabelX = qxPos + 14 + 46;
        }
      }
      const alphaText = 'α ' + (alpha * 180 / Math.PI).toFixed(1) + '°';
      const alphaX = Math.max(6 + alphaText.length * 7.3, lx);
      label(alphaText, alphaX, ly, col, 12, 'right');
    }

    if (show.forces) {
      const px = qxPos;
      const py = qyPos;
      const liftLen = Math.max(0, S.CL) * 0.30 * k;
      if (liftLen > 2) {
        drawArrow(px, py, px, py - liftLen, LIFT, 2.2, 6);
        if (show.labels) {
          label('lift', px + 8, Math.max(14, py - liftLen - 4), LIFT, 11);
        }
      }
      const dragLen = Math.max(0, S.CD) * 1.6 * k;
      if (dragLen > 2) {
        drawArrow(px, py, px + dragLen, py, RED, 1.6, 4);
        if (show.labels) {
          const right = wide ? W * 0.72 - 40 : W - 40;
          label('drag', Math.min(right, px + dragLen + 6), py + 14, RED, 11);
        }
      }
    }

    if (S.CL > 0.3 && flow.separated < 0.05) {
      project(1.08, 0.02, P);
      const sx = P[0];
      const sy = P[1];
      const avail = wide ? Math.max(30, W * 0.71 - sx) : Math.max(30, W - 20 - sx);
      const len = Math.min(k * 0.24, avail);
      if (len > 18) {
        const ex = sx + len;
        const ey = sy + len * 0.55;
        const qx = sx + len * 0.55;
        const qy = sy - len * 0.08;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(qx, qy, ex, ey);
        ctx.strokeStyle = SOFT;
        ctx.globalAlpha = 0.8;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        arrowHead(ex, ey, ex - qx, ey - qy, 5, SOFT);
        downTipX = ex;
        downTipY = ey;
        downDrawn = true;
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawDownLabel(show) {
    if (!show.labels || !downDrawn) return;
    const chartLeft = W * 0.735 - 12;
    let x;
    let y;
    let align;
    if (downTipX + 40 > chartLeft) {
      align = 'right';
      x = chartLeft - 10;
      y = Math.min(H - 12, downTipY + 34);
    } else {
      align = 'right';
      x = Math.min(W - 12, downTipX + 40);
      y = Math.min(H - 12, downTipY + 16);
    }
    label('air turned downwards', x, y, SOFT, 11, align);
  }

  function chartScale(flow, rdt) {
    let minCp = 0;
    for (let i = 0; i < NX; i++) {
      const u = flow.cpU[i];
      const l = flow.cpL[i];
      if (u < minCp) minCp = u;
      if (l < minCp) minCp = l;
    }
    const target = Math.max(0.4, -minCp * 1.06);
    const a = rdt > 0 ? 1 - Math.exp(-rdt / 0.3) : 1;
    cpTop += (target - cpTop) * a;
    return cpTop;
  }

  function drawChart(flow, show, rdt) {
    const x0 = W * 0.735;
    const w = W * 0.235;
    const titleY = Math.max(20, H * 0.10);
    const top = H * 0.20;
    const bottom = H * 0.70;
    const h = bottom - top;
    const topCp = chartScale(flow, rdt);
    const botCp = 1.1;
    const span = topCp + botCp;
    const zero = top + topCp / span * h;
    const yOf = (cp) => top + (topCp + cp) / span * h;
    const bgY = titleY - 16;
    ctx.fillStyle = PAPER;
    ctx.fillRect(x0 - 12, bgY, w + 24, Math.max(0, bottom + 52 - bgY));

    ctx.strokeStyle = SOFT;
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x0, top);
    ctx.lineTo(x0, bottom);
    ctx.lineTo(x0 + w, bottom);
    ctx.stroke();
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(x0, zero);
    ctx.lineTo(x0 + w, zero);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    for (let i = 0; i < NX; i++) {
      const x = x0 + XS[i] * w;
      const y = yOf(flow.cpU[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let i = NX - 1; i >= 0; i--) {
      const x = x0 + XS[i] * w;
      const y = yOf(flow.cpL[i]);
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = LIFT;
    ctx.globalAlpha = 0.08;
    ctx.fill();

    ctx.beginPath();
    for (let i = 0; i < NX; i++) {
      const x = x0 + XS[i] * w;
      const y = yOf(flow.cpU[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = VIOLET;
    ctx.globalAlpha = 0.95;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.beginPath();
    for (let i = 0; i < NX; i++) {
      const x = x0 + XS[i] * w;
      const y = yOf(flow.cpL[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = SLATE;
    ctx.stroke();

    if (flow.separated > 0.02) {
      const tx = x0 + flow.xs * w;
      ctx.beginPath();
      ctx.moveTo(tx, zero - 5);
      ctx.lineTo(tx, zero + 5);
      ctx.strokeStyle = RED;
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      const uy = yOf(cpAt(flow.cpU, flow.xs));
      ctx.beginPath();
      ctx.arc(tx, uy, 2.5, 0, TAU);
      ctx.fillStyle = RED;
      ctx.fill();
    }

    if (show.labels) {
      label('pressure along the chord', x0, titleY, INK, 11);
      label('the area is the lift', x0, bottom + 34, SOFT, 11);
      let peakI = 0;
      for (let i = 1; i < NX; i++) {
        if (flow.cpU[i] < flow.cpU[peakI]) peakI = i;
      }
      const peakX = x0 + XS[peakI] * w;
      const peakY = yOf(flow.cpU[peakI]);
      label('above', Math.min(peakX + 8, x0 + w - 30), Math.max(top + 12, peakY - 6), VIOLET, 11);
      const belowI = Math.min(NX - 1, Math.round(0.6 * (NX - 1)));
      const belowX = x0 + XS[belowI] * w;
      const belowY = yOf(flow.cpL[belowI]);
      label('below', Math.min(belowX, x0 + w - 30), Math.min(bottom - 6, belowY - 6), SLATE, 11);
      label('nose', x0, bottom + 16, SOFT, 10);
      label('tail', x0 + w, bottom + 16, SOFT, 10, 'right');
    }
    ctx.globalAlpha = 1;
  }

  function drawCrosshair() {
    ctx.strokeStyle = INK;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(pointer.x, pointer.y, 7, 0, TAU);
    ctx.moveTo(pointer.x - 11, pointer.y);
    ctx.lineTo(pointer.x - 4, pointer.y);
    ctx.moveTo(pointer.x + 4, pointer.y);
    ctx.lineTo(pointer.x + 11, pointer.y);
    ctx.moveTo(pointer.x, pointer.y - 11);
    ctx.lineTo(pointer.x, pointer.y - 4);
    ctx.moveTo(pointer.x, pointer.y + 4);
    ctx.lineTo(pointer.x, pointer.y + 11);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function computePressure(flow) {
    let o = 0;
    for (let iy = 0; iy < PH; iy++) {
      const py = (iy + 0.5) * H / PH;
      for (let ix = 0; ix < PW; ix++) {
        const px = (ix + 0.5) * W / PW;
        unproject(px, py, U);
        flow.sample(U[0], U[1], pressureSample);
        if (pressureSample.inside) {
          pressureData[o] = 0;
          pressureData[o + 1] = 0;
          pressureData[o + 2] = 0;
          pressureData[o + 3] = 0;
          o += 4;
          continue;
        }
        const cp = pressureSample.cp;
        let a;
        if (cp < 0) {
          const t = Math.min(-cp / 1.6, 1);
          pressureData[o] = 122;
          pressureData[o + 1] = 79;
          pressureData[o + 2] = 192;
          a = Math.round(255 * 0.55 * t);
        } else {
          const t = Math.min(cp, 1);
          pressureData[o] = 92;
          pressureData[o + 1] = 102;
          pressureData[o + 2] = 114;
          a = Math.round(255 * 0.5 * t);
        }
        pressureData[o + 3] = a;
        o += 4;
      }
    }
    pctx.putImageData(pressureImage, 0, 0);
  }

  function setRead(text) {
    if (readEl && text !== lastRead) {
      lastRead = text;
      readEl.textContent = text;
    }
  }

  function updateRead(S, flow) {
    if (!readEl) return;
    if (!pointer.active && !readDirty) return;
    let text;
    if (pointer.active && pointer.air) {
      unproject(pointer.x, pointer.y, U);
      flow.sample(U[0], U[1], sampleOut);
      if (sampleOut.inside) {
        text = 'inside the wing';
      } else if (sampleOut.dead > 0) {
        text = 'slow, reversed flow';
      } else {
        const kpa = sampleOut.cp * (S.qbar || 0) / 1000;
        const abs = Math.abs(kpa).toFixed(1);
        text = sampleOut.speed.toFixed(2) + ' × airspeed, pressure ' + abs +
          ' kPa ' + (kpa >= 0 ? 'above ambient' : 'below ambient');
      }
    } else if (flow.separated > 0.5) {
      text = 'The flow has left the surface at ' + Math.round(flow.xs * 100) +
        '% of the chord. Lift is falling and drag is rising.';
    } else {
      text = 'Above the wing the air is faster and its pressure lower. It reaches the trailing edge first.';
    }
    setRead(text);
    readDirty = false;
  }

  function nearWing(px, py) {
    if (!outline) return false;
    unproject(px, py, U);
    const X = U[0];
    const Y = U[1];
    let best = Infinity;
    for (let i = 0; i < 161; i++) {
      const j = i * 2;
      const x1 = outline[j];
      const y1 = outline[j + 1];
      const n = (i + 1) % 161;
      const x2 = outline[n * 2];
      const y2 = outline[n * 2 + 1];
      const dx = x2 - x1;
      const dy = y2 - y1;
      const l2 = dx * dx + dy * dy;
      let t = l2 > 1e-12 ? ((X - x1) * dx + (Y - y1) * dy) / l2 : 0;
      t = clamp(t, 0, 1);
      const ex = X - (x1 + dx * t);
      const ey = Y - (y1 + dy * t);
      const d2 = ex * ex + ey * ey;
      if (d2 < best) best = d2;
      if (best <= 0.0001) return true;
    }
    return best <= 0.0144;
  }

  function setCursor() {
    canvas.style.cursor = (dragging || pointer.overWing) ? 'ns-resize' : 'crosshair';
  }

  function pointerPosition(e) {
    const r = canvas.getBoundingClientRect();
    pointer.x = e.clientX - r.left;
    pointer.y = e.clientY - r.top;
    pointer.active = true;
    pointer.air = !(wide && pointer.x > W * 0.72 && pointer.y > H * 0.08 && pointer.y < H * 0.88);
    readDirty = true;
  }

  function onMove(e) {
    pointerPosition(e);
    if (dragging) {
      if (e.pointerId !== dragId) return;
      const target = clamp(dragStartAngle - (e.clientY - dragStartY) * 0.16, -6, 26);
      if (target !== targetDeg) {
        targetDeg = target;
        if (api && api.onAlpha) api.onAlpha(target);
      }
      if (e.cancelable) e.preventDefault();
      return;
    }
    pointer.overWing = pointer.air && nearWing(pointer.x, pointer.y);
    setCursor();
  }

  function onDown(e) {
    pointerPosition(e);
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pointer.overWing = pointer.air && nearWing(pointer.x, pointer.y);
    if (pointer.overWing) {
      dragging = true;
      dragId = e.pointerId;
      dragStartY = e.clientY;
      dragStartAngle = targetDeg !== null ? targetDeg : latestAlphaDeg;
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch (_) {}
      if (e.cancelable) e.preventDefault();
    }
    setCursor();
  }

  function onUp(e) {
    if (dragging && e.pointerId === dragId) {
      dragging = false;
      dragId = -1;
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch (_) {}
      pointerPosition(e);
      pointer.overWing = pointer.air && nearWing(pointer.x, pointer.y);
    }
    readDirty = true;
    setCursor();
  }

  function onCancel(e) {
    if (dragging && e.pointerId === dragId) {
      dragging = false;
      dragId = -1;
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch (_) {}
    }
    readDirty = true;
    setCursor();
  }

  function onLeave() {
    if (!dragging) {
      pointer.active = false;
      pointer.overWing = false;
      readDirty = true;
      canvas.style.cursor = 'crosshair';
    }
  }

  function label(str, x, y, color, size, align, alpha) {
    if (color === undefined) color = INK;
    if (size === undefined) size = 11;
    if (align === undefined) align = 'left';
    if (alpha === undefined) alpha = 1;
    const old = ctx.globalAlpha;
    ctx.globalAlpha = old * alpha;
    ctx.font = size + 'px "Geist Mono", monospace';
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.lineWidth = 3;
    ctx.strokeStyle = PAPER;
    ctx.lineJoin = 'round';
    ctx.strokeText(str, x, y);
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
    ctx.globalAlpha = old;
  }

  function arrowHead(x, y, dx, dy, size, color) {
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const bx = x - ux * size;
    const by = y - uy * size;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(bx + nx * size * 0.45, by + ny * size * 0.45);
    ctx.lineTo(bx - nx * size * 0.45, by - ny * size * 0.45);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  function drawArrow(x0, y0, x1, y1, color, width, head) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 0.5) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    arrowHead(x1, y1, dx, dy, head || 5, color);
  }

  function update(S) {
    if (!W || !H || canvas.clientWidth === 0 || canvas.clientHeight === 0) return;
    const flow = S.flow;
    if (!flow || !flow.lines || !flow.outline) return;
    const rdt = S.rdt || 0;
    if (!record && skipDraw && !dragging && !pointer.active) {
      skipDt += S.dt;
      skipRdt += rdt;
      return;
    }
    const sdt = S.dt + skipDt;
    const srdt = rdt + skipRdt;
    skipDt = 0;
    skipRdt = 0;
    const t0 = performance.now();
    activeLines = flow.lines;
    outline = flow.outline;
    latestAlphaDeg = S.alpha * 180 / Math.PI;
    ca = Math.cos(S.alpha);
    sa = Math.sin(S.alpha);
    const show = S.show;

    const target = show.pressure ? 1 : 0;
    if (pressureFade < target) pressureFade = Math.min(target, pressureFade + srdt / 0.3);
    else pressureFade = Math.max(target, pressureFade - srdt / 0.3);

    if (flow.version !== lastFlowVersion) {
      lastFlowVersion = flow.version;
      buildTimeTables();
      readDirty = true;
    }
    const now = performance.now();
    if (show.pressure && pressureFade > 0 &&
      (flow.version !== lastPressureVersion || pressureDirty) &&
      now - lastPressureTime >= 50) {
      computePressure(flow);
      lastPressureVersion = flow.version;
      lastPressureTime = now;
      pressureDirty = false;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, W, H);

    if (pressureFade > 0.001) {
      ctx.globalAlpha = pressureFade;
      ctx.drawImage(pressureCanvas, 0, 0, W, H);
      ctx.globalAlpha = 1;
    }
    if (show.airflow) {
      drawStreamlines(flow);
      const savedDt = S.dt;
      S.dt = sdt;
      drawParticles(S);
      S.dt = savedDt;
    }
    drawDeadAir(flow, S, show);
    drawBoundary(flow, S, show);
    drawSection(flow, S);
    if (show.pressure) drawPressureArrows(flow);
    drawAngles(S, flow, show);
    if (wide && show.pressure) drawChart(flow, show, rdt);
    drawDownLabel(show);
    if (pointer.active && pointer.air) drawCrosshair();
    updateRead(S, flow);
    drawAvg += (performance.now() - t0 - drawAvg) * 0.1;
    if (!record) {
      if (drawAvg > 5) skipDraw = true;
      else if (drawAvg < 3.5) skipDraw = false;
    }
  }

  canvas.style.touchAction = 'pan-x';
  canvas.style.cursor = 'crosshair';
  canvas.addEventListener('pointermove', onMove, { passive: false });
  canvas.addEventListener('pointerdown', onDown, { passive: false });
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('pointerleave', onLeave);
  resize();

  return { resize, update };
}
