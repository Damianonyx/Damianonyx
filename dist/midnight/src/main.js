import { createFilm } from './film.js';
import { DURATION } from './camera.js';

const params = new URLSearchParams(location.search);
const stillMode = params.has('still');
const W = parseInt(params.get('w') || '1920', 10);
const MSAA = parseInt(params.get('msaa') || '4', 10);
const canvas = document.getElementById('film');
const STEPS = [[1, 4], [0.85, 4], [0.75, 2], [0.6, 2], [0.5, 2], [0.4, 2]];

function fail(err) {
  console.error(err);
  document.body.classList.add('still');
}

function hasWebGL2() {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch (e) { return false; }
}

async function main() {
  if (!hasWebGL2()) { fail(new Error('WebGL2 unavailable')); return; }
  try {
    if (stillMode) {
      canvas.width = W;
      canvas.height = Math.round(W * 9 / 16);
      const onlyParam = params.get('only');
      const only = onlyParam ? onlyParam.split(',').map(s => s.trim()).filter(Boolean) : null;
      const film = await createFilm(canvas, { samples: MSAA, scale: 1, only });
      window.film = film;
      document.documentElement.dataset.ready = '1';
      return;
    }

    const coarse = window.matchMedia('(pointer: coarse)').matches;
    let step = coarse ? 2 : 0;

    let pictureTime = 0;
    let lastTs = null;
    let paused = document.hidden;
    let contextLost = false;
    let audioCtx = null, audioGain = null, audioSource = null, audioBuffer = null;
    let audioStarted = false, audioAnchorCtxTime = 0, audioAnchorFilmTime = 0;
    let audioReady = false, gestureDone = false;

    // Start only once the buffer is decoded AND the context is running; a gesture
    // merely unlocks resume(), so an early click is not lost.
    function tryStartAudio() {
      if (audioStarted || !audioReady || !audioCtx || !audioSource) return;
      if (audioCtx.state !== 'running') return;
      try {
        const now = audioCtx.currentTime;
        const offset = 0.25 + (pictureTime % DURATION);
        audioSource.start(now, offset);
        audioAnchorCtxTime = now;
        audioAnchorFilmTime = pictureTime;
        audioGain.gain.setValueAtTime(0, now);
        audioGain.gain.linearRampToValueAtTime(1, now + 0.6);
        audioStarted = true;
      } catch (e) { console.warn('audio start failed', e); }
    }

    function unlockAudio() {
      if (!audioCtx) return;
      audioCtx.resume().then(tryStartAudio).catch(() => {});
    }

    function onGesture() {
      gestureDone = true;
      unlockAudio();
    }
    // Registered before createFilm so a click during load is remembered.
    window.addEventListener('pointerdown', onGesture);
    window.addEventListener('keydown', onGesture);
    window.addEventListener('touchend', onGesture);

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      contextLost = true;
      paused = true;
      fail(new Error('WebGL context lost'));
    });

    const film = await createFilm(canvas, { samples: STEPS[step][1], scale: 0.15 });
    window.film = film;

    for (let i = 0; i < 14; i++) {
      film.draw((i / 14) * DURATION, 0);
      await new Promise(r => setTimeout(r));
    }
    film.setScale(STEPS[step][0]);
    document.documentElement.dataset.ready = '1';

    async function initAudio() {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        audioCtx = new AC();
        const url = new URL('../assets/rain.mp3', import.meta.url).href;
        const resp = await fetch(url);
        if (!resp.ok) throw new Error('rain.mp3 http ' + resp.status);
        const buf = await resp.arrayBuffer();
        audioBuffer = await audioCtx.decodeAudioData(buf);
      } catch (e) {
        console.warn('rain.mp3 unavailable, running silent', e);
        audioBuffer = null;
        return;
      }
      audioGain = audioCtx.createGain();
      audioGain.gain.value = 0;
      audioGain.connect(audioCtx.destination);
      audioSource = audioCtx.createBufferSource();
      audioSource.buffer = audioBuffer;
      audioSource.loop = true;
      audioSource.loopStart = 0.25;
      audioSource.loopEnd = 45.25;
      audioSource.connect(audioGain);
      audioReady = true;
      // Autoplay allowed: start with the film; otherwise wait for a gesture.
      if (audioCtx.state === 'running') tryStartAudio();
      else unlockAudio();
    }

    let frameAccum = 0, frameCount = 0, windowStart = 0, cooldown = 0.5;

    function measure(dt) {
      if (dt > 0.5) return;
      if (cooldown > 0) { cooldown -= dt; return; }
      frameAccum += dt * 1000;
      frameCount++;
      windowStart += dt;
      if (windowStart >= 0.75) {
        const mean = frameAccum / frameCount;
        let newStep = step;
        if (mean > 34) newStep = Math.min(STEPS.length - 1, step + 2);
        else if (mean > 18.6) newStep = Math.min(STEPS.length - 1, step + 1);
        if (newStep !== step) {
          step = newStep;
          film.setScale(STEPS[step][0]);
          cooldown = 0.75;
        }
        frameAccum = 0; frameCount = 0; windowStart = 0;
      }
    }

    function frame(ts) {
      requestAnimationFrame(frame);
      if (paused || contextLost) { lastTs = null; return; }
      if (lastTs === null) { lastTs = ts; return; }
      let dt = (ts - lastTs) / 1000;
      lastTs = ts;
      if (dt < 0) dt = 0;
      measure(dt);
      pictureTime += dt;
      if (audioStarted && audioCtx && audioCtx.state === 'running') {
        const audioTime = audioAnchorFilmTime + (audioCtx.currentTime - audioAnchorCtxTime);
        const diff = audioTime - pictureTime;
        if (Math.abs(diff) > 0.15) pictureTime = audioTime;
        else pictureTime += diff * 0.05;
      }
      film.draw(pictureTime, 1);
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        paused = true;
        if (audioCtx && audioCtx.state === 'running') audioCtx.suspend();
      } else {
        paused = false;
        lastTs = null;
        if (audioCtx && audioCtx.state === 'suspended' && audioStarted) audioCtx.resume();
      }
    });

    // Do not wait for the mp3: run the film and the audio load in parallel.
    requestAnimationFrame(frame);
    initAudio().catch(e => console.warn('audio init failed', e));
  } catch (e) {
    fail(e);
  }
}

main();
