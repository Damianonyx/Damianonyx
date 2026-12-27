#!/usr/bin/env node
/* LAST EXTRACTION — demo recorder.
 * Node 22 ESM. Records the running game's demo mode to a 1920x1080 H.264 MP4
 * with the game's own procedural audio. No dependencies except Playwright
 * (resolved via createRequire) and the ffmpeg/ffprobe CLI tools.
 *
 * Determinism: seekSegment() is NOT repeatable inside one page (particles,
 * colliders and pools keep state), but a freshly loaded page with a fixed
 * seed reproduces the exact same scene every time, independent of viewport
 * size, quality and rendering. Therefore:
 *   - the game URL always carries &seed=<n> (--seed, default 7);
 *   - every video chunk runs in a freshly launched browser with a freshly
 *     loaded page and exactly ONE seekSegment() call, then the browser is
 *     closed (a worker boots before every chunk, and again on every retry);
 *   - every audio segment runs in its own fresh page (own context with the
 *     LX_AUDIO_LOG init script), one after the other;
 *   - stills that cross a segment boundary get a fresh page too.
 * Both passes write a state signature (sig_video.json / sig_audio.json)
 * using the same frame numbering so the two can be compared afterwards.
 */
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const execFileAsync = promisify(execFile);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.mp4': 'video/mp4',
  '.wav': 'audio/wav',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

/* ------------------------------------------------------------------ */
/* constants                                                           */
/* ------------------------------------------------------------------ */

const TIMEOUT_MS = 1200000; // 20 minutes for every page wait
const PROGRESS_INTERVAL_MS = 15000; // print loading progress every 15 s
const FPS = 30; // film frame rate
const STEPS_PER_FRAME = 2; // game steps (1/60 s each) per film frame
const DEFAULT_SEED = 7;
const SIG_VIDEO_FILE = 'sig_video.json';
const SIG_AUDIO_FILE = 'sig_audio.json';
const SEGMENTS_FILE = 'segments.json';
const BASE_COUNT = 6; // the six recorded scenes; extras continue the timeline
const FILM_FILE = 'film.json';
const LONG_DIR = 'film_long';

/* ------------------------------------------------------------------ */
/* args                                                                */
/* ------------------------------------------------------------------ */

function parseArgs(argv) {
  const args = {
    out: 'dist/extraction/last-extraction-demo.mp4',
    workers: Math.max(1, Math.min(4, os.cpus().length)),
    width: 1920,
    height: 1080,
    from: 0,
    to: 45,
    film: 'short',
    frames: null,
    stills: null,
    scale: null,
    keep: false,
    resume: false,
    audioOnly: false,
    videoOnly: false,
    crf: 16,
    quality: 'high',
    tex: null,
    params: null,
    seed: DEFAULT_SEED,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--out': args.out = argv[++i]; break;
      case '--film': args.film = argv[++i]; break;
      case '--workers': args.workers = parseInt(argv[++i], 10); break;
      case '--width': args.width = parseInt(argv[++i], 10); break;
      case '--height': args.height = parseInt(argv[++i], 10); break;
      case '--from': args.from = parseFloat(argv[++i]); break;
      case '--to': args.to = parseFloat(argv[++i]); break;
      case '--frames': args.frames = argv[++i]; break;
      case '--stills': args.stills = argv[++i]; break;
      case '--scale': args.scale = argv[++i]; break;
      case '--keep': args.keep = true; break;
      case '--resume': args.resume = true; break;
      case '--audio-only': args.audioOnly = true; break;
      case '--video-only': args.videoOnly = true; break;
      case '--crf': args.crf = parseInt(argv[++i], 10); break;
      case '--quality': args.quality = argv[++i]; break;
      case '--tex': args.tex = argv[++i]; break;
      case '--param': args.params = argv[++i]; break;
      case '--seed': args.seed = parseInt(argv[++i], 10); break;
      default:
        if (a.startsWith('--')) {
          console.error('Unknown option: ' + a);
          process.exit(1);
        }
        break;
    }
  }
  if (args.stills) {
    args.stills = args.stills.split(',').map((s) => parseFloat(s.trim())).filter((n) => !isNaN(n));
  }
  if (args.film !== 'short' && args.film !== 'long') {
    console.error('Error: --film must be short or long.');
    process.exit(1);
  }
  if (!(args.workers >= 1)) args.workers = 1;
  if (!(args.crf >= 0 && args.crf <= 51)) args.crf = 16;
  if (!['low', 'medium', 'high'].includes(args.quality)) {
    console.error('Error: --quality must be low, medium, or high.');
    process.exit(1);
  }
  if (args.tex !== null) {
    const t = parseInt(args.tex, 10);
    if (!(t > 0)) {
      console.error('Error: --tex must be a positive integer (pixels).');
      process.exit(1);
    }
    args.tex = t;
  }
  if (!(args.seed >= 0)) {
    console.error('Error: --seed must be a non-negative integer.');
    process.exit(1);
  }
  return args;
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function formatTime(sec) {
  sec = Math.max(0, Math.round(sec));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

function framePath(framesDir, frameIndex) {
  return path.join(framesDir, 'f' + String(frameIndex).padStart(5, '0') + '.jpg');
}

function frameExists(framesDir, frameIndex) {
  return fs.existsSync(framePath(framesDir, frameIndex));
}

function hasGpu() {
  if (process.platform === 'linux') {
    try { return fs.existsSync('/dev/dri'); } catch (e) { return false; }
  }
  return process.platform === 'darwin' || process.platform === 'win32';
}

function chromiumArgs() {
  const args = ['--autoplay-policy=no-user-gesture-required'];
  if (hasGpu()) args.push('--use-angle=default');
  if (process.getuid && process.getuid() === 0) args.push('--no-sandbox');
  args.push('--disable-dev-shm-usage');
  return args;
}

async function launchBrowser(pw) {
  return pw.chromium.launch({ headless: true, args: chromiumArgs() });
}

async function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const candidates = [];
  if (process.env.PLAYWRIGHT) candidates.push(process.env.PLAYWRIGHT);
  candidates.push('playwright');
  candidates.push('playwright-core');
  for (const c of candidates) {
    try { return require(c); } catch (e) { /* try next */ }
  }
  try {
    const { stdout } = await execFileAsync('npm', ['root', '-g']);
    const root = stdout.trim();
    for (const name of ['playwright', 'playwright-core']) {
      try { return require(path.join(root, name)); } catch (e) { /* try next */ }
    }
  } catch (e) { /* ignore */ }
  throw new Error('Cannot find Playwright. Install it with: npm install playwright');
}

/* ------------------------------------------------------------------ */
/* state signature (sync check)                                        */
/* ------------------------------------------------------------------ */

/* Evaluated inside the page. Must stay byte-identical in the video and
 * the audio pass: same inputs, same order, same rounding. */
