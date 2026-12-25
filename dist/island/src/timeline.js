// The cue sheet. Picture and sound both read their timings from here, so
// thunder follows its own flash and every wave is heard when it lands.
import { clamp, integral, lerp, pulse, smooth, spline } from './util.js';

export const DURATION = 45;
/** Up from black at the start and back down at the end, for picture and sound alike. */
export const curtain = (t) => smooth(0, 0.8, t) * (1 - smooth(DURATION - 0.55, DURATION - 0.04, t));

/* ---------- weather ---------- */
/** Cloud cover of the storm, 0..1. */
export const storm = (t) => pulse(18.8, 23.4, 29.6, 32.8, t);
export const rain = (t) => pulse(21.6, 23.8, 28.6, 31.0, t);
/** How wet the ground is: quick to soak, slow to dry. */
export const wet = (t) => smooth(22, 24.5, t) * (1 - 0.55 * smooth(31, 40, t));
/** Wind strength: a sea breeze, a gale, then almost still. */
export const wind = (t) => 0.16 + 0.1 * smooth(18.5, 20.5, t) + 0.74 * pulse(20.4, 23.6, 28.8, 32.4, t) - 0.08 * smooth(31, 34, t);
/** Height of the sea, 0 calm to 1 storm. */
export const swell = (t) => pulse(20.2, 24.0, 29.0, 35.5, t);
export const dusk = (t) => pulse(29.4, 31.6, 32.8, 36.4, t);
export const night = (t) => smooth(30.2, 35.4, t);
export const lanterns = (t) => smooth(30.0, 32.2, t);

/** Distance the air has moved, so gusts and clouds never jump when the wind changes. */
export const windTravel = integral(wind, DURATION + 1);
export const cloudTravel = integral((t) => 0.35 + 2.4 * storm(t), DURATION + 1);

/* ---------- lightning ---------- */
/** Each strike: time, compass direction (x, z), strength, whether the bolt itself is seen. */
export const STRIKES = [
  { t: 21.75, x: 0.72, z: 0.69, power: 0.45, bolt: false },
  { t: 22.95, x: 0.99, z: -0.05, power: 1.0, bolt: true },
  { t: 24.85, x: 0.87, z: -0.5, power: 0.7, bolt: true },
  { t: 26.55, x: -0.42, z: -0.9, power: 1.15, bolt: true },
  { t: 28.3, x: -0.86, z: -0.5, power: 0.9, bolt: true },
  { t: 30.1, x: -0.55, z: -0.83, power: 0.3, bolt: false },
];

/** Light of one strike: a leader, a return stroke and a flicker. */
export function flash(strike, t) {
  const d = t - strike.t;
  if (d < 0 || d > 0.9) return 0;
  const hit = (at, k, a) => (d < at ? 0 : a * Math.exp(-(d - at) * k));
  return strike.power * Math.min(1, hit(0, 16, 0.75) + hit(0.09, 11, 1) + hit(0.27, 9, 0.55));
}

/* ---------- waves on the shore ---------- */
/**
 * Waves run up the shore with this phase: k * offshore distance + travel(t) + phi(x, z).
 * A crest lands wherever the phase passes a multiple of a full turn.
 */
export const SHORE_K = 0.36;
export const shoreTravel = integral((t) => lerp(1.05, 1.95, swell(t)), DURATION + 1);
export const shorePhi = (x, z) =>
  1.1 * Math.sin(x * 0.045 + z * 0.021 + 1) + 0.8 * Math.sin(z * 0.067 - x * 0.038) + 0.4 * Math.sin(x * 0.13 + z * 0.11);

/** Moments between two times when a crest lands at a point on the shore. */
export function landings(x, z, from, to) {
  const hits = [];
  const phase = (t) => (shoreTravel(t) + shorePhi(x, z)) / (Math.PI * 2);
  for (let t = from; t < to; t += 0.02) if (Math.floor(phase(t)) !== Math.floor(phase(t + 0.02))) hits.push(t);
  return hits;
}

/* ---------- the ship ---------- */
// time, x, z; it glides in, drops anchor in the bay and swings there
const SHIP = [[-1, -33, 184], [2, -29.5, 169], [5, -26, 153.5], [8, -24, 141], [11, -23, 133], [15, -23, 130], [22, -23.4, 130], [46, -23, 130.4]];
const shipX = spline(SHIP.map((k) => k[0]), SHIP.map((k) => k[1]));
const shipZ = spline(SHIP.map((k) => k[0]), SHIP.map((k) => k[2]));
export function shipPose(t) {
  const x = shipX(t), z = shipZ(t), d = 0.05;
  const speed = Math.hypot(shipX(t + d) - x, shipZ(t + d) - z) / d;
  // heading, as a turn about the vertical from "bow points to -z"
  const heading = lerp(-0.2, -0.62, smooth(6, 16, t)) + 0.12 * Math.sin(t * 0.35) * smooth(12, 20, t);
  return { x, z, heading, speed: clamp(speed / 5) };
}

/* ---------- on foot ---------- */
/** Walking rhythm on the wooden path, for the camera's sway and the footsteps. */
export const WALK = { from: 10.1, to: 17.6, rate: 2.15 };
export const walking = (t) => pulse(WALK.from, WALK.from + 0.7, WALK.to - 0.7, WALK.to, t);
