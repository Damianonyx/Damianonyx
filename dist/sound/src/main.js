import { createFilm } from './film.js';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('film');
const hint = document.getElementById('hint');
const has = (name) => params.has(name);
const DURATION = 45;
const WIDTHS = [1920, 1600, 1280, 960];

let film = null;
let paused = false;
let pausedT = 0;
let perfOrigin = performance.now() / 1000;
let perfT = 0;

let audioCtx = null;
let audioBuffer = null;
let audioSource = null;
let audioGain = null;
let audioLoading = null;
let audioEverStarted = false;
let useAudioClock = false;
let audioOrigin = 0;
let audioT = 0;

let pointerHadAudio = false;
let lastNow = performance.now();
let frameTimes = [];
let widthIndex = 0;
let drawErrorLogged = false;

function clampNumber(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

function setPerfTime(t) {
  perfT = t;
  perfOrigin = performance.now() / 1000;
}

function filmTime() {
  if (useAudioClock && audioCtx) return audioT + (audioCtx.currentTime - audioOrigin);
  return perfT + (performance.now() / 1000 - perfOrigin);
}

function markAudio() {
  document.documentElement.dataset.audio = '1';
  if (hint) hint.classList.add('gone');
}

function stopSource() {
  if (audioSource) {
    audioSource.onended = null;
    try { audioSource.stop(); } catch (_) { /* already stopped */ }
    try { audioSource.disconnect(); } catch (_) { /* no-op */ }
  }
  if (audioGain) {
    try { audioGain.disconnect(); } catch (_) { /* no-op */ }
  }
  audioSource = null;
  audioGain = null;
}

function startAudioAt(t) {
  if (!film || paused || !audioCtx || !audioBuffer || audioCtx.state !== 'running') return;
  stopSource();

  const offset = ((t % DURATION) + DURATION) % DURATION;
  const when = audioCtx.currentTime + 0.025;
  const src = audioCtx.createBufferSource();
  const gain = audioCtx.createGain();
  src.buffer = audioBuffer;
  src.connect(gain);
  gain.connect(audioCtx.destination);
  gain.gain.setValueAtTime(0, when);
  gain.gain.linearRampToValueAtTime(1, when + 0.3);
  src.onended = () => {
    if (audioSource === src) {
      audioSource = null;
      audioGain = null;
    }
  };

  try {
    src.start(when, offset, Math.max(0.001, DURATION - offset));
  } catch (err) {
    console.warn('[sound] could not start audio', err);
    stopSource();
    useAudioClock = false;
    setPerfTime(t);
    return;
  }

  audioSource = src;
  audioGain = gain;
  audioT = t;
  audioOrigin = when;
  useAudioClock = true;
  audioEverStarted = true;
  markAudio();
}

async function loadAudio() {
  if (!audioCtx) return;
  try {
    const response = await fetch('assets/art-of-sound.mp3');
    if (!response.ok) throw new Error('audio HTTP ' + response.status);
    const data = await response.arrayBuffer();
    audioBuffer = await audioCtx.decodeAudioData(data);
    if (audioCtx.state === 'running' && !paused && !audioSource) startAudioAt(filmTime());
  } catch (err) {
    console.warn('[sound] audio unavailable; playing silently', err);
  }
}

function unlockAudio() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = new AC();
    audioLoading = loadAudio();
  }
  if (audioCtx.state === 'closed') return;

  if (audioCtx.state === 'suspended') {
    audioCtx.resume().then(() => {
      if (audioBuffer && !paused && !audioSource) startAudioAt(filmTime());
    }).catch(() => { /* another gesture can retry */ });
  }
  if (audioBuffer && audioCtx.state === 'running' && !paused && !audioSource) {
    startAudioAt(filmTime());
  }
}

function pausePlayback() {
  if (paused) return;
  pausedT = filmTime();
  paused = true;
  stopSource();
  useAudioClock = false;
  setPerfTime(pausedT);
}

function resumePlayback() {
  if (!paused) return;
  paused = false;
  setPerfTime(pausedT);
  if (audioBuffer && audioCtx && audioCtx.state === 'running') {
    startAudioAt(pausedT);
  } else if (audioCtx) {
    unlockAudio();
  }
}

function togglePause() {
  if (paused) resumePlayback();
  else pausePlayback();
}

function restartCycle() {
  stopSource();
  useAudioClock = false;
  pausedT = 0;
  setPerfTime(0);
  if (audioBuffer && audioCtx && audioCtx.state === 'running' && !paused) startAudioAt(0);
}