const SIG_FN = `(() => {
  const LX = window.LX;
  const G = LX && LX.G;
  if (!G) return 0;
  const nums = [];
  const push = (v) => nums.push(v);
  const player = G.player;
  const camera = G.camera;
  const boss = G.boss;
  if (player) {
    if (player.pos) { push(player.pos.x); push(player.pos.z); }
    push(player.hp);
    push(player.aimYaw);
  }
  if (camera) {
    if (camera.position) { push(camera.position.x); push(camera.position.y); push(camera.position.z); }
    if (camera.quaternion) { push(camera.quaternion.x); push(camera.quaternion.y); }
  }
  if (boss) {
    push(boss.hp);
    if (boss.pos) { push(boss.pos.x); push(boss.pos.z); }
  }
  const list = (G.zombies && G.zombies.list) || [];
  for (let i = 0; i < list.length; i++) {
    const z = list[i];
    if (!z || z.dead) continue;
    if (z.pos) { push(z.pos.x); push(z.pos.z); }
  }
  let h = 7;
  for (let i = 0; i < nums.length; i++) {
    h = (h * 31 + Math.round((Number(nums[i]) || 0) * 1e4)) | 0;
  }
  return h;
})()`;

async function readJsonFile(file) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch (e) {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* films                                                               */
/* ------------------------------------------------------------------ */

/* Read window.LX.demo.FILMS from a fresh page. */
async function readFilms(page) {
  return page.evaluate(() => window.LX.demo.FILMS);
}

/* Clip list of one film in film order, with absolute start times on the
 * SEGMENTS timeline.  A clip is { scene, to? }; `to` ends it early. */
function buildClips(films, segments, filmName) {
  const order = films[filmName];
  if (!Array.isArray(order)) throw new Error('No film order: ' + filmName);
  const byId = new Map();
  for (const s of segments) byId.set(s.id, s);
  const clips = [];
  let start = 0;
  for (const c of order) {
    const seg = byId.get(c.scene);
    if (!seg) throw new Error('Unknown scene: ' + c.scene);
    const full = seg.end - seg.start;
    const dur = (typeof c.to === 'number' && isFinite(c.to)) ? Math.min(c.to, full) : full;
    if (!(dur > 0)) throw new Error('Clip has no length: ' + c.scene);
    clips.push({ scene: c.scene, start, end: start + dur, dur, segStart: seg.start, segEnd: seg.end });
    start += dur;
  }
  return clips;
}

function filmDuration(clips) {
  return clips.length > 0 ? clips[clips.length - 1].end : 0;
}

/* Frame range of one clip on the SEGMENTS timeline: the clip's first frame
 * is the frame of its scene at segStart, i.e. frame = round(segStart*30),
 * and its i-th frame is first + i.  clip.start is the time on the FILM
 * timeline and is not a frame number of the SEGMENTS timeline. */
function clipFrames(clip) {
  const first = Math.round(clip.segStart * FPS);
  const count = Math.round(clip.dur * FPS);
  return { first, count };
}

function printClips(clips, filmName, duration) {
  console.log('Film "' + filmName + '": ' + clips.length + ' clips, ' + duration.toFixed(1) + ' s');
  for (const c of clips) {
    console.log('  ' + c.start.toFixed(1).padStart(5) + 's  ' + c.scene + (c.dur < c.segEnd - c.segStart ? ' (to ' + c.dur + 's)' : ''));
  }
}

/* Long film only: a directory of symlinks f%05d.jpg in film order, pointing at
 * the frames of the SEGMENTS timeline.  The source of a clip's i-th frame is
 * the SEGMENTS-timeline frame first + i (first = round(segStart*30), see
 * clipFrames()); the link name simply counts up in film order, so the film
 * sequence is contiguous even where clips repeat a scene or skip frames.
 * Emptied first. */
async function buildFilmDir(framesDir, clips) {
  const dir = path.join(framesDir, LONG_DIR);
  await fsp.rm(dir, { recursive: true, force: true });
  await fsp.mkdir(dir, { recursive: true });
  let index = 0;
  for (const clip of clips) {
    const { first, count } = clipFrames(clip);
    for (let i = 0; i < count; i++) {
      const frameIndex = first + i;
      const target = path.join(framesDir, 'f' + String(frameIndex).padStart(5, '0') + '.jpg');
      const link = path.join(dir, 'f' + String(index).padStart(5, '0') + '.jpg');
      // The links live in the film_long/ sub-folder, so the relative target
      // has to step out of it; a bare basename would point at the link itself.
      const relTarget = path.join('..', path.basename(target));
      try {
        await fsp.stat(target);
      } catch (e) {
        throw new Error('Missing source frame for clip "' + clip.scene + '": frame ' + frameIndex + ' (' + target + ')');
      }
      let ok = false;
      try {
        await fsp.symlink(relTarget, link);
        ok = true;
      } catch (e) { /* fall through to a copy */ }
      if (!ok) await fsp.copyFile(target, link);
      index++;
    }
  }
  return dir;
}

async function writeJsonFile(file, data) {
  const tmp = file + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(data));
  await fsp.rename(tmp, file);
}

/* Merge { frame: sig } maps and write atomically, so --resume keeps the
 * signatures of the chunks that were already recorded.
 *
 * Several workers call this at the same time for the same file, so the
 * read-modify-write cycles are serialised through a module-level promise
 * chain: each call appends its own operation and returns its own result.
 * The chain is re-seeded after every operation, so a rejection neither
 * loses the later calls nor blocks them. */
let sigQueue = Promise.resolve();

function mergeSigFile(file, entries) {
  const run = sigQueue.then(async () => {
    const data = (await readJsonFile(file)) || {};
    for (const k of Object.keys(entries)) data[k] = entries[k];
    await writeJsonFile(file, data);
  });
  // Whatever happens, the next call starts from a resolved promise.
  sigQueue = run.catch(() => {});
  return run;
}

/* Compare the two signature files on their common frames. Differences
 * are a warning on stderr, never an abort.
 *
 * Both passes write their signatures keyed by the frame number of the
 * SEGMENTS timeline (the video pass captures film frame first + i of a
 * clip, the audio pass keys the state after s steps as segStartFrame + s - 1
 * for every segment, including segment 0), so the same keys mean the same
 * state in both files.  For the long film that is the scene timeline, not
 * the contiguous film order of film_long/ (the two only differ where clips
 * repeat a scene or skip frames, and there the film-order number would
 * label a different state on each side). */
async function compareSignatures(framesDir) {
  const videoFile = path.join(framesDir, SIG_VIDEO_FILE);
  const audioFile = path.join(framesDir, SIG_AUDIO_FILE);
  if (!fs.existsSync(videoFile) || !fs.existsSync(audioFile)) return;
  const video = (await readJsonFile(videoFile)) || {};
  const audio = (await readJsonFile(audioFile)) || {};
  const common = Object.keys(video).filter((k) => Object.prototype.hasOwnProperty.call(audio, k));
  if (common.length === 0) {
    console.log('Sync check: no common frames');
    return;
  }
  common.sort((a, b) => Number(a) - Number(b));
  let identical = 0;
  const diffs = [];
  for (const k of common) {
    if (video[k] === audio[k]) identical++;
    else diffs.push(Number(k));
  }
  console.log('Sync check: ' + identical + ' of ' + common.length + ' frames identical');
  if (diffs.length > 0) {
    console.error('Sync check: first differing frames: ' + diffs.slice(0, 5).join(', '));
  }
}

