// src/race.js
// Deterministic race director: grid, countdown, laps, checkpoints, arcade
// clock, positions, events, replay snapshots. Pure logic: no DOM, no three.

import { clamp, lerp, damp, wrapAngle, makeRng } from './util.js';
import { TRACK } from './track.js';
import { makeCar, stepCar, placeCar, collideCars, collideObstacles, stepObstacles } from './physics.js';
import { Driver } from './ai.js';
import { DemoDirector } from './demo.js';

const EMPTY_INPUT = { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false, respawn: false };
const CAR_STRIDE = 16;
const OB_STRIDE = 6;
const COUNTDOWN = 3.6;
const COUNT_MARKS = [0.6, 1.6, 2.6];
const CLOCK_START = 32;
const CP_BONUS = [9.5, 8.5, 8];
const ASSIST_LEVELS = [1.0, 0.7, 0.35];
const GRID = [
  { s: -14, d: -3.2 },
  { s: -14, d: 3.2 },
  { s: -23, d: -3.2 },
  { s: -23, d: 3.2 },
  { s: -32, d: 3.2 }
];
const GRID_ORDER = [4, 0, 1, 2, 3];
const OPPONENTS = [
  { name: 'VERDE', color: '#19c37d', number: 21, power: 1.00, grip: 1.00, top: 1.00, handling: 1.00 },
  { name: 'AZUL', color: '#1f6fff', number: 88, power: 1.02, grip: 0.98, top: 1.04, handling: 0.98 },
  { name: 'ROSSA', color: '#e01030', number: 33, power: 1.05, grip: 1.00, top: 0.98, handling: 1.02 },
  { name: 'BLANCA', color: '#f2f4f7', number: 54, power: 0.98, grip: 1.04, top: 1.00, handling: 1.04 }
];

