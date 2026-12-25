// One unbroken 45-second take. Position, heading and pitch each follow a spline
// with continuous acceleration, so the camera never jolts.
import { spline, pulse, smooth, TAU, DEG } from './util.js';
import { walking, WALK, swell } from './timeline.js';

// time, position, point looked at, field of view
const KEYS = [
  [-1.5, [33, 1.5, 258], [14, 0.4, 200], 56],
  [0.0, [28, 1.55, 241], [10, 0.2, 196], 56],
  [1.8, [24.5, 2.1, 221], [-6, 5.0, 152], 55],
  [3.6, [19, 3.6, 198], [-14, 7.6, 142], 53],
  [5.4, [15, 5.9, 169], [-15, 9.5, 118], 54],
  [7.2, [12, 6.3, 131], [-6, 11, 36], 54],
  [9.0, [12, 4.2, 95], [4, 7.5, 40], 56],
  [10.2, [13, 3.55, 78.5], [9.5, 4.8, 60], 62],
  [11.5, [11.2, 3.75, 69], [2, 4.6, 55], 64],
  [12.8, [5.35, 4.35, 61.0], [-0.6, 5.2, 46], 64],
  [14.1, [0.5, 5.3, 53.4], [1.6, 6.2, 40], 64],
  [15.4, [1.7, 6.6, 46], [-3.6, 8.2, 26], 62],
  [16.8, [0.45, 7.3, 39.3], [-7.8, 10.2, 14], 60],
  [18.3, [-4.2, 7.4, 35.2], [-9, 12.0, 11], 58],
  [19.6, [-4.0, 11.2, 38.8], [-3, 18.5, 9], 56],
  [21.0, [5, 22.8, 49.5], [40, 26.5, 24], 55],
  [22.6, [32, 27, 63], [120, 25, 50], 55],
  [24.0, [68, 22, 78], [150, 15, 60], 55],
  [25.3, [99, 15.2, 88], [140, 11, 46], 56],
  [26.6, [119, 10, 83], [103, 9, 36], 57],
  [28.0, [123.5, 7.6, 71], [86, 11.5, 27], 56],
  [29.6, [117, 9.6, 65], [78, 15.5, 26], 54],
  [31.4, [101, 20.5, 68], [67, 20.5, 26], 51],
  [33.2, [81.5, 26.2, 66], [66, 21.6, 26], 49],
  [35.2, [65.5, 25.0, 56], [67.4, 22.0, 26], 46],
  [37.4, [58.4, 23.4, 46.4], [68.2, 22.5, 26], 45],
  [39.4, [57, 23.4, 41.8], [68.4, 22.8, 26], 45],
  [40.6, [55, 27, 51], [62, 22, 14], 48],
  [42.0, [46, 48, 108], [30, 24, 0], 52],
  [43.5, [31, 78, 206], [9, 40, 0], 57],
  [45.0, [21, 92, 280], [3, 53, 0], 60],
  [46.5, [18, 95, 304], [1, 57, 0], 60],
];

const ts = KEYS.map((k) => k[0]);
const track = (fn) => spline(ts, KEYS.map(fn));
const px = track((k) => k[1][0]), py = track((k) => k[1][1]), pz = track((k) => k[1][2]), fov = track((k) => k[3]);
let turn = 0, before = null;
const yaws = KEYS.map(([, p, l]) => {
  let a = Math.atan2(l[0] - p[0], -(l[2] - p[2]));
  if (before !== null) while (Math.abs(a + turn - before) > Math.PI) turn += a + turn > before ? -TAU : TAU;
  return (before = a + turn);
});
const yaw = spline(ts, yaws);
const pitch = track(([, p, l]) => Math.atan2(l[1] - p[1], Math.hypot(l[0] - p[0], l[2] - p[2])));

export const eye = (t) => [px(t), py(t), pz(t)];
/** Compass heading in radians: 0 looks north (-z), a quarter turn looks east (+x). */
export const heading = yaw;

/** Places the camera for film time t and returns its lens settings. */
export function poseCamera(camera, t) {
  const w = walking(t), sea = 1 - smooth(8, 10, t), gale = pulse(22.5, 24.5, 28.5, 31, t);
  const step = (t - WALK.from) * WALK.rate * TAU * 0.5;
  // breath and hands: slow, uneven, tiny
  const hand = (s) => Math.sin(t * 0.83 + s * 7) * 0.5 + Math.sin(t * 1.71 + s * 3.1) * 0.3 + Math.sin(t * 3.07 + s * 5.3) * 0.2;
  const shake = (s) => Math.sin(t * 9.1 + s * 11) * 0.5 + Math.sin(t * 14.7 + s * 4) * 0.35 + Math.sin(t * 22.3 + s * 9) * 0.15;
  const heave = sea * 0.12 * Math.sin(t * 1.3);
  camera.position.set(
    px(t) + 0.035 * w * Math.cos(step) + 0.03 * hand(1) + 0.05 * gale * shake(1),
    py(t) + 0.045 * w * -Math.abs(Math.sin(step)) + 0.03 * hand(2) + heave + 0.05 * gale * shake(2) + 0.25 * gale * swell(t) * Math.sin(t * 1.1),
    pz(t) + 0.03 * hand(3),
  );
  camera.rotation.order = 'YXZ';
  camera.rotation.set(
    pitch(t) + (0.16 * hand(4) + 0.25 * gale * shake(3) + 0.12 * w * Math.sin(step * 2)) * DEG,
    -yaw(t) + (0.2 * hand(5) + 0.22 * gale * shake(4)) * DEG,
    (0.22 * hand(6) + 0.45 * w * Math.sin(step) + 0.5 * gale * shake(5) + sea * 0.6 * Math.sin(t * 0.9)) * DEG,
  );
  camera.fov = fov(t);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}

/** Focus distance and aperture: shallow on foot and at the treehouse, deep elsewhere. */
export function lens(t) {
  const walk = pulse(10.4, 11.6, 18.2, 20.2, t), home = pulse(33.6, 36, 39.6, 40.6, t);
  return {
    focus: walk > 0 ? 7 + 14 * smooth(15, 18.5, t) : 40 - 20 * smooth(33.6, 37.5, t),
    aperture: 0.75 * walk * (1 - 0.5 * smooth(15, 18, t)) + 1.9 * home,
  };
}
