const PHASE_NAMES = ['Takeoff', 'Climb', 'Cruise', 'Descent', 'Stall', 'Recovery'];
const FALLBACK = ['roll', 'climb', 'cruise', 'descent', 'stalled', 'level'];
const NBSP = '\u00a0';
const DEG = Math.PI / 180;
const KNOTS = 1.9438444924406046;
const FEET = 3.280839895013123;

const SUBS = {
  roll: {
    sub: 'take-off roll',
    text: 'Thrust is far greater than drag, so the aeroplane gathers speed. The wing meets the air almost level and lift is still small.'
  },
  rotate: {
    sub: 'rotation',
    text: 'The elevators push the tail down and the nose comes up. The angle of attack grows, and lift with it.'
  },
  airborne: {
    sub: 'lift-off',
    text: 'Lift now exceeds weight and the path curves upwards. With the wheels away, drag falls.'
  },
  accelerate: {
    sub: 'cleaning up',
    text: 'Speed does the work now, so the flaps can go in. Less curve in the wing means less drag.'
  },
  climb: {
    sub: 'steady climb',
    text: 'Thrust beats drag, and the surplus pushes the weight uphill. Lift is slightly less than weight: the engines carry the rest.'
  },
  cruise: {
    sub: 'steady cruise',
    text: 'Lift equals weight, thrust equals drag. The air up here is less than a third as dense, so the wing needs far more speed.'
  },
  descent: {
    sub: 'gliding down',
    text: 'The engines idle. Along the sloping path a small part of the weight pulls the aeroplane forwards and does the work of thrust.'
  },
  slowing: {
    sub: 'slowing down',
    text: 'Lift grows with the square of speed. As speed is lost, the wing needs an ever larger angle of attack to hold the same lift.'
  },
  buffet: {
    sub: 'near the limit',
    text: 'The air can barely follow the upper surface. Eddies shake the tail: the last warning before the stall.'
  },
  stalled: {
    sub: 'stalled',
    text: 'Beyond the critical angle the air breaks away from the wing. Lift drops, drag soars and the aeroplane sinks although its nose points up.'
  },
  unload: {
    sub: 'nose down',
    text: 'First lower the angle of attack. Only then can the air follow the wing again. Power alone would not do it.'
  },
  power: {
    sub: 'building speed',
    text: 'The flow is attached again. Thrust and the dive bring back speed, and speed brings back lift.'
  },
  pullout: {
    sub: 'pulling out',
    text: 'The nose comes up gently. For a few seconds lift is far greater than weight and bends the path back to level, still below the critical angle.'
  },
  level: {
    sub: 'level again',
    text: 'The path is level again. Lift equals weight, and thrust settles to match the drag. The stall has cost about 800 m of height.'
  }
};

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function setText(el, value) {
  if (el && el.textContent !== value) el.textContent = value;
}

function commas(value) {
  return Math.round(value).toLocaleString('en-US');
}

function setBar(el, value, fullScale) {
  if (!el) return;
  const amount = Number.isFinite(value) ? clamp(value / fullScale, 0, 1) : 0;
  const transform = 'scaleX(' + amount.toFixed(3) + ')';
  if (el.style.transform !== transform) el.style.transform = transform;
}

