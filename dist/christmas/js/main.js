// Plays the film by itself: no controls, no text. Picture and sound share one clock.
// Browsers may refuse to start sound before the page has been touched; the film then runs
// silently and the music joins, in time, at the first tap, click or key press.
import * as THREE from 'three';
import { createFilm, DURATION } from './film.js';

const HOLD = 1.2;                          // black between showings, seconds
const SIZES = [1080, 900, 720, 540, 432];  // internal heights; 1080p unless the GPU cannot keep up
const canvas = document.getElementById('stage'), wait = ms => new Promise(r => setTimeout(r, ms)), tick = () => new Promise(r => setTimeout(r));

// --- sound -------------------------------------------------------------------------------------
const AC = window.AudioContext || window.webkitAudioContext;
const ctx = AC ? new AC({ latencyHint: 'playback' }) : null;
let track = null, source = null, sourceStart = 0; // sourceStart: context time at which film time was 0
const sound = ctx ? fetch(new URL('../audio/joy.mp3', import.meta.url)).then(r => r.arrayBuffer()).then(b => ctx.decodeAudioData(b)).then(b => { track = b; }).catch(e => console.warn('No soundtrack:', e)) : Promise.resolve();
function stopSound() { if (source) { try { source.stop(); } catch { /* not started */ } source.disconnect(); source = null; } }
function startSound(t) { // start the track so that it is at film time t right now
  stopSound(); if (!track || !ctx || ctx.state !== 'running' || t >= DURATION - .1) return;
  const g = ctx.createGain(), at = ctx.currentTime + .03, mid = t > .1; source = ctx.createBufferSource(); source.buffer = track; source.connect(g).connect(ctx.destination);
  g.gain.setValueAtTime(mid ? 0 : 1, at); if (mid) g.gain.linearRampToValueAtTime(1, at + .5);
  source.start(at, Math.max(0, t + .03)); sourceStart = at - (t + .03);
}
const heard = () => ctx.currentTime - sourceStart - (ctx.outputLatency || ctx.baseLatency || 0);

// --- picture -----------------------------------------------------------------------------------
async function main() {
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' }); } catch (e) { return recording(e); }
  let size = 0; const film = createFilm(renderer, SIZES[0] * 16 / 9, SIZES[0]); renderer.setSize(SIZES[0] * 16 / 9, SIZES[0], false);
  canvas.style.visibility = 'hidden'; // compile and upload everything before the curtain rises
  for (const t of [.6, 7, 11.7, 14, 17.6, 19, 21, 24.4, 27, 29, 31.5, 34.5, 38, 43]) { film.frame(t); await tick(); }
  await Promise.race([sound, wait(4000)]);

  let t = 0, last = performance.now(), hold = 0, seen = 0, sum = 0, before = 0, settled = false;
  const join = () => { if (!ctx) return; const go = () => { if (ctx.state === 'running' && !source && track) startSound(t); }; ctx.state === 'running' ? go() : ctx.resume().then(go); };
  if (ctx) { ctx.resume().catch(() => {}); ctx.onstatechange = () => { if (ctx.state === 'running' && !source) startSound(t); }; await wait(60); }
  sound.then(() => { if (ctx?.state === 'running' && !source) startSound(t); });
  for (const e of ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click']) addEventListener(e, () => join(), { passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { stopSound(); } else { last = performance.now(); seen = sum = 0; join(); } });

  canvas.style.visibility = ''; last = performance.now(); startSound(0);
  function loop(now) {
    requestAnimationFrame(loop); if (document.hidden) return;
    const dt = Math.max(0, now - last) / 1000; last = now;
    if (hold > 0) { hold -= dt; if (hold <= 0) { t = 0; startSound(0); } return; }
    t += Math.min(dt, .25);
    if (source && ctx.state === 'running') { const d = heard() - t; if (Math.abs(d) > .12) t = Math.max(0, heard()); else t += d * .06; } // follow the music
    if (t >= DURATION) { t = DURATION; film.frame(t); stopSound(); hold = HOLD; return; }
    film.frame(t);
    // Keep the motion smooth: lower the internal resolution while frames arrive late, and undo the
    // last step if it made no difference (a 30 Hz screen, or a limit that is not the GPU).
    if (settled) return; seen++; if (seen > 5) sum += dt; if (seen < 35 && sum < 2.5) return;
    const avg = sum / Math.max(1, seen - 5), set = i => { size = i; film.resize(SIZES[i] * 16 / 9, SIZES[i]); }; seen = sum = 0;
    if (before && avg > before * .92) { settled = true; set(size - 1); } else if (avg > 1 / 50 && size < SIZES.length - 1) { before = avg; set(size + 1); } else before = 0;
  }
  requestAnimationFrame(loop);
  window.player = { get time() { return t; }, get height() { return SIZES[size]; }, get sound() { return source ? heard() : null; } };
}

// Without WebGL 2 the page shows the finished recording instead, where one is supplied next to it.
function recording(e) {
  console.warn('WebGL is not available:', e); const v = document.createElement('video'); Object.assign(v, { src: './joy-to-the-world.mp4', autoplay: true, loop: true, muted: true, playsInline: true, controls: false }); canvas.replaceWith(v);
  for (const k of ['pointerdown', 'keydown']) addEventListener(k, () => { v.muted = false; v.play(); }, { once: true });
}

main();
