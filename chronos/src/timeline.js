// The score. Picture and sound both read their timings from here, so a click is
// always heard on the frame where the part lands.
import { TAU, clamp, smooth } from './util.js';

export const DURATION = 45;

/** Half a second per beat: tick, tock, tick, tock. */
export const BEAT = 0.5;

/** Wraps a loop time so the last act (t near 45) counts as negative time before 0. */
export const loopTau = (t) => (t > 24 ? t - DURATION : t);

export const CUE = {
  // Act 1, the watch
  tickStop: 7.5,
  // Act 2, the unfolding
  release: 8.0, // crown clicks, hands fly to twelve
  handsGone: 8.95,
  crystalLift: 8.05,
  chainUp: 8.3,
  sectorOpen: (i) => 8.5 + i * 0.15,
  sectorOpenDur: 1.15,
  shutter: 9.35, // base plate opens like a camera iris
  shutterDur: 1.3,
  gearsOut: 9.0,
  ringsOut: 9.3,
  eyeRise: 9.7,
  lidsOpen: 11.55,
  lidsOpenDur: 1.0,
  blink: 15.25,
  wings: 12.0,
  wingsDur: 3.3,
  // Act 3, the tunnel
  portal: 16.9,
  cross: 18.0,
  // Act 4, space
  tunnelEnd: 27.9,
  ringDive: 35.7,
  ringRise: 37.05,
  // Act 5, the reassembly
  sweepStart: 39.3,
  sweepEnd: 41.7,
  sectorClose: (i) => 39.3 + ((i + 0.5) / 12) * 2.4, // the sweep passes sector i
  sectorCloseDur: 0.55,
  shrink: 41.2,
  shrinkEnd: 42.7,
  gearsIn: 40.3,
  gearsInEnd: 42.6,
  handsIn: 42.35,
  crownIn: 42.75,
  crownLock: 43.15,
  crystalClose: 43.3,
  tickStart: 43.5,
};

/** Every beat that sounds, as loop times. `tock` alternates. */
export const TICKS = [];
for (let i = 0; i * BEAT < DURATION; i++) {
  const t = i * BEAT;
  if (t <= CUE.tickStop || t >= CUE.tickStart) TICKS.push({ t, tock: i % 2 === 1 });
}

/**
 * Escapement position in beats. Jumps one unit on every beat with a small
 * mechanical recoil; continuous across the loop point.
 */
export function beats(t) {
  const tau = clamp(loopTau(t), CUE.tickStart - DURATION - BEAT, CUE.tickStop);
  const n = Math.floor(tau / BEAT + 1e-6);
  const f = tau - n * BEAT;
  return n - Math.exp(-f * 42) * Math.cos(f * 75);
}

/** Integral of smoothstep(0,1,x). */
const iss = (x) => (x <= 0 ? 0 : x >= 1 ? x - 0.5 : x * x * x - (x * x * x * x) / 2);

/**
 * Master gear angle, in radians. Steps with the escapement while the watch
 * runs, spins up as it unfolds and winds down as it comes back together.
 */
export function gearAngle(t) {
  const tau = loopTau(t);
  const stepped = beats(t) * BEAT;
  const run = 0.32 * (tau * 0.45 + stepped * 0.55);
  const up = 2.2 * 2.6 * iss((tau - 7.3) / 2.6);
  const down = -3.4 * 2.8 * iss((-1.6 - tau) / 2.8);
  const slow = -1.7 * 3 * iss((tau - 12) / 3);
  return run + up + down + slow;
}

/** Second hand angle, clockwise from twelve. */
export const secondAngle = (t) => (beats(t) * BEAT * TAU) / 60 + TAU * 0.55;

/** Minute and hour hands around the classic ten past ten. */
export const minuteAngle = (t) => ((9.2 + loopTau(t) / 60) / 60) * TAU;
export const hourAngle = (t) => ((10 + (9.2 + loopTau(t) / 60) / 60) / 12) * TAU;

/** Pendulum: ten swings per loop, so it closes on itself. */
export const SWING_PERIOD = DURATION / 10;
export function swing(t) {
  const tau = loopTau(t);
  const amp =
    tau >= 0 ? 1 - 0.9 * smooth(2.2, 6.0, tau) - 0.1 * smooth(6.5, 8.2, tau) : smooth(-2.0, -0.25, tau);
  return amp * Math.sin((TAU * tau) / SWING_PERIOD + 0.6);
}

/** How far the watch has come apart: 0 closed, 1 open. */
export function sectorOpen(i, t) {
  if (t < 24) {
    const a = CUE.sectorOpen(i);
    return clamp((t - a) / CUE.sectorOpenDur);
  }
  return 1 - clamp((t - CUE.sectorClose(i)) / CUE.sectorCloseDur);
}
