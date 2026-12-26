// The script of the engine walkthrough film: pure data and maths, no browser.
const REST = 0.15;
const PRESS = 0.12;
const DRAG_HOLD = 0.10;
const DRAG_SETTLE = 0.08;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ease = (u) => u * u * u * (10 + u * (-15 + 6 * u));

function controlPoint(a, b, sign) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  if (d < 1) return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const bend = Math.min(24, d * 0.075) * sign;
  return { x: (a.x + b.x) / 2 + (-dy / d) * bend, y: (a.y + b.y) / 2 + (dx / d) * bend };
}

function bezier(a, c, b, u) {
  const v = 1 - u;
  return {
    x: v * v * a.x + 2 * v * u * c.x + u * u * b.x,
    y: v * v * a.y + 2 * v * u * c.y + u * u * b.y,
  };
}

export function buildWalkthrough(rects) {
  const need = (name) => {
    const r = rects && rects[name];
    if (!r) throw new Error(`buildWalkthrough: missing rect ${name}`);
    return r;
  };
  const stage = need('stage');
  const casing = need('casing');
  const labels = need('labels');
  const orbit = need('orbit');
  const next = need('next');
  const play = need('play');
  const slow200 = need('slow200');
  const slow60 = need('slow60');
  const slow12 = need('slow12');
  const pedal = need('pedal');
  const chart = need('chart');
  const rows = rects && rects.rows;
  if (!Array.isArray(rows) || rows.length < 3) throw new Error('buildWalkthrough: rects.rows must hold at least 3 row centres');

  const segments = [];
  const clicks = [];
  let time = 0;
  let pos = { x: 1500, y: 930 };
  const initial = { ...pos };
  let bendSign = 1;

  function wait(s) {
    const t0 = time;
    const from = { ...pos };
    segments.push({ start: t0, end: t0 + s, at: () => ({ x: from.x, y: from.y, down: false }) });
    time += s;
  }

  function to(x, y, s) {
    const t0 = time;
    const from = { ...pos };
    const target = { x, y };
    const ctrl = controlPoint(from, target, bendSign);
    bendSign = -bendSign;
    segments.push({
      start: t0,
      end: t0 + s,
      at: (t) => {
        const u = s <= 0 ? 1 : clamp01((t - t0) / s);
        const p = bezier(from, ctrl, target, ease(u));
        return { x: p.x, y: p.y, down: false };
      },
    });
    time += s;
    pos = { ...target };
  }

  function go(x, y) {
    const d = Math.hypot(x - pos.x, y - pos.y);
    if (d < 2) {
      pos = { x, y };
      return;
    }
    to(x, y, Math.min(1.35, Math.max(0.5, 0.42 + d / 1300)));
  }

  function click() {
    const t0 = time;
    const from = { ...pos };
    const pressAt = t0 + REST;
    const end = pressAt + PRESS;
    clicks.push(pressAt);
    segments.push({
      start: t0,
      end,
      at: (t) => ({ x: from.x, y: from.y, down: t >= pressAt && t < end }),
    });
    time = end;
  }

  function drag(x, y, s) {
    const t0 = time;
    const from = { ...pos };
    const target = { x, y };
    const ctrl = controlPoint(from, target, bendSign);
    bendSign = -bendSign;
    const pressAt = t0 + REST;
    const moveStart = pressAt + DRAG_HOLD;
    const moveEnd = moveStart + s;
    const end = moveEnd + DRAG_SETTLE;
    clicks.push(pressAt);
    segments.push({
      start: t0,
      end,
      at: (t) => {
        if (t < pressAt) return { x: from.x, y: from.y, down: false };
        if (t < moveStart) return { x: from.x, y: from.y, down: true };
        if (t < moveEnd) {
          const u = s <= 0 ? 1 : clamp01((t - moveStart) / s);
          const p = bezier(from, ctrl, target, ease(u));
          return { x: p.x, y: p.y, down: true };
        }
        if (t < end) return { x: target.x, y: target.y, down: true };
        return { x: target.x, y: target.y, down: false };
      },
    });
    time = end;
    pos = { ...target };
  }

  // 1. Drag the stage: +300, -420, +120 in x and 0, +10, -10 in y, so the net drag is zero.
  wait(1.6);
  const s0 = { x: stage.cx + 170, y: stage.cy - 40 };
  const s1 = { x: s0.x + 300, y: s0.y };
  const s2 = { x: s1.x - 420, y: s1.y + 10 };
  const s3 = { x: s2.x + 120, y: s2.y - 10 };
  to(s0.x, s0.y, 1.1);
  drag(s1.x, s1.y, 1.6);
  wait(0.3);
  drag(s2.x, s2.y, 2.0);
  drag(s3.x, s3.y, 0.9);

  // 2. Casing and labels off/on.
  go(casing.cx, casing.cy); click(); wait(1.3);
  go(casing.cx, casing.cy); click(); wait(0.6);
  go(labels.cx, labels.cy); click(); wait(1.0);
  go(labels.cx, labels.cy); click(); wait(0.5);

  // 3. Four strokes, then play.
  for (let i = 0; i < 4; i++) {
    go(next.cx, next.cy); click(); wait(2.1);
  }
  go(play.cx, play.cy); click(); wait(1.2);

  // 4-8. Slow motion and pedal sweeps.
  go(slow60.cx, slow60.cy); click(); wait(1.6);
  const pedalX = (v) => pedal.x + 8 + (v / 100) * (pedal.w - 16);
  const pedalY = pedal.cy;
  go(pedalX(18), pedalY);
  drag(pedalX(100), pedalY, 1.6);
  wait(5.0);
  go(slow12.cx, slow12.cy); click(); wait(2.6);
  go(pedalX(100), pedalY);
  drag(pedalX(30), pedalY, 0.8); wait(1.5);
  drag(pedalX(85), pedalY, 0.6); wait(1.6);
  drag(pedalX(12), pedalY, 0.8); wait(2.2);
  go(slow200.cx, slow200.cy); click(); wait(0.8);

  // 9. Chart sweep and row-3 label.
  const plot0 = chart.x + 64;
  const plot1 = chart.x + chart.w - 14;
  const chartX = (deg) => plot0 + (deg / 720) * (plot1 - plot0);
  const midY = (rows[1].cy + rows[2].cy) / 2;
  go(chartX(80), midY);
  drag(chartX(640), midY, 3.6);
  drag(chartX(380), midY, 1.4);
  wait(0.5);
  go(chart.x + 26, rows[2].cy); click(); wait(1.8);

  // 10. Orbit and settle.
  go(orbit.cx, orbit.cy); click(); wait(0.6);
  to(stage.cx + 420, stage.y + stage.h - 40, 0.9);
  wait(6.5);

  const final = { ...pos };
  const duration = time;

  function cursor(t) {
    if (!Number.isFinite(t) || t <= 0) return { ...initial, down: false };
    if (t >= duration) return { ...final, down: false };
    let lo = 0;
    let hi = segments.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (segments[mid].end <= t) lo = mid + 1;
      else hi = mid;
    }
    return segments[lo].at(t);
  }

  return { duration, cursor, clicks };
}