/* ------------------------------------------------------------------ */
/* static server                                                       */
/* ------------------------------------------------------------------ */

function startServer(distDir, framesDir) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, 'http://localhost');
        if (req.method === 'PUT' && url.pathname.startsWith('/__upload/')) {
          const filename = path.basename(url.pathname.slice('/__upload/'.length));
          if (!filename) { res.writeHead(400); res.end('bad filename'); return; }
          const filepath = path.join(framesDir, filename);
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const buf = Buffer.concat(chunks);
          if (buf.length === 0) {
            res.writeHead(400); res.end('empty upload'); return;
          }
          // Write to a temporary name and rename atomically so an
          // interrupted run never leaves a half file behind.
          const tmpFilepath = filepath + '.tmp';
          await fsp.writeFile(tmpFilepath, buf);
          await fsp.rename(tmpFilepath, filepath);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, size: buf.length }));
          return;
        }
        if (req.method === 'GET' || req.method === 'HEAD') {
          let pathname = decodeURIComponent(url.pathname);
          if (pathname.endsWith('/')) pathname += 'index.html';
          const filepath = path.join(distDir, pathname);
          const resolved = path.resolve(filepath);
          const root = path.resolve(distDir);
          if (!resolved.startsWith(root + path.sep) && resolved !== root) {
            res.writeHead(403); res.end('forbidden'); return;
          }
          try {
            const stat = await fsp.stat(resolved);
            if (stat.isDirectory()) {
              const idx = path.join(resolved, 'index.html');
              const data = await fsp.readFile(idx);
              res.writeHead(200, { 'Content-Type': MIME['.html'] });
              res.end(data);
            } else {
              const ext = path.extname(resolved).toLowerCase();
              const type = MIME[ext] || 'application/octet-stream';
              res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size });
              if (req.method === 'HEAD') { res.end(); return; }
              fs.createReadStream(resolved).pipe(res);
            }
          } catch (e) {
            res.writeHead(404); res.end('not found');
          }
          return;
        }
        res.writeHead(405); res.end('method not allowed');
      } catch (e) {
        res.writeHead(500); res.end('server error');
      }
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

/* ------------------------------------------------------------------ */
/* page setup                                                          */
/* ------------------------------------------------------------------ */

async function waitForGame(page, gameUrl) {
  // Navigate with the 20-minute timeout.
  await page.goto(gameUrl, { waitUntil: 'load', timeout: TIMEOUT_MS });
  // While waiting for the game to become ready, print the loading
  // progress text every 15 seconds.
  const progressTimer = setInterval(async () => {
    try {
      const text = await page.evaluate(() => {
        const el = document.querySelector('#loading, .loading, #loader, .loader');
        if (el) return el.textContent.trim();
        const LX = window.LX;
        if (LX && LX.loadingText) return LX.loadingText;
        if (LX && LX.progress) return String(LX.progress);
        return null;
      });
      if (text) console.log('[loading] ' + text);
      else console.log('[loading] waiting for game...');
    } catch (e) {
      console.log('[loading] waiting for game...');
    }
  }, PROGRESS_INTERVAL_MS);
  try {
    await page.waitForFunction(() => window.LX && (window.LX.ready || window.LX.error), { timeout: TIMEOUT_MS });
  } finally {
    clearInterval(progressTimer);
  }
  const err = await page.evaluate(() => window.LX && window.LX.error);
  if (err) throw new Error('Game error: ' + err);
}

async function installCapture(page) {
  await page.evaluate((sigSrc) => {
    if (window.LX && !window.LX.demo) window.LX.startDemo();
    window.__lxCaptureFrame = async (frameIndex, W, H, doStep) => {
      const LX = window.LX;
      // The WebGL drawing buffer is cleared after compositing, so a
      // render() from a previous evaluate() is gone by the time we
      // drawImage() here. Always render in the same synchronous task,
      // immediately before drawImage().
      if (doStep) { LX.step(1 / 60, 2); LX.render(); }
      else { LX.render(); }
      // Signature of the state that was just drawn: right after the
      // step, before the next one. Identical code in the audio pass.
      const sig = (0, eval)(sigSrc);
      const canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = H;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(LX.viewCanvas, 0, 0, W, H);
      ctx.drawImage(LX.hudCanvas, 0, 0, W, H);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.96));
      const buf = await blob.arrayBuffer();
      const filename = 'f' + String(frameIndex).padStart(5, '0') + '.jpg';
      const resp = await fetch('/__upload/' + filename, { method: 'PUT', body: buf });
      if (!resp.ok) throw new Error('Upload failed: ' + resp.status);
      return sig;
    };
  }, SIG_FN);
}

async function setupPage(page, gameUrl) {
  page.setDefaultTimeout(TIMEOUT_MS);
  await waitForGame(page, gameUrl);
  await installCapture(page);
}

/* ------------------------------------------------------------------ */
/* video                                                               */
/* ------------------------------------------------------------------ */

/* Split every segment into ceil(length / 90) equal parts of whole
 * frames, then clip the lot to [--from, --to].  For the long film the
 * limits are the clips of the film: only frames some clip needs are
 * recorded, and --from/--to are ignored. */
function buildJobs(segments, args, clips) {
  const long = args.film === 'long';
  const startFrame = long ? 0 : Math.round(args.from * FPS);
  const endFrame = long ? Infinity : Math.round(args.to * FPS);
  const wanted = new Array(segments.length).fill(null);
  if (long) {
    for (const clip of clips) {
      const { first, count } = clipFrames(clip);
      const idx = segments.findIndex((s) => s.id === clip.scene);
      if (idx < 0 || count <= 0) continue;
      const w = wanted[idx] || (wanted[idx] = { first: Infinity, last: -1 });
      if (first < w.first) w.first = first;
      if (first + count - 1 > w.last) w.last = first + count - 1;
    }
  }
  const jobs = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const segStartFrame = Math.round(seg.start * FPS);
    const segEndFrame = Math.round(seg.end * FPS);
    const segLen = segEndFrame - segStartFrame;
    if (segLen <= 0) continue;
    const parts = Math.max(1, Math.ceil(segLen / 90));
    const bounds = [];
    for (let p = 0; p <= parts; p++) bounds.push(segStartFrame + Math.floor((segLen * p) / parts));
    for (let p = 0; p < parts; p++) {
      let chunkStart = Math.max(startFrame, bounds[p]);
      let chunkEnd = Math.min(endFrame, bounds[p + 1]);
      if (long) {
        const w = wanted[i];
        if (!w) continue;
        chunkStart = Math.max(chunkStart, w.first);
        chunkEnd = Math.min(chunkEnd, w.last + 1);
      }
      if (chunkStart >= chunkEnd) continue;
      jobs.push({
        segIndex: i,
        segStart: seg.start,
        firstFrame: chunkStart,
        frameCount: chunkEnd - chunkStart,
      });
    }
  }
  return jobs;
}

