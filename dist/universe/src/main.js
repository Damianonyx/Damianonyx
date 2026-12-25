import { createFilm } from './film.js';
import { DURATION } from './timeline.js';

const SCORE = new URL('../assets/score.mp3', import.meta.url);
const LEAD = 0.25;
const canvas = document.getElementById('film');
const params = new URLSearchParams(location.search);

if (params.has('still')) {
  // Frame-by-frame mode for scripts/universe/render.mjs: nothing plays, the caller asks for frames.
  const w = +(params.get('w') ?? 1920);
  canvas.width = w;
  canvas.height = Math.round((w * 9) / 16);
  window.film = await createFilm(canvas, { samples: +(params.get('msaa') ?? 4) });
  document.documentElement.dataset.ready = '1';
} else {
  createFilm(canvas).then(play).catch((e) => {
    document.body.classList.add('still');
    console.error(e);
  });
}

async function play(film) {
  window.film = film;
  const wait = () => new Promise((r) => setTimeout(r));

  /* Compile and upload everything behind black, so nothing hitches later. */
  film.setScale(0.1);
  for (const t of [0, 9.5, 13, 17.6, 19, 26.8, 30, 35.7, 40.2, 41.6, 43.4]) {
    film.draw(t, 0);
    await wait();
  }

  /* ---- sound ---- */
  let ctx = null, buffer = null, source = null, anchor = 0;
  const startSound = () => {
    if (!buffer || !ctx || ctx.state !== 'running' || source) return;
    source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    // the file carries a quarter second of run-in and run-out around the loop
    source.loopStart = LEAD;
    source.loopEnd = LEAD + DURATION;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(1, ctx.currentTime + 0.25);
    source.connect(gain).connect(ctx.destination);
    const at = ctx.currentTime + 0.06;
    const offset = (clock(performance.now() + 60) + DURATION) % DURATION;
    source.start(at, LEAD + offset);
    anchor = at - offset;
  };
  // Loop time of the sound that is leaving the speakers right now.
  const soundTime = () => {
    const t = ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0) - anchor;
    return ((t % DURATION) + DURATION) % DURATION;
  };
  try {
    ctx = new AudioContext();
    ctx.addEventListener('statechange', startSound);
    // Browsers hold sound back until the first touch of the page; any will do.
    const wake = () => ctx.state === 'suspended' && ctx.resume();
    for (const e of ['pointerdown', 'pointerup', 'keydown', 'touchend']) addEventListener(e, wake, { passive: true });
    wake();
    fetch(SCORE).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((b) => {
      buffer = b;
      startSound();
    }).catch((e) => console.warn('Sound unavailable', e));
  } catch (e) {
    console.warn('Sound unavailable', e);
  }

  /* ---- clock ---- */
  let t0 = performance.now();
  const clock = (now) => (now - t0) / 1000;

  /* ---- picture quality steps down until 60 fps holds ---- */
  const TIERS = [[1, 4], [0.85, 4], [0.75, 2], [0.62, 2], [0.5, 0]]; // [resolution, MSAA]
  const TOP = matchMedia('(pointer: coarse)').matches ? 2 : 0; // phones and tablets start lighter
  let tier = TOP, n = 0, sum = 0, last = 0, settle = 6, first = 0, governed = true;
  const setTier = (k) => {
    tier = k;
    film.post.samples = TIERS[k][1];
    film.setScale(TIERS[k][0]);
    settle = 4;
  };
  const govern = (dt) => {
    // long gaps are a hidden tab, not a slow machine
    if (!governed || settle-- > 0 || dt > 4000) return;
    sum += dt;
    n++;
    if (sum < 750 || n < 3) return;
    const mean = sum / n;
    n = sum = 0;
    if (mean < 18.6) return;
    first ||= mean;
    if (tier < TIERS.length - 1) {
      setTier(Math.min(TIERS.length - 1, tier + (mean > 34 ? 2 : 1)));
    } else {
      governed = false;
      // cheaper frames came no faster: the display itself is capped, so give the detail back
      if (mean > first * 0.92) setTier(TOP);
    }
  };

  const frame = (now) => {
    requestAnimationFrame(frame);
    if (last) govern(now - last);
    last = now;
    let t = clock(now);
    if (source && ctx.state === 'running') {
      // steer the picture onto the sound without visible jumps
      let d = soundTime() - (((t % DURATION) + DURATION) % DURATION);
      if (d > DURATION / 2) d -= DURATION;
      if (d < -DURATION / 2) d += DURATION;
      t0 -= d * 1000 * (Math.abs(d) > 0.15 ? 1 : 0.04);
      t = clock(now);
    }
    // the very first loop fades up from black; later ones never touch it
    film.draw(Math.max(0, t), t > 2 ? 1 : Math.min(1, Math.max(0, t / 1.4)) ** 1.5);
  };
  setTier(TOP);
  film.draw(0, 0);
  settle = 6;
  t0 = performance.now();
  requestAnimationFrame(frame);
}
