// Time of day and weather, as colour: a bright morning, the storm, a violet
// clearing, and a clear night under the moon.
import * as THREE from 'three';
import { U } from './shared.js';
import { SUN, MOON } from './layout.js';
import { smooth, lerp } from './util.js';
import { STRIKES, flash, storm, night, dusk, wet, wind, windTravel, cloudTravel, lanterns } from './timeline.js';

const LOOKS = {
  day: {
    zenith: [0.075, 0.24, 0.6], horizon: [0.52, 0.73, 0.88], glow: [0.55, 0.42, 0.24], key: [4.9, 4.35, 3.45], ambS: [0.36, 0.52, 0.76], ambG: [0.3, 0.27, 0.19],
    lit: [1.22, 1.16, 1.06], dark: [0.42, 0.52, 0.66], cover: 0.44, fog: 0.00115, exposure: 0.9,
  },
  storm: {
    zenith: [0.04, 0.05, 0.062], horizon: [0.185, 0.225, 0.235], glow: [0, 0, 0], key: [0.16, 0.18, 0.2], ambS: [0.215, 0.25, 0.285], ambG: [0.075, 0.08, 0.075],
    lit: [0.165, 0.19, 0.205], dark: [0.022, 0.028, 0.037], cover: 1.12, fog: 0.0042, exposure: 1.48,
  },
  clearing: {
    zenith: [0.03, 0.045, 0.13], horizon: [0.24, 0.17, 0.22], glow: [0, 0, 0], key: [0.1, 0.12, 0.2], ambS: [0.19, 0.185, 0.285], ambG: [0.08, 0.065, 0.07],
    lit: [0.34, 0.2, 0.24], dark: [0.05, 0.05, 0.09], cover: 0.6, fog: 0.0014, exposure: 1.4,
  },
  night: {
    zenith: [0.0045, 0.0085, 0.026], horizon: [0.021, 0.036, 0.07], glow: [0.03, 0.04, 0.06], key: [0.46, 0.6, 0.92], ambS: [0.042, 0.066, 0.125], ambG: [0.016, 0.022, 0.034],
    lit: [0.075, 0.095, 0.145], dark: [0.009, 0.013, 0.026], cover: 0.2, fog: 0.0008, exposure: 1.55,
  },
};
const mix = (a, b, k) => (Array.isArray(a) ? a.map((x, i) => lerp(x, b[i], k)) : lerp(a, b, k));
const blend = (a, b, k) => Object.fromEntries(Object.keys(a).map((n) => [n, mix(a[n], b[n], k)]));

const sun = new THREE.Vector3(...SUN).normalize(), moon = new THREE.Vector3(...MOON).normalize();
/** Which lamp hangs in the sky; they swap while neither can be seen. */
export const MOONRISE = 28.6;

export function setLight(t) {
  let L = LOOKS.day;
  if (t > 18) L = blend(L, LOOKS.storm, smooth(19, 23.6, t));
  if (t > 29) L = blend(L, LOOKS.clearing, smooth(29.2, 32.4, t));
  if (t > 31) L = blend(L, LOOKS.night, smooth(31.6, 36.2, t));
  U.uTime.value = t;
  U.uKeyDir.value.copy(t < MOONRISE ? sun : moon);
  const dim = t < MOONRISE ? 1 - smooth(26, 28.4, t) : smooth(29, 33.5, t);
  U.uKeyCol.value.set(...L.key).multiplyScalar(dim);
  // from the air the eye has grown used to the dark
  const open = 1 + 1.5 * smooth(40.2, 42.6, t);
  U.uAmbS.value.set(...L.ambS).multiplyScalar(open);
  U.uAmbG.value.set(...L.ambG).multiplyScalar(open);
  U.uZenith.value.set(...L.zenith);
  U.uHorizon.value.set(...L.horizon);
  U.uGlow.value.set(...L.glow);
  U.uCloudLit.value.set(...L.lit);
  U.uCloudDark.value.set(...L.dark);
  U.uCover.value = L.cover;
  U.uFog.value = L.fog;
  U.uDusk.value.set(0.95, 0.36, 0.2).multiplyScalar(dusk(t) * 0.62);
  U.uStorm.value = storm(t);
  U.uNight.value = night(t);
  U.uCloudT.value = cloudTravel(t);
  U.uWind.value = wind(t);
  U.uWindT.value = windTravel(t) * 10;
  U.uWet.value = wet(t);
  U.uLanOn.value = lanterns(t);
  U.uFlash.value = 0;
  for (const s of STRIKES) {
    const f = flash(s, t);
    if (f > U.uFlash.value) {
      U.uFlash.value = f;
      U.uFlashDir.value.set(s.x, 0.2, s.z).normalize();
    }
  }
  return L;
}