/* Frame numbering, identical in the video and the audio pass:
 * segment 0 starts at film frame 0, so its frame i is captured after i
 * steps; every other segment starts at segStart > 0, so its frame
 * segStart + i is captured after i + 1 steps (the first frame of the
 * film itself is captured without any step). */
function frameStepCount(job, i) {
  return job.segIndex === 0 ? i : i + 1;
}

/* Run one chunk in the given fresh page: exactly ONE seekSegment() call,
 * then step/capture every frame of the chunk. Returns { frame: sig }. */
async function processChunk(page, job, framesDir, args) {
  const W = args.width, H = args.height;
  await page.evaluate((segIndex) => {
    window.LX.demo.seekSegment(segIndex);
    window.LX.demo.holdSegment = true;
  }, job.segIndex);
  // Only frames that are missing on disk need a picture. Trim the chunk to
  // the first..last missing frame: everything before the first missing frame
  // still has to be stepped (and advanced) to reach the right state, but it
  // does not need a render/capture. The chunk that starts at frame 0 keeps its
  // start (frame 0 is the untouched state and is always wanted) and is only
  // trimmed at its end.
  let firstFrame = job.firstFrame;
  let frameCount = job.frameCount;
  if (firstFrame !== 0) {
    let firstMissing = -1;
    let lastMissing = -1;
    for (let f = firstFrame; f < firstFrame + frameCount; f++) {
      if (!frameExists(framesDir, f)) {
        if (firstMissing < 0) firstMissing = f;
        lastMissing = f;
      }
    }
    if (firstMissing < 0) return {};
    firstFrame = firstMissing;
    frameCount = lastMissing - firstMissing + 1;
  } else {
    let lastMissing = 0;
    for (let f = firstFrame; f < firstFrame + frameCount; f++) {
      if (!frameExists(framesDir, f)) lastMissing = f;
    }
    frameCount = lastMissing - firstFrame + 1;
  }
  const segStartFrame = Math.round(job.segStart * FPS);
  const sigs = {};

  if (firstFrame === 0) {
    // Warm-up renders (shaders, textures, HUD caches) happen in their own
    // evaluate(); the capture render must happen in the same synchronous
    // task as drawImage() or the drawing buffer is already cleared.
    await page.evaluate(() => { for (let i = 0; i < 4; i++) window.LX.render(); });
    if (!frameExists(framesDir, 0)) {
      sigs[0] = await page.evaluate(([f, w, h]) => window.__lxCaptureFrame(f, w, h, false), [0, W, H]);
    } else {
      await page.evaluate(() => { window.LX.render(); });
    }
    for (let i = 1; i < frameCount; i++) {
      if (!frameExists(framesDir, i)) {
        sigs[i] = await page.evaluate(([f, w, h]) => window.__lxCaptureFrame(f, w, h, true), [i, W, H]);
      } else {
        await page.evaluate(() => { window.LX.step(1 / 60, 2); window.LX.render(); });
      }
    }
  } else {
    // Fast-forward to the frame before the first wanted frame. With
    // a = firstFrame - segStartFrame the first captured frame needs
    // frameStepCount(job, a) steps (a in segment 0, a + 1 elsewhere),
    // so exactly frameStepCount(job, a) - 1 steps must run before the
    // first capture step. Of those, the last min(4, total) are done one
    // by one with a render so the state is exact; the rest is done in
    // one step() call without rendering.
    const a = firstFrame - segStartFrame;
    const total = Math.max(0, frameStepCount(job, a) - 1);
    const warmup = Math.min(4, total);
    const bulk = total - warmup;
    if (bulk > 0) {
      // One evaluate() so the page is not round-tripped once per frame. Each
      // skipped picture steps the simulation and then advances the part of
      // render() that is driven by time (eye adaptation, light fades, flash
      // decay) without drawing, so the chunk opens in the same state it would
      // after the same number of rendered frames.
      await page.evaluate(([n, steps]) => {
        for (let i = 0; i < n; i++) {
          window.LX.step(1 / 60, steps);
          window.LX.G.gfx.advance(window.LX.G);
        }
      }, [bulk, STEPS_PER_FRAME]);
    }
    for (let i = 0; i < warmup; i++) {
      await page.evaluate(() => { window.LX.step(1 / 60, 2); window.LX.render(); });
    }
    for (let i = 0; i < frameCount; i++) {
      const frameIndex = firstFrame + i;
      if (!frameExists(framesDir, frameIndex)) {
        sigs[frameIndex] = await page.evaluate(([f, w, h]) => window.__lxCaptureFrame(f, w, h, true), [frameIndex, W, H]);
      } else {
        await page.evaluate(() => { window.LX.step(1 / 60, 2); window.LX.render(); });
      }
    }
  }
  return sigs;
}

async function openWorkerPage(browser, gameUrl) {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await context.newPage();
  await setupPage(page, gameUrl);
  return { context, page };
}

/* Boot a fresh browser + page for one chunk. A failed boot is retried
 * once with a brand new browser. */
async function bootFreshPage(pw, gameUrl) {
  let browser = await launchBrowser(pw);
  try {
    const handle = await openWorkerPage(browser, gameUrl);
    return { browser, context: handle.context, page: handle.page };
  } catch (err) {
    try { await browser.close(); } catch (e) { /* ignore */ }
    browser = await launchBrowser(pw);
    const handle = await openWorkerPage(browser, gameUrl);
    return { browser, context: handle.context, page: handle.page };
  }
}

async function closeFreshPage(handle) {
  if (!handle) return;
  try { await handle.context.close(); } catch (e) { /* ignore */ }
  try { await handle.browser.close(); } catch (e) { /* ignore */ }
}

