import * as THREE from 'three';
import { clamp, lerp, smooth, pchip } from './geo.js';

const ENGINE_IDS = ['crankshaft', 'pistons', 'engine-block', 'sump', 'cylinder-head', 'valvetrain', 'cam-cover', 'turbochargers'];
const DRIVETRAIN_IDS = ['pistons', 'crankshaft', 'torque-converter', 'gear-train', 'gearbox-casing', 'propshaft', 'differential', 'half-shafts'];
const GEARBOX_IDS = ['torque-converter', 'gear-train'];
const STEP = 2 * Math.PI / 3;

// Almost linear with soft, C1-continuous ends.
function softLinear(u, a) {
  u = clamp(u, 0, 1);
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  if (u < a) {
    const v = u / a;
    return a * v * v * (2 - v);
  }
  if (u > 1 - a) {
    const v = (1 - u) / a;
    return 1 - a * v * v * (2 - v);
  }
  return u;
}

export function createFilm(ctx) {
  const { state, sim, stage, assembly } = ctx;

  const captions = [
    { from: 0.6, to: 6.0, no: 1, title: 'BMW M4 Competition', text: '4,794 mm long, 375 kW, rear-wheel drive' },
    { from: 7.0, to: 14.8, no: 2, title: 'Taken apart', text: 'Every part leaves along its own assembly axis' },
    { from: 19.5, to: 22.1, no: 3, title: 'Two turbochargers', text: 'Exhaust gas spins them, and they press fresh air into the engine' },
    { from: 22.7, to: 26.3, no: 4, title: 'Combustion becomes rotation', text: 'Firing order 1-5-3-6-2-4, shown 40 times slower' },
    { from: 27.0, to: 30.0, no: 5, title: 'Four planetary gearsets, eight gears', text: 'Clutches and brakes choose which ratio is driven' },
    { from: 30.5, to: 33.3, no: 6, title: 'Final drive 3.154 : 1', text: 'The differential turns the power through 90 degrees' },
    { from: 35.2, to: 40.7, no: 7, title: 'And back together', text: 'Twelve stages, from bare chassis to complete car' },
    { from: 42.6, to: 45.2, no: 8, title: 'The engineering behind a BMW M4', text: 'Every shape and sound here is made in code' }
  ];

  let K = null;
  const camTarget = new THREE.Vector3();
  let camAz = 0, camEl = 0, camDist = 1;
  const placeOpts = { target: camTarget, az: 0, el: 0, dist: 1 };
  const sparkOpts = { gain: 0, pan: 0 };

  let engineOn = false;
  let focusMode = 0;
  let lastCaption = -1;
  let lastCaptionK = -1;
  let lastGear = null;
  let lastRawCrank = 0;
  let crankAngle = 0;

  function setEngine(on) {
    if (on === engineOn) return;
    engineOn = on;
    if (on) sim.start(); else sim.stop();
  }

  function setFocusMode(mode) {
    if (mode === focusMode) return;
    focusMode = mode;
    if (mode === 1) {
      ctx.focus(ENGINE_IDS, { xray: ['engine-block', 'cylinder-head', 'cam-cover', 'sump'], ghost: 0.16 });
    } else if (mode === 2) {
      ctx.focus(DRIVETRAIN_IDS, { xray: ['gearbox-casing'], ghost: 0.16 });
    } else {
      ctx.focus(null);
    }
  }

  function evaluateCamera(t) {
    t = clamp(t, 0, 45);
    camTarget.set(
      K.fx(t),
      K.fy(t),
      K.fz(t)
    );
    camAz = K.faz(t);
    camEl = K.fel(t);
    camDist = Math.exp(K.flogD(t));
  }

  function start() {
    sim.stop();
    engineOn = false;

    const C = sim.C;
    C.gear = 'P'; C.rpm = 750; C.steer = 0; C.susp = 0; C.brake = 0;

    state.p = 1; state.spread = 0; state.iso = 0;
    state.labels = false; state.power = false; state.air = 0;
    state.heat = false; state.dims = 0; state.axes = 0;

    focusMode = 0;
    ctx.focus(null);
    ctx.caption(null);
    lastCaption = -1;
    lastGear = null;
    lastRawCrank = sim.S ? sim.S.crank : 0;
    crankAngle = lastRawCrank;

    // Measure bounds in the pose in which they are shown, then restore the fitted pose.
    const allIds = assembly.list.map(e => e.id);
    const measure = (ids, p) => {
      assembly.setPose(p, 0, 0);
      const b = new THREE.Box3(); assembly.bounds(ids, b);
      return b;
    };
    const explodedBox = measure(allIds, 0);
    const engineBox = measure(ENGINE_IDS, 2 / 12);
    const pistonBox = measure(['pistons', 'crankshaft'], 2 / 12);
    const turboBox = measure(['turbochargers'], 2 / 12);
    const gearBox = measure(GEARBOX_IDS, 3 / 12);
    const drivetrainBox = measure(DRIVETRAIN_IDS, 5 / 12);
    const closedBox = measure(allIds, 1);

    // Each centre is taken from the box measured in that key's own pose.
    const closedCenter = closedBox.getCenter(new THREE.Vector3());
    const explodedCenter = explodedBox.getCenter(new THREE.Vector3());
    const engineCenter = engineBox.getCenter(new THREE.Vector3());
    const turboCenter = turboBox.getCenter(new THREE.Vector3());
    const pistonCenter = pistonBox.getCenter(new THREE.Vector3());
    const gearCenter = gearBox.getCenter(new THREE.Vector3());
    const drivetrainCenter = drivetrainBox.getCenter(new THREE.Vector3());

    const keys = [];
    function key(t, target, az, el, dist) {
      keys.push({ t, target, az, el, dist });
    }

    const closedLook = closedCenter.clone(); closedLook.y -= 0.20;
    key(0.0, closedLook, 24, 9, stage.fitDistance(closedBox, 24, 9, 0.98));
    key(6.5, closedLook, 68, 13, stage.fitDistance(closedBox, 68, 13, 0.98));
    key(15.5, explodedCenter, 40, 17, stage.fitDistance(explodedBox, 40, 17, 0.72));
    key(19.0, explodedCenter, 16, 16, stage.fitDistance(explodedBox, 16, 16, 0.72));
    key(20.6, engineCenter, 52, 12, stage.fitDistance(engineBox, 52, 12, 1.0));
    key(21.7, turboCenter, 46, 12, stage.fitDistance(turboBox, 46, 12, 1.55));
    key(23.7, pistonCenter, -58, 7, stage.fitDistance(pistonBox, -58, 7, 1.05));
    key(26.0, pistonCenter, -80, 9, stage.fitDistance(pistonBox, -80, 9, 0.95));
    key(27.5, gearCenter, -98, 12, stage.fitDistance(gearBox, -98, 12, 1.12));
    key(29.5, gearCenter, -112, 14, stage.fitDistance(gearBox, -112, 14, 1.0));
    key(31.4, drivetrainCenter, -138, 24, stage.fitDistance(drivetrainBox, -138, 24, 0.95));
    key(33.3, drivetrainCenter, -150, 22, stage.fitDistance(drivetrainBox, -150, 22, 0.95));
    key(35.0, explodedCenter, -168, 18, stage.fitDistance(explodedBox, -168, 18, 0.74));
    key(41.0, closedCenter, -320, 11, stage.fitDistance(closedBox, -320, 11, 1.0));
    key(45.0, closedCenter, -331, 5, stage.fitDistance(closedBox, -331, 5, 0.92));

    K = { t: [], x: [], y: [], z: [], az: [], el: [], logD: [] };
    for (const k of keys) {
      K.t.push(k.t);
      K.x.push(k.target.x); K.y.push(k.target.y); K.z.push(k.target.z);
      K.az.push(k.az); K.el.push(k.el);
      K.logD.push(Math.log(k.dist));
    }
    K.fx = pchip(K.t, K.x);
    K.fy = pchip(K.t, K.y);
    K.fz = pchip(K.t, K.z);
    K.faz = pchip(K.t, K.az);
    K.fel = pchip(K.t, K.el);
    K.flogD = pchip(K.t, K.logD);

    evaluateCamera(0);
    placeOpts.target = camTarget; placeOpts.az = camAz; placeOpts.el = camEl; placeOpts.dist = camDist;
    stage.place(placeOpts);
  }

  function apply(t, dt) {
    t = clamp(t, 0, 45);

    const seg = (a, b, from, to) => lerp(from, to, smooth(a, b, t));

    let p;
    if (t < 6.5) {
      p = 1;
    } else if (t < 15.5) {
      p = 1 - softLinear((t - 6.5) / 9, 0.18);
    } else if (t < 19.0) {
      p = 0;
    } else if (t < 20.6) {
      p = seg(19.0, 20.6, 0, 2 / 12);
    } else if (t < 26.2) {
      p = 2 / 12;
    } else if (t < 27.4) {
      p = seg(26.2, 27.4, 2 / 12, 3 / 12);
    } else if (t < 29.6) {
      p = 3 / 12;
    } else if (t < 31.4) {
      p = seg(29.6, 31.4, 3 / 12, 5 / 12);
    } else if (t < 33.3) {
      p = 5 / 12;
    } else if (t < 35.0) {
      p = seg(33.3, 35.0, 5 / 12, 0);
    } else if (t < 41.0) {
      p = softLinear((t - 35.0) / 6, 0.18);
    } else {
      p = 1;
    }

    state.p = p;
    state.spread = 0;
    state.iso = 0;
    state.labels = (t >= 15.7 && t < 18.8);
    state.power = (t >= 26.8 && t < 33.4);
    state.air = (t >= 3.5 && t < 6.3) ? 1 : 0;
    state.heat = false;
    state.dims = (t >= 0.7 && t < 3.3) ? 1 : 0;
    state.axes = (t >= 6.5 && t < 19.0) || (t >= 35.0 && t < 40.8) ? 1 : 0;

    let mode = 0;
    if (t >= 19.2 && t < 26.8) mode = 1;
    else if (t >= 26.8 && t < 33.4) mode = 2;
    setFocusMode(mode);

    const C = sim.C;
    let gear = 'P';
    let rpm = 750;

    if (t >= 19 && t < 26.8) {
      gear = 'N';
      rpm = 900 + 4300 * smooth(20.6, 25.5, t);
    } else if (t >= 26.8 && t < 33.4) {
      rpm = 3500;
      gear = 1 + Math.min(5, Math.max(0, Math.floor((t - 27.2) / 1.0)));
    } else if (t >= 41.5) {
      gear = 'P';
      const blip = smooth(43.0, 43.2, t) * (1 - smooth(43.45, 43.75, t));
      rpm = lerp(750, 4200, blip);
    }

    C.gear = gear; C.rpm = rpm; C.steer = 0; C.susp = 0; C.brake = 0;

    const wantEngine = (t >= 20.4 && t < 33.6) || (t >= 41.5);
    setEngine(wantEngine);

    if (t >= 26.8 && t < 33.4 && gear !== lastGear && lastGear !== null) {
      ctx.hit('shift');
    }
    lastGear = gear;

    if (sim.S) {
      const raw = sim.S.crank;
      let delta = raw - lastRawCrank;
      if (delta < -3 * Math.PI) delta += 4 * Math.PI;
      else if (delta < -Math.PI / 2) delta += 2 * Math.PI;
      const prev = crankAngle;
      crankAngle += delta;
      lastRawCrank = raw;

      if (t >= 19 && t < 27 && engineOn && delta > 0) {
        const n = Math.floor(crankAngle / STEP) - Math.floor(prev / STEP);
        if (n > 0) {
          sparkOpts.gain = 0.35 + 0.25 * clamp(rpm / 7200, 0, 1);
          sparkOpts.pan = 0;
          const count = Math.min(n, 3);
          for (let i = 0; i < count; i++) ctx.hit('spark', sparkOpts);
        }
      }
    }

    let ci = -1;
    for (let i = 0; i < captions.length; i++) {
      if (t >= captions[i].from && t < captions[i].to) { ci = i; break; }
    }
    let ck = 0;
    if (ci >= 0) {
      const c = captions[ci];
      ck = smooth(c.from, c.from + 0.35, t) * (1 - smooth(c.to - 0.35, c.to, t));
    }
    if (ci !== lastCaption || Math.abs(ck - lastCaptionK) > 1e-4) {
      lastCaption = ci;
      lastCaptionK = ck;
      ctx.caption(ci >= 0 ? captions[ci] : null, ck);
    }

    evaluateCamera(t);
    placeOpts.target = camTarget; placeOpts.az = camAz; placeOpts.el = camEl; placeOpts.dist = camDist;
    stage.place(placeOpts);
  }

  return { length: 45, start, apply, captions };
}