function restartUser() {
  paused = false;
  restartCycle();
  if (audioCtx && audioCtx.state === 'suspended') unlockAudio();
}

function toggleFullscreen() {
  if (document.fullscreenElement) {
    Promise.resolve(document.exitFullscreen()).catch(() => {});
  } else if (document.documentElement.requestFullscreen) {
    Promise.resolve(document.documentElement.requestFullscreen()).catch(() => {});
  }
}

function onKeyDown(e) {
  const hadAudio = audioEverStarted;
  if (e.code === 'Space') {
    e.preventDefault();
    if (hadAudio) togglePause();
    else unlockAudio();
  } else if (e.code === 'KeyR') {
    e.preventDefault();
    unlockAudio();
    restartUser();
  } else if (e.code === 'KeyF') {
    e.preventDefault();
    toggleFullscreen();
  } else {
    unlockAudio();
  }
}

function installPlaybackListeners() {
  // Capture the audio state before pointerdown unlocks audio, so the first click
  // never both starts sound and immediately pauses the picture.
  canvas.addEventListener('pointerdown', () => {
    pointerHadAudio = audioEverStarted;
  }, { passive: true });
  window.addEventListener('pointerdown', unlockAudio, { passive: true });
  window.addEventListener('touchend', unlockAudio, { passive: true });
  canvas.addEventListener('click', () => {
    if (pointerHadAudio && audioEverStarted) togglePause();
  });
  window.addEventListener('keydown', onKeyDown);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !paused) pausePlayback();
  });
}

function tick(now) {
  requestAnimationFrame(tick);
  if (!film) return;
  const dt = now - lastNow;
  lastNow = now;
  if (paused) return;

  let raw = filmTime();
  if (raw >= DURATION + 1) {
    restartCycle();
    raw = filmTime();
  }
  const t = clampNumber(raw, 0, DURATION);
  try {
    film.draw(t, { samples: 1 });
  } catch (err) {
    if (!drawErrorLogged) {
      drawErrorLogged = true;
      console.error('[sound] playback draw failed', err);
    }
    return;
  }

  if (dt > 0 && dt < 250) {
    frameTimes.push(dt);
    if (frameTimes.length > 40) frameTimes.shift();
    if (frameTimes.length === 40) {
      let sum = 0;
      for (const v of frameTimes) sum += v;
      if (sum / 40 > 22 && widthIndex < WIDTHS.length - 1) {
        widthIndex++;
        film.resize(WIDTHS[widthIndex]);
        frameTimes = [];
      }
    }
  }
}

function hasWebGL2() {
  try {
    if (!window.WebGL2RenderingContext) return false;
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch (_) {
    return false;
  }
}

function setError(err) {
  const message = err && err.message ? err.message : String(err);
  document.documentElement.dataset.ready = 'error';
  document.documentElement.dataset.error = message;
  console.error('[sound] initialisation failed', err);
}

async function stillMode() {
  try {
    const only = params.has('only')
      ? params.get('only').split(',').map((s) => s.trim()).filter(Boolean)
      : null;
    const made = await createFilm(canvas, {
      width: +params.get('w') || 1920,
      msaa: +params.get('msaa') || 0,
      cpu2d: has('cpu2d'),
      only
    });
    window.film = made;
    const t = clampNumber(+params.get('t') || 0, 0, DURATION);
    made.draw(t, { samples: +params.get('samples') || 1 });
    document.documentElement.dataset.ready = '1';
  } catch (err) {
    setError(err);
  }
}

async function liveMode() {
  if (!hasWebGL2()) {
    document.body.classList.add('still');
    document.documentElement.dataset.ready = 'error';
    document.documentElement.dataset.error = 'WebGL2 is required';
    return;
  }

  installPlaybackListeners();
  try {
    film = await createFilm(canvas, { msaa: 4 });
    window.film = film;
    document.documentElement.dataset.ready = '1';
    setPerfTime(0);
    if (audioBuffer && audioCtx && audioCtx.state === 'running' && !paused) startAudioAt(filmTime());
    lastNow = performance.now();
    frameTimes = [];
    requestAnimationFrame(tick);
  } catch (err) {
    document.body.classList.add('still');
    setError(err);
  }
}

async function boot() {
  if (!canvas) {
    setError(new Error('canvas #film is missing'));
    return;
  }
  if (has('still')) await stillMode();
  else await liveMode();
}

boot();