async function worker(id, pw, gameUrl, framesDir, args, state) {
  // Only worker 0 reads the segments, and it reads them from the first
  // page it boots (reading SEGMENTS changes nothing, so that page may
  // also serve its first chunk). The other workers wait for state.ready
  // before touching state.jobs.
  if (id === 0) {
    let segments = state.segments;
    if (!segments && args.resume) {
      // --resume: the segments may already be cached, in which case no
      // browser has to be booted just to read them.
      const cached = await readJsonFile(path.join(framesDir, SEGMENTS_FILE));
      if (Array.isArray(cached)) segments = cached;
    }
    if (!segments) {
      let handle = null;
      try {
        handle = await bootFreshPage(pw, gameUrl);
        segments = await handle.page.evaluate(() => window.LX.demo.SEGMENTS);
        await writeJsonFile(path.join(framesDir, SEGMENTS_FILE), segments);
        state.jobs = buildJobs(segments, args, args.clips);
        state.total = state.jobs.reduce((s, j) => s + j.frameCount, 0);
        state.startTime = Date.now();
        console.log('Recording ' + state.total + ' video frames in ' + state.jobs.length + ' chunks using ' + args.workers + ' worker(s)...');
        // The first chunk can reuse this page: it has exactly one
        // seekSegment() call in it, and nothing else has run yet.
        if (state.jobs.length > 0) state.firstPage = handle;
        else await closeFreshPage(handle);
      } catch (err) {
        if (handle) await closeFreshPage(handle);
        state.readyReject(err);
        throw err;
      }
    } else {
      state.jobs = buildJobs(segments, args, args.clips);
      state.total = state.jobs.reduce((s, j) => s + j.frameCount, 0);
      state.startTime = Date.now();
      console.log('Recording ' + state.total + ' video frames in ' + state.jobs.length + ' chunks using ' + args.workers + ' worker(s)...');
    }
    state.readyResolve();
  } else {
    await state.ready;
  }

  while (true) {
    const jobIndex = state.nextJob++;
    if (jobIndex >= state.jobs.length) break;
    const job = state.jobs[jobIndex];
    // --resume: skip chunks whose frames all exist without booting a
    // browser at all. buildJobs has no frames array, so the frame range
    // is derived from firstFrame + frameCount.
    let allExist = true;
    for (let f = job.firstFrame; f < job.firstFrame + job.frameCount; f++) {
      if (!frameExists(framesDir, f)) { allExist = false; break; }
    }
    if (args.resume && allExist) {
      state.framesDone += job.frameCount;
      printProgress(id, state);
      continue;
    }
    // Every chunk gets its own freshly launched browser and freshly
    // loaded page, so the single seekSegment() call in it reproduces
    // exactly the same scene as in any other worker.
    let handle = (id === 0 && state.firstPage) ? state.firstPage : null;
    if (handle) state.firstPage = null;
    let retries = 0;
    while (retries < 3) {
      if (!handle) handle = await bootFreshPage(pw, gameUrl);
      try {
        const sigs = await processChunk(handle.page, job, framesDir, args);
        await mergeSigFile(path.join(framesDir, SIG_VIDEO_FILE), sigs);
        break;
      } catch (err) {
        retries++;
        console.error('[worker ' + id + '] chunk ' + jobIndex + ' failed (attempt ' + retries + '/3): ' + err.message);
        await closeFreshPage(handle);
        handle = null;
        if (retries >= 3) throw err;
        // The renderer may be in a bad state after a failed chunk: the
        // retry boots a completely new browser and page.
      }
    }
    if (handle) await closeFreshPage(handle);
    state.framesDone += job.frameCount;
    // Print progress after every finished chunk.
    printProgress(id, state);
  }
}

function printProgress(id, state) {
  const now = Date.now();
  const elapsed = (now - state.startTime) / 1000;
  const spf = elapsed / Math.max(1, state.framesDone);
  const eta = (state.total - state.framesDone) * spf;
  console.log('[worker ' + id + '] ' + state.framesDone + '/' + state.total + ' frames (' + ((state.framesDone / state.total) * 100).toFixed(1) + '%), ' + spf.toFixed(3) + ' s/frame, ETA ' + formatTime(eta));
}

