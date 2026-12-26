const REST = 0.15;
const PRESS = 0.12;
const DRAG_HOLD = 0.10;
const DRAG_SETTLE = 0.08;

export const DURATION = 45;
export const START_T = 20.5;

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
  const forces = need('forces');
  const pressure = need('pressure');
  const section = need('section');
  const labels = need('labels');
  const orbit = need('orbit');
  const cruise = need('cruise');
  const recovery = need('recovery');
  const throttle = need('throttle');
  const timeline = need('timeline');
  const sec = need('sec');

  const segments = [];
  const clicks = [];
  const beats = [];
  let time = 0;
  let pos = { x: 1240, y: 640 };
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

  function until(T) {
    if (T < time - 1e-9) throw new Error(`until: time ${time.toFixed(3)} already passed ${T}`);
    if (T > time + 1e-9) {
      const t0 = time;
      const from = { ...pos };
      segments.push({ start: t0, end: T, at: () => ({ x: from.x, y: from.y, down: false }) });
    }
    time = T;
  }

  const stagePoint = { x: stage.cx + 160, y: stage.cy + 120 };
  const orbit1End = { x: stagePoint.x - 260, y: stagePoint.y - 18 };
  const aside = { x: stage.x + stage.w - 140, y: stage.y + stage.h - 90 };
  const empty = { x: stage.x + 40, y: stage.y + 60 };
  const timelineY = timeline.cy;
  const timelineX = (t) => timeline.x + 8 + (t / 176) * (timeline.w - 16);
  const throttleX = (v) => throttle.x + 7 + (v / 100) * (throttle.w - 14);
  const throttleY = throttle.cy;
  const secAbove = { x: sec.x + 0.40 * sec.w, y: sec.y + 0.22 * sec.h };
  const secBelow = { x: sec.x + 0.52 * sec.w, y: sec.y + 0.80 * sec.h };

  until(1.6);
  to(forces.cx, forces.cy, 0.85);
  until(2.45);
  click();
  beats.push({ t: 2.6, name: 'forces' });

  until(2.72);
  to(stagePoint.x, stagePoint.y, 0.8);
  until(4.4);
  drag(orbit1End.x, orbit1End.y, 2.4);
  beats.push({ t: 4.4, name: 'orbit' });

  until(7.13);
  to(aside.x, aside.y, 0.8);
  until(10.0);
  beats.push({ t: 10.0, name: 'lift-off' });

  to(cruise.cx, cruise.cy, 0.8);
  until(11.45);
  click();
  beats.push({ t: 11.6, name: 'cruise' });

  until(11.72);
  to(orbit1End.x, orbit1End.y, 0.8);
  until(13.6);
  drag(orbit1End.x + 200, orbit1End.y + 30, 1.6);

  until(15.53);
  to(pressure.cx, pressure.cy, 0.45);
  until(16.05);
  click();
  beats.push({ t: 16.2, name: 'pressure' });

  until(18.32);
  to(section.cx, section.cy, 0.45);
  until(18.85);
  click();
  beats.push({ t: 19.0, name: 'section' });

  until(20.2);
  to(secAbove.x, secAbove.y, 0.6);
  wait(0.9);
  to(secBelow.x, secBelow.y, 1.2);
  wait(0.7);

  until(24.2);
  go(throttleX(71), throttleY);
  drag(throttleX(100), throttleY, 1.1);
  until(27.4);
  beats.push({ t: 24.2, name: 'throttle' });

  to(timelineX(74), timelineY, 0.8);
  drag(timelineX(130.6), timelineY, 2.0);
  beats.push({ t: 27.4, name: 'scrub' });

  until(30.53);
  to(empty.x, empty.y, 0.8);
  until(34.0);
  beats.push({ t: 34.0, name: 'stall' });

  until(37.8);
  to(recovery.cx, recovery.cy, 0.45);
  until(38.25);
  click();
  beats.push({ t: 38.4, name: 'recovery' });

  until(38.52);
  to(timelineX(149), timelineY, 0.8);
  until(41.45);
  drag(timelineX(165), timelineY, 1.5);
  beats.push({ t: 43.2, name: 'level' });

  until(43.28);
  to(orbit.cx, orbit.cy, 0.45);
  until(43.85);
  click();

  until(45.0);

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

  return { duration, cursor, clicks, beats };
}