export function createPanels(doc = document) {
  const byId = (id) => doc.getElementById(id);
  const phaseEl = byId('phase');
  const numEl = byId('p-num');
  const nameEl = byId('p-name');
  const subEl = byId('p-sub');
  const textEl = byId('p-text');
  const modeEl = byId('p-mode');
  const listEl = byId('p-list');
  const buttons = listEl ? Array.from(listEl.querySelectorAll('button[data-phase]')) : [];

  const speedEl = byId('r-speed');
  const altEl = byId('r-alt');
  const alphaEl = byId('r-alpha');
  const pressEl = byId('r-press');
  const liftEl = byId('r-lift');
  const weightEl = byId('r-weight');
  const thrustEl = byId('r-thrust');
  const dragEl = byId('r-drag');
  const liftBar = byId('b-lift');
  const weightBar = byId('b-weight');
  const thrustBar = byId('b-thrust');
  const dragBar = byId('b-drag');

  let lastKey = '';
  let lastAlert = null;
  let readClock = 0;
  let readPending = true;

  function updatePhase(S) {
    const phase = Number.isFinite(S.phase)
      ? clamp(Math.round(S.phase), 0, PHASE_NAMES.length - 1)
      : 0;
    const fallback = FALLBACK[phase];
    const info = SUBS[S.sub] || SUBS[fallback];
    const manual = S.autopilot === false;
    const flying = manual || !!(S.manual && S.manual.any);
    const mode = flying ? 'you are flying' : 'on the flight plan';
    const alert = !!S.stalled;
    const key = phase + '|' + S.sub + '|' + info.sub + '|' + manual + '|' + mode + '|' + alert;

    if (alphaEl) {
      const hasRed = alphaEl.classList.contains('red');
      if (hasRed !== alert) alphaEl.classList.toggle('red', alert);
    }

    if (key === lastKey) return;
    lastKey = key;

    setText(numEl, String(phase + 1));
    setText(nameEl, PHASE_NAMES[phase]);
    setText(subEl, info.sub);
    setText(textEl, (manual ? 'The autopilot has let go. ' : '') + info.text);
    setText(modeEl, mode);

    if (phaseEl && lastAlert !== alert) {
      phaseEl.classList.toggle('alert', alert);
      lastAlert = alert;
    }

    for (const button of buttons) {
      const on = Number(button.dataset.phase) === phase;
      if (on) {
        if (button.dataset.on !== '1') button.dataset.on = '1';
        if (button.getAttribute('aria-current') !== 'step') {
          button.setAttribute('aria-current', 'step');
        }
        if (phaseEl) {
          phaseEl.style.setProperty('--c', button.style.getPropertyValue('--c'));
        }
      } else {
        if (button.hasAttribute('data-on')) button.removeAttribute('data-on');
        if (button.hasAttribute('aria-current')) button.removeAttribute('aria-current');
      }
    }
  }

  function updateReadings(S) {
    const knots = Math.round(S.V * KNOTS);
    const metresPerSecond = Math.round(S.V);
    const feet = Math.round(S.h * FEET);
    const altitude = Math.round(S.h);
    const alpha = S.alpha / DEG;
    const alphaText = Math.abs(alpha).toFixed(1);
    const alphaSign = alpha < 0 && alphaText !== '0.0' ? '-' : '+';

    setText(speedEl, knots + NBSP + 'kt' + NBSP + '·' + NBSP + metresPerSecond + NBSP + 'm/s');
    setText(altEl, commas(feet) + NBSP + 'ft' + NBSP + '·' + NBSP + commas(altitude) + NBSP + 'm');
    setText(alphaEl, alphaSign + alphaText + '°');
    setText(pressEl, Math.round(S.pressure / 100) + NBSP + 'hPa');
    setText(liftEl, Math.round(S.L / 1000) + NBSP + 'kN');
    setText(weightEl, Math.round(S.W / 1000) + NBSP + 'kN');
    setText(thrustEl, Math.round(S.T / 1000) + NBSP + 'kN');
    setText(dragEl, Math.round(S.D / 1000) + NBSP + 'kN');

    setBar(liftBar, S.L, 1000000);
    setBar(weightBar, S.W, 1000000);
    setBar(thrustBar, S.T, 250000);
    setBar(dragBar, S.D, 250000);
  }

  function update(S) {
    if (!S) return;
    updatePhase(S);

    const rdt = Number.isFinite(S.rdt) ? Math.max(0, S.rdt) : 0;
    readClock += rdt;
    if (readPending || readClock >= 0.1) {
      readPending = false;
      readClock = 0;
      updateReadings(S);
    }
  }

  return { update };
}