async function runVideo(pw, gameUrl, framesDir, args) {
  let readyResolve = null;
  let readyReject = null;
  const ready = new Promise((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  // All workers are started at once; only worker 0 builds state.jobs.
  // Attach a catch handler so a rejection before any worker awaits
  // ready never surfaces as an unhandled rejection.
  ready.catch(() => {});
  const state = {
    jobs: null,
    total: 0,
    nextJob: 0,
    framesDone: 0,
    startTime: 0,
    ready,
    readyResolve,
    readyReject,
    firstPage: null,
    segments: args.segments || null,
  };
  try {
    await Promise.all(Array.from({ length: args.workers }, (_, i) => worker(i, pw, gameUrl, framesDir, args, state)));
  } finally {
    if (state.firstPage) await closeFreshPage(state.firstPage);
  }
  console.log('Video recording complete.');
}

/* ------------------------------------------------------------------ */
/* audio                                                               */
/* ------------------------------------------------------------------ */

/* Play one segment in its own fresh page and return its event log.
 * The page is closed by the caller. */
async function captureSegmentAudio(page, seg, segIndex, opts) {
  const o = opts || {};
  const segStart = o.segStart !== undefined ? o.segStart : seg.start;
  const segEnd = o.segEnd !== undefined ? o.segEnd : seg.end;
  const filmStart = o.filmStart || 0;
  const frames = Math.round((segEnd - segStart) * FPS);
  await page.evaluate((idx) => {
    window.LX.demo.seekSegment(idx);
    window.LX.demo.holdSegment = true;
  }, segIndex);
  const sigs = await page.evaluate(async ([n, sStart, isFirst, sigSrc]) => {
    const LX = window.LX;
    const sigs = {};
    // Film frame numbering, identical to the video pass: segment 0
    // starts at film frame 0, so the state after s steps (s = 0..n-1)
    // is film frame s; every other segment starts at segStartFrame, so
    // the state after s steps (s = 1..n) is film frame segStartFrame+s-1.
    // All n frames are stepped in every segment. Only segment 0 has a
    // frame before its first step: film frame 0, the untouched state.
    // Every other segment's first film frame is captured after one step.
    if (isFirst) sigs[String(sStart)] = (0, eval)(sigSrc);
    for (let s = 1; s <= n; s++) {
      LX.step(1 / 60, 2);
      const frame = isFirst ? s : sStart + s - 1;
      if (frame < sStart + n) sigs[String(frame)] = (0, eval)(sigSrc);
    }
    LX.render();
    return sigs;
  }, [frames, Math.round(segStart * FPS), segStart === 0, SIG_FN]);
  const raw = await page.evaluate(() => window.LX_AUDIO_LOG);
  const log = raw.map((e) => {
    // Clamp every event time into the clip and re-base the voice ids so ids
    // from different pages can never collide.  For the long film the clip
    // time is then moved from scene time to film time.
    let t = Math.min(segEnd, Math.max(segStart, e.t));
    if (o.filmTime) t = t - segStart + filmStart;
    const id = (e.id === null || e.id === undefined) ? e.id : e.id + (segIndex + 1) * 1000000;
    return { ...e, t, id };
  });
  // Every looping voice that is still playing at the end of the clip gets an
  // explicit stop just before the clip boundary.
  const stopped = new Set();
  for (const e of log) {
    if (e.op === 'stop') stopped.add(e.id);
  }
  const stopT = o.filmTime ? filmStart + (segEnd - segStart) - 0.02 : segEnd - 0.02;
  for (const e of log) {
    if (e.op === 'play' && e.loop === true && !stopped.has(e.id)) {
      log.push({ t: stopT, op: 'stop', id: e.id });
    }
  }
  return { log, sigs };
}

async function runAudio(pw, gameUrl, framesDir, args) {
  const long = args.film === 'long';
  let segments = null;
  if (args.resume) {
    const cached = await readJsonFile(path.join(framesDir, SEGMENTS_FILE));
    if (Array.isArray(cached)) segments = cached;
  }
  let films = null;
  if (long && args.resume) {
    films = await readJsonFile(path.join(framesDir, FILM_FILE));
  }
  if (!segments || (long && !films)) {
    // Read the segments (and the film orders) from a throwaway page; it is
    // closed straight away, every clip is played in its own fresh page below.
    const browser = await launchBrowser(pw);
    try {
      const handle = await openWorkerPage(browser, gameUrl);
      if (!segments) segments = await handle.page.evaluate(() => window.LX.demo.SEGMENTS);
      if (long && !films) films = await readFilms(handle.page);
      await handle.context.close();
    } finally {
      try { await browser.close(); } catch (e) { /* ignore */ }
    }
    await writeJsonFile(path.join(framesDir, SEGMENTS_FILE), segments);
    if (long && films) await writeJsonFile(path.join(framesDir, FILM_FILE), films);
  }
  const clips = long ? buildClips(films, segments, 'long') : null;
  const duration = long ? filmDuration(clips) : 45;
  if (long) printClips(clips, 'long', duration);

  console.log('Playing demo for audio capture...');
  const allLog = [];
  const allSigs = {};
  // The browser/context/page of the LAST clip are kept open: the offline mix
  // is rendered and uploaded in that very page. Every other clip is closed as
  // soon as its events are collected.
  let lastBrowser = null;
  let lastContext = null;
  let lastPage = null;
  // Short film: one entry per segment, exactly as before.  Long film: one
  // entry per clip, in film order, with the clip's scene-time window and its
  // film start time.
  const units = long
    ? clips.map((c) => ({ segIndex: segments.findIndex((s) => s.id === c.scene), segStart: c.segStart, segEnd: c.segStart + c.dur, filmStart: c.start, label: c.scene }))
    : segments.map((s, i) => ({ segIndex: i, segStart: s.start, segEnd: s.end, filmStart: 0, label: 'segment ' + i }));
  try {
    for (let u = 0; u < units.length; u++) {
      const unit = units[u];
      const seg = segments[unit.segIndex];
      const isLast = u === units.length - 1;
      // One fresh browser, one fresh context (with the audio log init
      // script) and one fresh page per clip: exactly one seekSegment() call
      // in each.
      const browser = await launchBrowser(pw);
      let context = null;
      let page = null;
      try {
        context = await browser.newContext({ viewport: { width: args.width, height: args.height } });
        await context.addInitScript(() => { window.LX_AUDIO_LOG = []; });
        page = await context.newPage();
        page.setDefaultTimeout(TIMEOUT_MS);
        await waitForGame(page, gameUrl);
        await page.evaluate(async () => { if (window.LX && !window.LX.demo) await window.LX.startDemo(); });
        const res = await captureSegmentAudio(page, seg, unit.segIndex, {
          segStart: unit.segStart,
          segEnd: unit.segEnd,
          filmStart: unit.filmStart,
          filmTime: long,
        });
        for (const e of res.log) allLog.push(e);
        Object.assign(allSigs, res.sigs);
        console.log('[audio] ' + unit.label + ' (' + unit.segStart + '-' + unit.segEnd + 's): ' + res.log.length + ' events');
        if (isLast) {
          lastBrowser = browser;
          lastContext = context;
          lastPage = page;
        }
      } finally {
        if (!isLast) {
          try { if (context) await context.close(); } catch (e) { /* ignore */ }
          try { await browser.close(); } catch (e) { /* ignore */ }
        }
      }
    }

    // Stable sort by time: events of different pages are interleaved in
    // clip order, and equal times keep their insertion order.
    allLog.sort((a, b) => a.t - b.t);
    console.log('Audio log collected: ' + allLog.length + ' events. Rendering offline mix...');
    if (!lastPage) throw new Error('No audio page was created');
    await lastPage.evaluate(async ([log, dur]) => {
      const mod = await import('/extraction/src/audio/engine.js');
      const buf = await mod.renderLog(log, dur, 0, 48000);
      const wav = encodeWav(buf);
      await fetch('/__upload/audio.wav', { method: 'PUT', body: wav });
      function encodeWav(buffer) {
        const numCh = buffer.numberOfChannels;
        const len = buffer.length * numCh * 2;
        const ab = new ArrayBuffer(44 + len);
        const view = new DataView(ab);
        const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
        writeStr(0, 'RIFF');
        view.setUint32(4, 36 + len, true);
        writeStr(8, 'WAVE');
        writeStr(12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, numCh, true);
        view.setUint32(24, buffer.sampleRate, true);
        view.setUint32(28, buffer.sampleRate * numCh * 2, true);
        view.setUint16(32, numCh * 2, true);
        view.setUint16(34, 16, true);
        writeStr(36, 'data');
        view.setUint32(40, len, true);
        let off = 44;
        const chans = [];
        for (let c = 0; c < numCh; c++) chans.push(buffer.getChannelData(c));
        for (let i = 0; i < buffer.length; i++) {
          for (let c = 0; c < numCh; c++) {
            let s = Math.max(-1, Math.min(1, chans[c][i]));
            view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
            off += 2;
          }
        }
        return new Blob([ab], { type: 'audio/wav' });
      }
    }, [allLog, duration]);
    await mergeSigFile(path.join(framesDir, SIG_AUDIO_FILE), allSigs);
  } finally {
    try { if (lastContext) await lastContext.close(); } catch (e) { /* ignore */ }
    try { if (lastBrowser) await lastBrowser.close(); } catch (e) { /* ignore */ }
  }

  const rawWav = path.join(framesDir, 'audio.wav');
  const normWav = path.join(framesDir, 'audio_norm.wav');
  const fadeStart = Math.max(0, duration - 0.5);
  console.log('Normalising audio with ffmpeg loudnorm...');
  await execFileAsync('ffmpeg', [
    '-y', '-i', rawWav,
    '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11,afade=t=out:st=' + fadeStart + ':d=0.5',
    '-ar', '48000', '-ac', '2', normWav,
  ]);
  console.log('Audio normalised: ' + normWav);
  return normWav;
}

/* ------------------------------------------------------------------ */
/* stills                                                              */
/* ------------------------------------------------------------------ */

async function runStills(pw, gameUrl, framesDir, args) {
  // Write stills to <out without extension>_stills/t<seconds>.jpg
  const outBase = args.out.replace(/\.[^/.]+$/, '');
  const stillsDir = outBase + '_stills';
  await fsp.mkdir(stillsDir, { recursive: true });

  let segments = null;
  if (args.resume) {
    const cached = await readJsonFile(path.join(framesDir, SEGMENTS_FILE));
    if (Array.isArray(cached)) segments = cached;
  }

  const times = args.stills.slice().sort((a, b) => a - b);
  let handle = null;
  let currentSeg = -1;
  let lastFrame = -1;
  try {
    for (let i = 0; i < times.length; i++) {
      const t = times[i];
      const frame = Math.round(t * FPS);
      if (!segments) {
        handle = await bootFreshPage(pw, gameUrl);
        segments = await handle.page.evaluate(() => window.LX.demo.SEGMENTS);
        await writeJsonFile(path.join(framesDir, SEGMENTS_FILE), segments);
      }
      let segIndex = 0;
      for (let s = 0; s < segments.length; s++) {
        if (t >= segments[s].start && t < segments[s].end) { segIndex = s; break; }
      }
      // A still that belongs to another segment than the previous one
      // needs a fresh page: seekSegment() is not repeatable in one page.
      if (!handle || segIndex !== currentSeg) {
        if (handle) await closeFreshPage(handle);
        handle = await bootFreshPage(pw, gameUrl);
        await handle.page.evaluate((idx) => {
          window.LX.demo.seekSegment(idx);
          window.LX.demo.holdSegment = true;
        }, segIndex);
        currentSeg = segIndex;
        lastFrame = -1;
      }
      const segStartFrame = Math.round(segments[segIndex].start * FPS);
      // Several stills of the same segment are taken in ascending order
      // in ONE page without another seek: only the missing frames are
      // stepped. Same numbering as the video pass: a still at film
      // frame f needs frameStepCount(job, a) steps with
      // a = f - segStartFrame (a in segment 0, a + 1 elsewhere).
      const targetFrame = segIndex === 0 ? frame : frame - segStartFrame;
      // Nothing has been stepped yet in a fresh page, so the first
      // still of any segment starts from 0 steps.
      const stepsFrom = lastFrame < 0 ? 0 : lastFrame;
      const stepsTo = segIndex === 0 ? targetFrame : targetFrame + 1;
      const stepCount = stepsTo - stepsFrom;
      if (stepCount < 0) throw new Error('Stills must be given in ascending order within a segment');
      if (stepCount > 0) {
        await handle.page.evaluate((n) => { window.LX.step(1 / 60, n); }, stepCount * STEPS_PER_FRAME);
      }
      // Warm-up renders (shaders, textures, HUD caches) happen in their own
      // evaluate(); the final render must happen in the same synchronous
      // task as drawImage() or the drawing buffer is already cleared.
      await handle.page.evaluate(() => { for (let k = 0; k < 3; k++) window.LX.render(); });

      // Capture via the upload endpoint into framesDir, then move the file
      // into the stills directory. The upload filename is computed here in
      // Node (the browser context has no access to node:path), and the move
      // uses copyFile + rm because framesDir and stillsDir may live on
      // different file systems.
      const stillPath = path.join(stillsDir, 't' + t + '.jpg');
      const uploadName = 'still_' + t + '.jpg';
      const uploadedPath = path.join(framesDir, uploadName);
      const renderStart = Date.now();
      await handle.page.evaluate(async ([name, W, H]) => {
        const LX = window.LX;
        // Render immediately before drawImage in the same synchronous task.
        LX.render();
        const canvas = document.createElement('canvas');
        canvas.width = W; canvas.height = H;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(LX.viewCanvas, 0, 0, W, H);
        ctx.drawImage(LX.hudCanvas, 0, 0, W, H);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.96));
        const buf = await blob.arrayBuffer();
        const resp = await fetch('/__upload/' + encodeURIComponent(name), { method: 'PUT', body: buf });
        if (!resp.ok) throw new Error('Upload failed: ' + resp.status);
      }, [uploadName, args.width, args.height]);
      const renderSecs = (Date.now() - renderStart) / 1000;
      await fsp.copyFile(uploadedPath, stillPath);
      await fsp.rm(uploadedPath, { force: true });
      lastFrame = stepsTo;
      console.log('Saved still at t=' + t + 's (frame ' + frame + ') -> ' + stillPath + ' (render ' + renderSecs.toFixed(2) + 's)');
    }
  } finally {
    if (handle) await closeFreshPage(handle);
  }
}

