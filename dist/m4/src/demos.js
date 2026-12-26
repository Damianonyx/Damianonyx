import { clamp, lerp, smooth } from './geo.js';

// Apply clamped simulation inputs.
function setInputs(C, rpm, gear, steer, susp, brake) {
  C.rpm = clamp(rpm, 750, 7200);
  C.gear = gear;
  C.steer = clamp(steer, -1, 1);
  C.susp = clamp(susp, -1, 1);
  C.brake = clamp(brake, 0, 1);
}

// Damped single bump used by the suspension demo.
function bumpPulse(v, d, amp, freq) {
  return amp * Math.sin(Math.PI * v / d) * Math.exp(-2.0 * v / d) * Math.sin(2 * Math.PI * freq * v / d);
}

// 12 s load: hard acceleration, brake to a standstill, short pause.
const load = {
  length: 12,
  run(t, C, S) {
    const u = t % 12;
    let rpm = 6800;
    let brake = 0;
    if (u >= 4.5) {
      const k = smooth(4.5, 5.0, u);
      rpm = lerp(6800, 750, k);
      brake = 0.85 * k;
    }
    setInputs(C, rpm, 2, 0, 0, brake);
  }
};

// 12 s engine: idle, rise, hold, fall, idle.
const engine = {
  length: 12,
  run(t, C, S) {
    const u = t % 12;
    let rpm = 750;
    if (u < 1.5) {
      rpm = 750;
    } else if (u < 6.5) {
      rpm = lerp(750, 6500, smooth(1.5, 6.5, u));
    } else if (u < 8.5) {
      rpm = 6500;
    } else if (u < 10.5) {
      rpm = lerp(6500, 900, smooth(8.5, 10.5, u));
    } else {
      rpm = 900;
    }
    setInputs(C, rpm, 'N', 0, 0, 0);
  }
};

// 30 s gears: step through 1..8 at 4300 rpm, then brake back to 1.
const gears = {
  length: 30,
  run(t, C, S) {
    const u = t % 30;
    let gear = 1;
    if (u < 20.8) {
      gear = Math.min(8, Math.floor(u / 2.6) + 1);
    }
    let brake = 0;
    if (u >= 20.8) {
      const ramp = smooth(20.8, 21.2, u);
      const speed = smooth(0, 3, S.speedKmh);
      brake = 0.5 * ramp * speed;
    }
    setInputs(C, 4300, gear, 0, 0, brake);
  }
};

// 6.4 s bump: slow sine bounce, then two damped quick bumps.
const bump = {
  length: 6.4,
  run(t, C, S) {
    const u = t % 6.4;
    let susp = 0;
    if (u < 1.6) {
      susp = 0.8 * Math.sin(2 * Math.PI * u / 1.6);
    } else if (u < 4.0) {
      susp = bumpPulse(u - 1.6, 2.4, 0.8, 3);
    } else {
      susp = bumpPulse(u - 4.0, 2.4, 0.8, 3);
    }
    setInputs(C, 750, 'P', 0, susp, 0);
  }
};

// 11 s brake: accelerate at 6500 rpm, full brake, release.
const brake = {
  length: 11,
  run(t, C, S) {
    const u = t % 11;
    let b = 0;
    if (u >= 6.5) {
      b = smooth(6.5, 6.6, u) * (1 - smooth(9.4, 9.5, u));
    }
    setInputs(C, 6500, 4, 0, 0, b);
  }
};

// 8 s steer: lock-to-lock sine with short holds at both ends.
const steer = {
  length: 8,
  run(t, C, S) {
    const u = t % 8;
    let s = -1;
    if (u < 0.8) {
      s = -1;
    } else if (u < 3.2) {
      s = -Math.cos(Math.PI * (u - 0.8) / 2.4);
    } else if (u < 4.0) {
      s = 1;
    } else if (u < 6.4) {
      s = Math.cos(Math.PI * (u - 4.0) / 2.4);
    } else {
      s = -1;
    }
    setInputs(C, 1100, 1, s, 0, 0);
  }
};

// 14 s cabin: gentle steering, gear up 1..4, then brake.
const cabin = {
  length: 14,
  run(t, C, S) {
    const u = t % 14;
    let gear = 1;
    let rpm = 2500;
    if (u < 3) {
      gear = 1;
      rpm = 2500;
    } else if (u < 6) {
      gear = 2;
      rpm = lerp(2500, 3500, smooth(3, 3.5, u));
    } else if (u < 9) {
      gear = 3;
      rpm = lerp(3500, 4500, smooth(6, 6.5, u));
    } else {
      gear = 4;
      rpm = lerp(4500, 5500, smooth(9, 9.5, u));
    }
    let b = 0;
    if (u >= 12) {
      b = 0.5 * smooth(12, 12.3, u);
    }
    const s = 0.35 * Math.sin(2 * Math.PI * u / 7);
    setInputs(C, rpm, gear, s, 0, b);
  }
};

// 10 s air: steady cruise in 6th.
const air = {
  length: 10,
  run(t, C, S) {
    setInputs(C, 5200, 6, 0, 0, 0);
  }
};

export const DEMOS = { load, engine, gears, bump, brake, steer, cabin, air };

export function restControls(C) {
  C.gear = 'P';
  C.rpm = 750;
  C.steer = 0;
  C.susp = 0;
  C.brake = 0;
}
