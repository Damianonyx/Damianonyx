import * as THREE from 'three';
import { clamp, lerp, smooth, pchip } from './geo.js';

const ENGINE_IDS = ['crankshaft', 'pistons', 'engine-block', 'sump', 'cylinder-head', 'valvetrain', 'turbochargers', 'intake'];
const DRIVETRAIN_IDS = ['crankshaft', 'torque-converter', 'gear-train', 'propshaft', 'differential', 'half-shafts', 'gearbox-casing'];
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
    { from: 0.6, to: 6.0, no: 1, title: 'BMW M4 Competition', text: '4,794 mm long, 1,725 kg, rear-wheel drive' },
    { from: 7.2, to: 14.6, no: 2, title: 'Taken apart', text: 'Every part leaves along its own assembly axis' },
    { from: 19.8, to: 26.4, no: 3, title: 'Combustion becomes rotation', text: 'Firing order 1-5-3-6-2-4, shown 40 times slower' },
    { from: 27.6, to: 30.6, no: 4, title: 'Four planetary gearsets, eight gears', text: 'Colour follows the torque from engine to wheels' },
    { from: 30.9, to: 33.2, no: 5, title: 'Final drive 3.154 : 1', text: 'The differential turns the power through 90 degrees' },
    { from: 34.4, to: 39.8, no: 6, title: 'And back together', text: 'Twelve stages, from bare chassis to complete car' },
    { from: 42.3, to: 45.0, no: 7, title: 'The engineering behind a BMW M4', text: 'Every shape and sound here is made in code' }
  ];

  let K = null;
  const camTarget = new THREE.Vector3();
  let camAz = 0, camEl = 0, camDist = 1;
  const placeOpts = { target: camTarget, az: 0, el: 0, dist: 1 };
  const sparkOpts = { gain: 0, pan: 0 };

  let engineOn = false;
  let focusMode = 0;
  let lastCaption = -1;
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
      ctx.focus(ENGINE_IDS, { xray: ['engine-block'], ghost: 1 });
    } else if (mode === 2) {
      ctx.focus(DRIVETRAIN_IDS, { xray: ['gearbox-casing'], ghost: 1 });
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

    // Measure fitted and exploded bounds once, then restore the fitted pose.
    const allIds = assembly.list.map(e => e.id);
    assembly.setPose(0, 0, 0);
    const explodedBox = new THREE.Box3(); assembly.bounds(allIds, explodedBox);
    const engineBox = new THREE.Box3(); assembly.bounds(ENGINE_IDS, engineBox);
    const pistonBox = new THREE.Box3(); assembly.bounds(['pistons', 'crankshaft'], pistonBox);
    const turboBox = new THREE.Box3(); assembly.bounds(['turbochargers'], turboBox);
    const drivetrainBox = new THREE.Box3(); assembly.bounds(DRIVETRAIN_IDS, drivetrainBox);
    const gearBox = new THREE.Box3(); assembly.bounds(['gear-train'], gearBox);
    const converterBox = new THREE.Box3(); assembly.bounds(['torque-converter'], converterBox);
    const propshaftBox = new THREE.Box3(); assembly.bounds(['propshaft'], propshaftBox);
    assembly.setPose(1, 0, 0);
    const closedBox = new THREE.Box3(); assembly.bounds(allIds, closedBox);

    const closedCenter = closedBox.getCenter(new THREE.Vector3());
    const explodedCenter = explodedBox.getCenter(new THREE.Vector3());
    const engineCenter = engineBox.getCenter(new THREE.Vector3());
    const pistonCenter = pistonBox.getCenter(new THREE.Vector3());
    const turboCenter = turboBox.getCenter(new THREE.Vector3());
    const drivetrainCenter = drivetrainBox.getCenter(new THREE.Vector3());
    const gearCenter = gearBox.getCenter(new THREE.Vector3());
    const converterCenter = converterBox.getCenter(new THREE.Vector3());
    const propshaftCenter = propshaftBox.getCenter(new THREE.Vector3());

    const gearDist = Math.max(0.7, stage.fitDistance(gearBox, 110, 16, 1.0) * 1.9);

    const keys = [];
    function key(t, target, az, el, dist) {
      keys.push({ t, target, az, el, dist });
    }

    key(0.0, closedCenter, 24, 9, stage.fitDistance(closedBox, 24, 9, 0.98));
    key(6.5, closedCenter, 68, 13, stage.fitDistance(closedBox, 68, 13, 0.98));
    key(15.5, explodedCenter, 40, 17, stage.fitDistance(explodedBox, 40, 17, 1.08));
    key(19.0, explodedCenter, 30, 17, stage.fitDistance(explodedBox, 30, 17, 1.08));
    key(19.8, engineCenter, 58, 14, stage.fitDistance(engineBox, 58, 14, 1.0));
    key(21.5, pistonCenter, 78, 8, stage.fitDistance(pistonBox, 78, 8, 1.0));
    key(24.0, pistonCenter, 78, 8, stage.fitDistance(pistonBox, 78, 8, 1.0));
    key(25.5, turboCenter, 40, 14, stage.fitDistance(turboBox, 40, 14, 1.0));
    key(27.0, converterCenter, 100, 14, stage.fitDistance(converterBox, 100, 14, 1.0));
    key(28.6, gearCenter, 110, 16, gearDist);
    key(31.0, propshaftCenter, 118, 20, gearDist * 1.15);
    key(33.5, drivetrainCenter, 128, 22, stage.fitDistance(drivetrainBox, 128, 22, 1.08));
    key(34.5, explodedCenter, 160, 20, stage.fitDistance(explodedBox, 160, 20, 1.08));
    key(40.7, closedCenter, 400, 12, stage.fitDistance(closedBox, 400, 12, 1.08));
    key(41.0, closedCenter, 400, 12, stage.fitDistance(closedBox, 400, 12, 1.0));
    key(45.0, closedCenter, 390, 5, stage.fitDistance(closedBox, 390, 5, 0.92));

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

    let p;
    if (t < 6.5) {
      p = 1;
    } else if (t < 15.5) {
      p = 1 - softLinear((t - 6.5) / 9, 0.18);
    } else if (t < 33.9) {
      p = 0;
    } else if (t < 40.7) {
      p = softLinear((t - 33.9) / 6.8, 0.18);
    } else {
      p = 1;
    }

    state.p = p;
    state.spread = 0;
    state.iso = 0;
    state.labels = (t >= 15.8 && t < 18.7);
    state.power = (t >= 27 && t < 33.5);
    state.air = (t >= 3.5 && t < 6.3) ? 1 : 0;
    state.heat = false;
    state.dims = (t >= 0.7 && t < 3.3) ? 1 : 0;
    state.axes = (t >= 6.5 && t < 19.0) ? 1 : 0;

    let mode = 0;
    if (t >= 19 && t < 27) mode = 1;
    else if (t >= 27 && t < 33.5) mode = 2;
    setFocusMode(mode);

    const C = sim.C;
    let gear = 'P';
    let rpm = 750;

    if (t >= 19 && t < 27) {
      gear = 'N';
      rpm = 900 + (5200 - 900) * smooth(20, 25, t);
    } else if (t >= 27 && t < 33.5) {
      rpm = 3500;
      if (t < 28.6) gear = 1;
      else if (t < 29.8) gear = 2;
      else if (t < 31.0) gear = 3;
      else gear = 4;
    } else if (t >= 41.3) {
      gear = 'P';
      const blip = smooth(42.9, 43.1, t) * (1 - smooth(43.3, 43.5, t));
      rpm = lerp(750, 4200, blip);
    }

    C.gear = gear; C.rpm = rpm; C.steer = 0; C.susp = 0; C.brake = 0;

    const wantEngine = (t >= 19 && t < 33.6) || (t >= 41.3);
    setEngine(wantEngine);

    if (t >= 27 && t < 33.5 && gear !== lastGear && lastGear !== null) {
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
    if (ci !== lastCaption) {
      lastCaption = ci;
      ctx.caption(ci >= 0 ? captions[ci] : null);
    }

    evaluateCamera(t);
    placeOpts.target = camTarget; placeOpts.az = camAz; placeOpts.el = camEl; placeOpts.dist = camDist;
    stage.place(placeOpts);
  }

  return { length: 45, start, apply, captions };
}