/* ------------------------------------------------------------------ */
/* encode                                                              */
/* ------------------------------------------------------------------ */

async function encode(audioFile, framesDir, args, clips) {
  const out = args.out;
  const long = args.film === 'long';
  let startFrame = Math.round(args.from * FPS);
  let endFrame = Math.round(args.to * FPS);
  let numFrames = endFrame - startFrame;
  let duration = numFrames / FPS;
  let inputDir = framesDir;
  if (long) {
    // The film is a run of symlinks over the frames of the SEGMENTS
    // timeline, so ffmpeg sees one contiguous f%05d.jpg sequence.
    duration = filmDuration(clips);
    numFrames = Math.round(duration * FPS);
    startFrame = 0;
    // Audio-only runs have no pictures: the symlink directory would fail
    // on the first missing frame, so keep the plain frames directory.
    if (!args.audioOnly) inputDir = await buildFilmDir(framesDir, clips);
  }

  if (!args.audioOnly) {
    for (let f = startFrame; f < startFrame + numFrames; f++) {
      if (!fs.existsSync(path.join(inputDir, 'f' + String(f).padStart(5, '0') + '.jpg'))) {
        throw new Error('Missing frame: ' + path.join(inputDir, 'f' + String(f).padStart(5, '0') + '.jpg'));
      }
    }
  }

  const ffmpegArgs = ['-y'];
  if (!args.audioOnly) {
    ffmpegArgs.push('-framerate', '30', '-start_number', String(startFrame), '-i', path.join(inputDir, 'f%05d.jpg'));
  }
  if (!args.videoOnly) {
    ffmpegArgs.push('-ss', String(args.from), '-t', String(duration), '-i', audioFile);
  }
  if (!args.audioOnly) {
    ffmpegArgs.push('-c:v', 'libx264', '-preset', 'slow', '-crf', String(args.crf), '-pix_fmt', 'yuv420p', '-r', '30', '-g', '60', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart');
  }
  if (!args.videoOnly) {
    ffmpegArgs.push('-c:a', 'aac', '-b:a', '192k');
  }
  if (!args.audioOnly) {
    ffmpegArgs.push('-frames:v', String(numFrames));
  }
  ffmpegArgs.push('-t', String(duration));
  ffmpegArgs.push(out);

  console.log('Encoding with ffmpeg...');
  await execFileAsync('ffmpeg', ffmpegArgs);

  console.log('Probing output with ffprobe...');
  const probe = await execFileAsync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=size,duration:stream=codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,nb_frames,duration,sample_rate,channels,bit_rate,pix_fmt,color_space,color_primaries,color_transfer',
    '-of', 'json', out,
  ]);
  const info = JSON.parse(probe.stdout);
  console.log('Output size:', info.format.size, 'bytes');
  console.log('Duration:', info.format.duration, 's');
  for (const s of info.streams) {
    console.log('Stream:', s.codec_type, s.codec_name, s.width || '', s.height || '', s.r_frame_rate || '', s.nb_frames || '', s.sample_rate || '', s.channels || '');
  }

  if (!args.audioOnly) {
    const v = info.streams.find((s) => s.codec_type === 'video');
    if (!v) throw new Error('No video stream in output');
    if (v.width != args.width || v.height != args.height) throw new Error('Resolution mismatch: ' + v.width + 'x' + v.height + ' != ' + args.width + 'x' + args.height);
    if (v.r_frame_rate !== '30/1' && v.avg_frame_rate !== '30/1') throw new Error('FPS mismatch: ' + v.r_frame_rate);
    if (v.codec_name !== 'h264') throw new Error('Video codec mismatch: ' + v.codec_name);
    if (v.nb_frames && v.nb_frames !== 'N/A' && parseInt(v.nb_frames) !== numFrames) throw new Error('Frame count mismatch: ' + v.nb_frames + ' != ' + numFrames);
    if (Math.abs(parseFloat(v.duration) - duration) > 0.05) throw new Error('Video duration mismatch');
  }
  if (!args.videoOnly) {
    const a = info.streams.find((s) => s.codec_type === 'audio');
    if (!a) throw new Error('No audio stream in output');
    if (a.codec_name !== 'aac') throw new Error('Audio codec mismatch: ' + a.codec_name);
    if (a.sample_rate !== '48000') throw new Error('Audio sample rate mismatch: ' + a.sample_rate);
    if (a.channels !== 2) throw new Error('Audio channels mismatch: ' + a.channels);
  }
  console.log('Done. Output written to ' + out);
}