export class Race {
  constructor(opts = {}) {
    const mode = opts.mode === 'demo' ? 'demo' : 'race';
    this.mode = mode;
    this.laps = Math.max(1, (opts.laps | 0) || 3);
    this.seed = opts.seed === undefined ? 7 : opts.seed;
    this.difficulty = opts.difficulty === undefined ? 1 : opts.difficulty;
    this.rng = makeRng(this.seed);

    this.state = 'countdown';
    this.result = null;
    this.time = 0;
    this.raceTime = 0;
    this.clock = CLOCK_START;
    this.events = [];
    this._countIdx = 0;
    this.finishedCount = 0;
    this.autopilot = false;

    // ---- cars ---------------------------------------------------------
    this.cars = [];
    this.cars.push(makeCar(0, { name: 'YOU', color: '#ff6a00', number: 7, power: 1, grip: 1, top: 1, handling: 1 }));
    for (let i = 0; i < OPPONENTS.length; i++) this.cars.push(makeCar(i + 1, OPPONENTS[i]));

    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i];
      const g = GRID[GRID_ORDER[i]];
      const gs = TRACK.wrap(g.s);
      const a = TRACK.at(gs);
      const p = TRACK.point(gs, g.d);
      placeCar(car, p.x, p.z, a.h);
      car.progress = g.s;
      car.lap = 0;
      car.lapShown = 1;
      car.lapStart = 0;
      car.lapTimes = [];
      car.bestLap = 0;
      car.finished = false;
      car.finishTime = 0;
      car.nextCp = 0;
      car.place = 0;
      car._racePrevS = car.s;
      car._wasBoosting = false;
      car._noBoostT = 10;
      car._wasDrifting = false;
      car._wasWrong = false;
      car._prevGear = car.gear;
      car._driftStartT = 0;
      car._driftScore0 = 0;
    }

    // ---- drivers ------------------------------------------------------
    this.drivers = [];
    this.aiSkill = [1];
    this.aiPace = [1, 1, 1, 1, 1];
    // Difficulty 0 (Rookie): slower, spread-out AI. Both pace and skill are
    // reduced so AI laps land around 50-53 s (a beginner needs ~50 s/lap).
    // Difficulty 1 and 2 keep the default pace and skill.
    if (this.difficulty === 0) {
      for (let i = 0; i < this.aiPace.length; i++) this.aiPace[i] = 0.94;
    }
    this.playerDriver = new Driver(this.cars[0], { skill: 1.0, aggression: 0.8, lane: 0, rng: this.rng });
    this.drivers.push(this.playerDriver);
    for (let i = 1; i < this.cars.length; i++) {
      const base = this.difficulty === 0
        ? 0.861 + (i - 1) * 0.018
        : 0.93 + (this.difficulty - 1) * 0.018 + (i - 1) * 0.011;
      const skill = clamp(base, this.difficulty === 0 ? 0.84 : 0.90, 0.985);
      this.aiSkill.push(skill);
      this.drivers.push(new Driver(this.cars[i], {
        skill, aggression: 0.45 + 0.12 * i, lane: (i % 2 === 0 ? -1.4 : 1.4), rng: this.rng
      }));
    }

    // ---- road-works state --------------------------------------------
    this.obstacleState = [];
    const obs = TRACK.obstacles;
    for (let i = 0; i < obs.length; i++) {
      const ob = obs[i];
      this.obstacleState.push({
        x: ob.x, y: 0, z: ob.z, rx: 0, ry: ob.h, rz: 0,
        vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0,
        moved: false, resetT: 0
      });
    }

    // ---- nearmiss / nitro-latch state --------------------------------
    this._nitroOn = new Array(this.cars.length);
    for (let i = 0; i < this.cars.length; i++) this._nitroOn[i] = false;
    this._obPrev = new Float64Array(this.obstacleState.length);
    for (let i = 0; i < this.obstacleState.length; i++) {
      this._obPrev[i] = TRACK.delta(TRACK.obstacles[i].s, this.cars[0].s);
    }
    this._oppPrev = new Float64Array(this.cars.length);
    for (let i = 1; i < this.cars.length; i++) {
      this._oppPrev[i] = TRACK.delta(this.cars[i].s, this.cars[0].s);
    }
    this._nearMissT = 0;
    this._contactT = 0;

    // ---- reusable buffers --------------------------------------------
    this._onHitBound = (e) => this._onHit(e);
    this._env = { cars: this.cars, onHit: this._onHitBound };
    this._activeCar = null;
    this._playerInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false };
    this._inputs = new Array(this.cars.length);
    for (let i = 0; i < this.cars.length; i++) {
      this._inputs[i] = { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false };
    }

    this._order = new Array(this.cars.length);
    this._prevOrder = new Array(this.cars.length);
    this._playerPlace = 0;
    this._updatePositions(true);

    // ---- demo / autopilot hooks --------------------------------------
    this.director = null;
    this.playerPace = 1;
    this.playerNitro = false;
    this.playerHandbrake = false;
    this.playerDrift = true;
    this.aiDrift = true;
    if (mode === 'demo') this.laps = 1;

    this.STRIDE = this.cars.length * CAR_STRIDE + this.obstacleState.length * OB_STRIDE;
    this._opponents = this.cars.slice(1);

    // Created last: the director may read fully initialised race state.
    if (mode === 'demo') this.director = new DemoDirector(this);
  }

  get player() { return this.cars[0]; }
  get opponents() { return this._opponents; }
  get timeLeft() { return this.clock; }

  _push(e) { this.events.push(e); }

  drain(out) {
    if (out) {
      for (let i = 0; i < this.events.length; i++) out.push(this.events[i]);
      this.events.length = 0;
      return out;
    }
    const ev = this.events;
    this.events = [];
    return ev;
  }

  // -------------------------------------------------------------------
  step(dt, playerInput) {
    if (!(dt > 0)) return;
    if (dt > 0.05) dt = 0.05;
    this.time += dt;

    // countdown events
    if (this.state === 'countdown') {
      while (this._countIdx < 3 && this.time >= COUNT_MARKS[this._countIdx]) {
        this._push({ type: 'count', n: 3 - this._countIdx });
        this._countIdx++;
      }
      if (this.time >= COUNTDOWN) {
        this.state = 'racing';
        this.raceTime = 0;
        this._push({ type: 'go' });
      }
    }

    // still on the grid: rev only, no motion
    if (this.state === 'countdown') {
      this._stepCountdown(dt, playerInput);
      return;
    }

    if (this.state === 'racing') {
      this.raceTime += dt;
      if (this.mode !== 'demo') this.clock -= dt;
      else if (this.clock > 0) this.clock = Math.max(0, this.clock - dt);
    } else if (this.state === 'finished') {
      this.raceTime += dt;
    }

    if (playerInput && playerInput.respawn) this.respawn(this.player);

    const cars = this.cars;
    const n = cars.length;
    const racing = this.state === 'racing';
    const pi = playerInput || EMPTY_INPUT;

    for (let i = 0; i < n; i++) cars[i]._racePrevS = cars[i].s;

    if (this.director) {
      // Demo: the director writes every car's kinematic state directly.
      this.director.step(this, dt);
    } else {
      // ---- player input ----
      let pInp;
      if (this.mode === 'demo' || this.autopilot || this.player.finished) {
        pInp = this.playerDriver.update(cars, dt, { pace: this.playerPace, racing, drift: this.playerDrift });
        if (this.playerNitro) pInp.nitro = true;
        if (this.playerHandbrake) pInp.handbrake = true;
        pInp = this._nitroLatch(0, pInp);
      } else {
        pInp = this._playerInput;
        pInp.throttle = clamp(pi.throttle || 0, 0, 1);
        pInp.brake = clamp(pi.brake || 0, 0, 1);
        pInp.steer = clamp(pi.steer || 0, -1, 1);
        pInp.handbrake = !!pi.handbrake;
        pInp.nitro = !!pi.nitro;
        // Arcade steering assist for the human player only (never AI/demo).
        pInp.assist = ASSIST_LEVELS[this.difficulty] || 0;
      }
      this._inputs[0] = pInp;

      // ---- AI input ----
      for (let i = 1; i < n; i++) {
        const inp = this.drivers[i].update(cars, dt, {
          pace: this.aiPace[i], racing, drift: this.aiDrift
        });
        this._inputs[i] = this._nitroLatch(i, inp);
      }

      // ---- physics ----
      for (let i = 0; i < n; i++) {
        this._activeCar = cars[i];
        stepCar(cars[i], this._inputs[i], dt, this._env);
      }
      collideCars(cars, dt, this._onHitBound);
      for (let i = 0; i < n; i++) {
        this._activeCar = cars[i];
        collideObstacles(cars[i], TRACK.obstacles, this.obstacleState, this._onHitBound);
      }
    }
    stepObstacles(this.obstacleState, dt, cars);

    // ---- laps / checkpoints / events / positions ----
    for (let i = 0; i < n; i++) this._updateLap(cars[i]);
    for (let i = 0; i < n; i++) this._updateCarEvents(cars[i], dt);
    this._updateNearMiss(dt);
    this._updatePositions(false);

    for (let i = 0; i < n; i++) {
      const c = cars[i];
      c.lapShown = clamp(c.lap, 1, this.laps);
    }

    if (this.state === 'racing' && this.mode !== 'demo' && this.clock <= 0) {
      this.clock = 0;
      this.state = 'finished';
      this.result = 'timeup';
      this._push({ type: 'timeup' });
    }

    this._activeCar = null;
  }

  _stepCountdown(dt, playerInput) {
    const cars = this.cars;
    const n = cars.length;
    const pi = playerInput || EMPTY_INPUT;
    for (let i = 0; i < n; i++) {
      const car = cars[i];
      const thr = i === 0 ? clamp(pi.throttle || 0, 0, 1) : 1;
      car.throttle = thr;
      car.brake = 0;
      car.steer = 0;
      car.boosting = false;
      car.drifting = false;
      car.rpm = damp(car.rpm, 900 + thr * 7600, 14, dt);
      car.wheelRot += thr * 2.0 * dt;
    }
    this._updatePositions(false);
  }

  // -------------------------------------------------------------------
  _updateLap(car) {
    if (car.finished) return;
    const prevS = car._racePrevS;
    const s = car.s;
    if (prevS === undefined || prevS < 0) return;
    const ds = TRACK.delta(prevS, s);
    if (!isFinite(ds) || ds <= 0 || ds > 40) return;

    const cps = TRACK.checkpoints;
    while (car.nextCp < cps.length) {
      const cp = cps[car.nextCp];
      const dcp = TRACK.delta(prevS, cp);
      if (dcp >= 0 && dcp <= ds) {
        const idx = car.nextCp;
        car.nextCp++;
        if (car === this.player) this._onCheckpoint(car, idx);
      } else break;
    }

    const d0 = TRACK.delta(prevS, 0);
    if (d0 >= 0 && d0 <= ds) {
      if (car.nextCp >= cps.length) this._onLapComplete(car);
      else if (car.lap === 0) {
        car.lap = 1;
        car.lapStart = this.raceTime;
        car.nextCp = 0;
      }
    }
  }

  _onCheckpoint(car, idx) {
    const lapNum = clamp(car.lap, 1, this.laps);
    const bonus = CP_BONUS[Math.min(lapNum - 1, CP_BONUS.length - 1)];
    this.clock += bonus;
    this._push({ type: 'checkpoint', index: idx, bonus, split: this.raceTime });
  }

  _onLapComplete(car) {
    const completed = car.lap;
    const lapTime = this.raceTime - car.lapStart;
    if (lapTime > 0 && isFinite(lapTime)) {
      car.lapTimes.push(lapTime);
      if (car.bestLap === 0 || lapTime < car.bestLap) car.bestLap = lapTime;
    }
    car.lapStart = this.raceTime;
    car.nextCp = 0;
    car.lap++;

    if (car === this.player) {
      const lapNum = clamp(completed, 1, this.laps);
      const bonus = CP_BONUS[Math.min(lapNum - 1, CP_BONUS.length - 1)];
      this.clock += bonus;
      this._push({ type: 'checkpoint', index: TRACK.checkpoints.length, bonus, split: this.raceTime });

      if (car.lap > this.laps) {
        car.finished = true;
        car.finishTime = this.raceTime;
        this.finishedCount++;
        if (this.state === 'racing') {
          this._push({ type: 'finish', place: this.finishedCount, time: car.finishTime });
          this.state = 'finished';
          this.result = 'finish';
        }
      } else {
        this._push({ type: 'lap', lap: completed, time: lapTime, best: car.bestLap });
        if (car.lap === this.laps) this._push({ type: 'finallap' });
      }
    } else if (car.lap > this.laps) {
      car.finished = true;
      car.finishTime = this.raceTime;
      this.finishedCount++;
    }
  }

  _updateCarEvents(car, dt) {
    // Boost: rising edge only, and only after >= 1.5 s without boost.
    if (car.boosting) {
      if (!car._wasBoosting && car._noBoostT >= 1.5) this._push({ type: 'boost', car });
      car._noBoostT = 0;
    } else {
      car._noBoostT += dt;
    }
    car._wasBoosting = car.boosting;
    if (car.gear !== car._prevGear) {
      this._push({ type: 'shift', car, gear: car.gear });
      car._prevGear = car.gear;
    }
    if (car.drifting) {
      if (!car._wasDrifting) { car._driftStartT = this.raceTime; car._driftScore0 = car.driftScore; }
    } else if (car._wasDrifting) {
      const dur = this.raceTime - car._driftStartT;
      if (dur > 1.0) this._push({ type: 'drift', car, score: car.driftScore - car._driftScore0, time: dur });
    }
    car._wasDrifting = car.drifting;
    if (car.wrongWay && !car._wasWrong) this._push({ type: 'wrongway', car });
    car._wasWrong = car.wrongWay;
  }

  // Nitro hysteresis for AI / autopilot: once engaged, stay engaged until the
  // tank is nearly empty, and only re-engage with a healthy charge. Prevents
  // the nitro flag (and therefore 'boost' events) from flickering.
  _nitroLatch(i, inp) {
    const car = this.cars[i];
    let on = this._nitroOn[i];
    if (on) {
      if (car.nitro <= 0.06 || car.u < 6) on = false;
    } else if (inp.nitro && car.nitro > 0.3) {
      on = true;
    }
    this._nitroOn[i] = on;
    inp.nitro = on;
    return inp;
  }

  // Near-miss detection for the player: passing an unmoved road-works obstacle
  // or an opponent with a small side clearance at speed. Rewards nitro.
  _updateNearMiss(dt) {
    if (this._nearMissT > 0) this._nearMissT = Math.max(0, this._nearMissT - dt);
    if (this._contactT > 0) this._contactT = Math.max(0, this._contactT - dt);
    const p = this.player;
    const fast = p.u > 30;
    let found = false;
    let obstacle = false;

    const obs = TRACK.obstacles;
    const st = this.obstacleState;
    for (let i = 0; i < obs.length; i++) {
      const cur = TRACK.delta(obs[i].s, p.s);
      const prev = this._obPrev[i];
      this._obPrev[i] = cur;
      if (found || !fast || !st[i] || st[i].moved) continue;
      if (prev > -40 && prev < 0 && cur >= 0 && cur < 40) {
        const clear = Math.abs(p.d - obs[i].d) - obs[i].r - 1.0;
        if (clear >= 0 && clear <= 1.0) { found = true; obstacle = true; }
      }
    }

    const cars = this.cars;
    for (let i = 1; i < cars.length; i++) {
      const o = cars[i];
      const cur = TRACK.delta(o.s, p.s);
      const prev = this._oppPrev[i];
      this._oppPrev[i] = cur;
      if (found || !fast || this._contactT > 0) continue;
      if (prev > -40 && prev < 0 && cur >= 0 && cur < 40) {
        const clear = Math.abs(p.d - o.d) - 2.0;
        if (clear > 0 && clear < 0.75) { found = true; obstacle = false; }
      }
    }

    if (found && this._nearMissT <= 0) {
      this._nearMissT = 1.5;
      this._push({ type: 'nearmiss', obstacle });
      if (this.mode !== 'demo') p.nitro = Math.min(1, p.nitro + 0.08);
    }
  }

  _updatePositions(initial) {
    const cars = this.cars;
    const n = cars.length;
    const prev = this._prevOrder;
    const cur = this._order;
    for (let i = 0; i < n; i++) prev[i] = cur[i];
    for (let i = 0; i < n; i++) cur[i] = cars[i];
    cur.sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    });
    for (let i = 0; i < n; i++) cur[i].place = i + 1;

    const p = this.player;
    const newPlace = p.place;
    if (initial) { this._playerPlace = newPlace; return; }
    if (newPlace !== this._playerPlace) {
      const from = this._playerPlace;
      this._playerPlace = newPlace;
      this._push({ type: 'position', from, to: newPlace });
      if (newPlace < from) {
        const overtaken = prev[newPlace - 1];
        if (overtaken && overtaken !== p) this._push({ type: 'overtake', by: p, car: overtaken });
      } else {
        const passer = cur[from - 1];
        if (passer && passer !== p) this._push({ type: 'overtake', by: passer, car: p });
      }
    }
  }

  _onHit(e) {
    if (e.type === 'car') {
      this._push({ type: 'hit', kind: 'car', force: e.force, x: e.x, z: e.z, car: e.a, other: e.b });
      if (e.a === this.player || e.b === this.player) this._contactT = 0.6;
      return;
    }
    const car = this._activeCar;
    if (!car) return;
    const kind = e.type === 'wall' ? 'wall' : 'obstacle';
    this._push({ type: 'hit', kind, force: e.force, x: e.x, z: e.z, car, other: null });
  }

  // -------------------------------------------------------------------
  respawn(car) {
    const s = car.s || 0;
    const a = TRACK.at(s);
    const p = TRACK.point(s, a.line);
    placeCar(car, p.x, p.z, a.h);
    const v = 12;
    car.vx = Math.sin(a.h) * v;
    car.vz = Math.cos(a.h) * v;
    car.u = v; car.v = 0; car.speed = v;
    car._racePrevS = car.s;
    car.drifting = false;
    car._gripBlend = 0;
    car._driftExit = 0;
    car.nitro = Math.max(car.nitro, 0.3);
    car.hitT = 0;
  }

  standings() {
    const order = this._order;
    const n = order.length;
    const leader = order[0];
    const out = [];
    for (let i = 0; i < n; i++) {
      const car = order[i];
      let gap = 0;
      if (i > 0) {
        if (car.finished && leader.finished) gap = car.finishTime - leader.finishTime;
        else {
          const dProg = leader.progress - car.progress;
          const v = Math.max(leader.u, 12);
          gap = Math.max(0, dProg) / v;
        }
      }
      out.push({ car, place: i + 1, gap, best: car.bestLap, total: car.finished ? car.finishTime : 0 });
    }
    return out;
  }

  // -------------------------------------------------------------------
  // Replay snapshots: 16 floats per car, 6 per obstacle.
  snapshot(out, offset) {
    let o = offset;
    const cars = this.cars;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      out[o++] = c.x;
      out[o++] = c.z;
      out[o++] = c.h;
      out[o++] = c.steer;
      out[o++] = c.wheelRot;
      out[o++] = c.wheelSteer;
      out[o++] = c.u;
      out[o++] = c.slip;
      out[o++] = c.rpm;
      out[o++] = c.gear;
      out[o++] = (c.boosting ? 1 : 0) | (c.drifting ? 2 : 0) | (c.brake > 0.05 ? 4 : 0);
      out[o++] = c.pitch;
      out[o++] = c.roll;
      out[o++] = c.skid;
      out[o++] = c.nitro;
      out[o++] = c.progress;
    }
    const obs = this.obstacleState;
    for (let i = 0; i < obs.length; i++) {
      const s = obs[i];
      out[o++] = s.x;
      out[o++] = s.y || 0;
      out[o++] = s.z;
      out[o++] = s.rx || 0;
      out[o++] = s.ry || 0;
      out[o++] = s.rz || 0;
    }
    return o;
  }

  restore(arr, offset) {
    let o = offset;
    const cars = this.cars;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      c.x = arr[o++]; c.z = arr[o++]; c.h = arr[o++];
      c.steer = arr[o++]; c.wheelRot = arr[o++]; c.wheelSteer = arr[o++];
      c.u = arr[o++]; c.slip = arr[o++]; c.rpm = arr[o++]; c.gear = arr[o++];
      const flags = arr[o++];
      c.boosting = !!(flags & 1); c.drifting = !!(flags & 2); c.brake = (flags & 4) ? 1 : 0;
      c.pitch = arr[o++]; c.roll = arr[o++]; c.skid = arr[o++]; c.nitro = arr[o++]; c.progress = arr[o++];
      this._deriveVelocity(c);
    }
    const obs = this.obstacleState;
    for (let i = 0; i < obs.length; i++) {
      const s = obs[i];
      s.x = arr[o++]; s.y = arr[o++]; s.z = arr[o++];
      s.rx = arr[o++]; s.ry = arr[o++]; s.rz = arr[o++];
    }
  }

  _deriveVelocity(c) {
    const u = c.u, slip = c.slip;
    const v = Math.max(u, 2) * Math.tan(slip);
    const sh = Math.sin(c.h), ch = Math.cos(c.h);
    c.vx = u * sh - v * ch;
    c.vz = u * ch + v * sh;
    c.speed = Math.hypot(c.vx, c.vz);
  }

  static applySnapshot(race, a, oa, b, ob, t) {
    const cars = race.cars;
    const n = cars.length;
    for (let i = 0; i < n; i++) {
      const ca = oa + i * CAR_STRIDE, cb = ob + i * CAR_STRIDE;
      const c = cars[i];
      c.x = lerp(a[ca], b[cb], t);
      c.z = lerp(a[ca + 1], b[cb + 1], t);
      c.h = wrapAngle(a[ca + 2] + wrapAngle(b[cb + 2] - a[ca + 2]) * t);
      c.steer = lerp(a[ca + 3], b[cb + 3], t);
      c.wheelRot = lerp(a[ca + 4], b[cb + 4], t);
      c.wheelSteer = lerp(a[ca + 5], b[cb + 5], t);
      c.u = lerp(a[ca + 6], b[cb + 6], t);
      c.slip = lerp(a[ca + 7], b[cb + 7], t);
      c.rpm = lerp(a[ca + 8], b[cb + 8], t);
      c.gear = t < 0.5 ? a[ca + 9] : b[cb + 9];
      const flags = t < 0.5 ? a[ca + 10] : b[cb + 10];
      c.boosting = !!(flags & 1); c.drifting = !!(flags & 2); c.brake = (flags & 4) ? 1 : 0;
      c.pitch = lerp(a[ca + 11], b[cb + 11], t);
      c.roll = lerp(a[ca + 12], b[cb + 12], t);
      c.skid = lerp(a[ca + 13], b[cb + 13], t);
      c.nitro = lerp(a[ca + 14], b[cb + 14], t);
      c.progress = lerp(a[ca + 15], b[cb + 15], t);
      race._deriveVelocity(c);
    }
    const obs = race.obstacleState;
    const base = n * CAR_STRIDE;
    for (let i = 0; i < obs.length; i++) {
      const ca = oa + base + i * OB_STRIDE, cb = ob + base + i * OB_STRIDE;
      const s = obs[i];
      s.x = lerp(a[ca], b[cb], t);
      s.y = lerp(a[ca + 1], b[cb + 1], t);
      s.z = lerp(a[ca + 2], b[cb + 2], t);
      s.rx = lerp(a[ca + 3], b[cb + 3], t);
      s.ry = lerp(a[ca + 4], b[cb + 4], t);
      s.rz = lerp(a[ca + 5], b[cb + 5], t);
    }
  }
}