/* ------------------------------------------------------------------ */
/* main                                                                */
/* ------------------------------------------------------------------ */

function printUsage() {
  console.log('Usage: node scripts/extraction/record.mjs [options]');
  console.log('');
  console.log('Options:');
  console.log('  --out <file>        Output MP4 (default: dist/extraction/last-extraction-demo.mp4)');
  console.log('  --frames <dir>      Directory for the intermediate frames (default: temp dir)');
  console.log('  --film <name>       short (6 scenes, 45 s) or long (11 clips, 90 s), default short');
  console.log('  --workers <n>       Parallel recording workers, one browser each (default: 1-4)');
  console.log('  --width <px>        Video width (default: 1920)');
  console.log('  --height <px>       Video height (default: 1080)');
  console.log('  --from <sec>        Start time of the film (default: 0; short film only)');
  console.log('  --to <sec>          End time of the film (default: 45; short film only)');
  console.log('  --seed <n>          Game seed, always passed in the URL (default: 7)');
  console.log('  --quality <q>       low, medium or high (default: high)');
  console.log('  --crf <n>           x264 CRF, 0-51 (default: 16)');
  console.log('  --scale <s>         Extra scale query parameter');
  console.log('  --tex <px>          Texture size limit in pixels');
  console.log('  --param <q>         Extra query parameters');
  console.log('  --stills <t,...>    Write stills at the given times instead of a video');
  console.log('  --keep              Keep the frames directory');
  console.log('  --resume            Skip chunks whose frames already exist (requires --keep)');
  console.log('  --audio-only        Only record and normalise the audio');
  console.log('  --video-only        Only record the video (no audio track)');
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    printUsage();
    return;
  }
  const args = parseArgs(argv);
  if (args.audioOnly && args.videoOnly) {
    console.error('Error: --audio-only and --video-only cannot be used together.');
    process.exit(1);
  }
  if (args.film === 'short') {
    if (args.from >= args.to) {
      console.error('Error: --from must be less than --to.');
      process.exit(1);
    }
    if (args.to > 45) {
      console.error('Error: --to cannot exceed 45 seconds.');
      process.exit(1);
    }
  }
  if (args.stills && args.stills.length === 0) {
    console.error('Error: --stills contains no valid times.');
    process.exit(1);
  }
  if (args.resume && !args.keep) {
    console.error('Error: --resume requires --keep (frames directory must be preserved).');
    process.exit(1);
  }
  if (args.film === 'long' && args.stills) {
    console.error('Error: --stills is only supported with --film short.');
    process.exit(1);
  }
  if (args.film === 'long' && (args.from !== 0 || args.to !== 45)) {
    console.error('Error: --from/--to are not used with --film long.');
    process.exit(1);
  }

  await fsp.mkdir(path.dirname(args.out), { recursive: true });
  const framesDir = args.frames || await fsp.mkdtemp(path.join(os.tmpdir(), 'lx-frames-'));
  await fsp.mkdir(framesDir, { recursive: true });
  const isTempFrames = !args.frames;

  const distDir = path.resolve(__dirname, '../../dist');
  if (!fs.existsSync(distDir)) {
    console.error('Error: dist directory not found at ' + distDir);
    process.exit(1);
  }

  const server = await startServer(distDir, framesDir);
  const port = server.address().port;
  const baseUrl = 'http://127.0.0.1:' + port;
  const scaleParam = args.scale ? '&scale=' + encodeURIComponent(args.scale) : '';
  const texParam = args.tex ? '&tex=' + encodeURIComponent(args.tex) : '';
  const extraParam = args.params ? '&' + args.params : '';
  // The seed is always part of the URL: a freshly loaded page with a
  // fixed seed reproduces exactly the same scene every time.
  const gameUrl = baseUrl + '/extraction/?demo&manual&seed=' + args.seed + '&w=' + args.width + '&h=' + args.height + '&quality=' + args.quality + scaleParam + texParam + extraParam;
  console.log('Serving dist/ at ' + baseUrl);
  console.log('Game URL: ' + gameUrl);

  // Playwright is loaded once here and passed to every pass below, the same
  // way runAudio()/runVideo() expect it.
  const pw = await loadPlaywright();

  // The segment timeline and the film orders are read once, from a throwaway
  // page, so the clip list can be printed before any recording starts.
  let segments = null;
  let films = null;
  let clips = null;
  let browser = null;
  try {
    browser = await launchBrowser(pw);
    const handle = await openWorkerPage(browser, gameUrl);
    segments = await handle.page.evaluate(() => window.LX.demo.SEGMENTS);
    films = await readFilms(handle.page);
    await handle.context.close();
  } finally {
    try { if (browser) await browser.close(); } catch (e) { /* ignore */ }
  }
  // The lists were freshly read above, so cache both for --resume.
  await writeJsonFile(path.join(framesDir, SEGMENTS_FILE), segments);
  if (args.film === 'long') {
    await writeJsonFile(path.join(framesDir, FILM_FILE), films);
    clips = buildClips(films, segments, 'long');
    printClips(clips, 'long', filmDuration(clips));
  } else {
    clips = buildClips(films, segments, 'short');
    printClips(clips, 'short', filmDuration(clips));
  }
  args.segments = segments;
  args.clips = clips;

  try {
    if (args.stills) {
      await runStills(pw, gameUrl, framesDir, args);
      console.log('Stills complete.');
      return;
    }
    let audioFile = null;
    if (!args.videoOnly) {
      console.log('Recording audio...');
      audioFile = await runAudio(pw, gameUrl, framesDir, args);
    }
    if (!args.audioOnly) {
      // runVideo launches one browser per chunk; no shared browser here.
      await runVideo(pw, gameUrl, framesDir, args);
    }
    await compareSignatures(framesDir);
    await encode(audioFile, framesDir, args, clips);
  } catch (err) {
    console.error('Error:', err.message || err);
    process.exitCode = 1;
  } finally {
    server.close();
    if (!args.keep && isTempFrames) {
      try { await fsp.rm(framesDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    }
  }
}

main();
