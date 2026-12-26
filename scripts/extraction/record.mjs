#!/usr/bin/env node
/* LAST EXTRACTION — demo recorder.
 * Node 22 ESM. Records the running game's demo mode to a 1920x1080 H.264 MP4
 * with the game's own procedural audio. No dependencies except Playwright
 * (resolved via createRequire) and the ffmpeg/ffprobe CLI tools.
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
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--out': args.out = argv[++i]; break;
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

async function setupPage(page, gameUrl) {
  page.setDefaultTimeout(TIMEOUT_MS);
  await waitForGame(page, gameUrl);
  await page.evaluate(async () => {
    if (window.LX && !window.LX.demo) await window.LX.startDemo();
    window.__lxCaptureFrame = async (frameIndex, W, H, doStep) => {
      const LX = window.LX;
      // The WebGL drawing buffer is cleared after compositing, so a
      // render() from a previous evaluate() is gone by the time we
      // drawImage() here. Always render in the same synchronous task,
      // immediately before drawImage().
      if (doStep) { LX.step(1 / 60, 2); LX.render(); }
      else { LX.render(); }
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
    };
  });
}

/* ------------------------------------------------------------------ */
/* video                                                               */
/* ------------------------------------------------------------------ */

function buildJobs(segments, args) {
  const startFrame = Math.round(args.from * 30);
  const endFrame = Math.round(args.to * 30);
  const jobs = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const segStartFrame = Math.round(seg.start * 30);
    const segEndFrame = Math.round(seg.end * 30);
    let chunkStart = Math.max(startFrame, segStartFrame);
    const chunkEnd = Math.min(endFrame, segEndFrame);
    while (chunkStart < chunkEnd) {
      const chunkEndFrame = Math.min(chunkStart + 60, chunkEnd);
      const frames = [];
      for (let f = chunkStart; f < chunkEndFrame; f++) frames.push(f);
      jobs.push({
        segIndex: i,
        segStart: seg.start,
        firstFrame: chunkStart,
        frameCount: chunkEndFrame - chunkStart,
        frames,
      });
      chunkStart = chunkEndFrame;
    }
  }
  return jobs;
}

async function processChunk(page, job, framesDir, args) {
  const W = args.width, H = args.height;
  await page.evaluate((segIndex) => window.LX.demo.seekSegment(segIndex), job.segIndex);
  const segStartFrame = Math.round(job.segStart * 30);
  const firstFrame = job.firstFrame;
  const frameCount = job.frameCount;

  if (firstFrame === 0) {
    await page.evaluate(() => { for (let i = 0; i < 4; i++) window.LX.render(); });
    if (!frameExists(framesDir, 0)) {
      await page.evaluate(([f, w, h]) => window.__lxCaptureFrame(f, w, h, false), [0, W, H]);
    }
    for (let i = 1; i < frameCount; i++) {
      if (!frameExists(framesDir, i)) {
        await page.evaluate(([f, w, h]) => window.__lxCaptureFrame(f, w, h, true), [i, W, H]);
      } else {
        await page.evaluate(() => { window.LX.step(1 / 60, 2); window.LX.render(); });
      }
    }
  } else {
    const skipFrame = Math.max(segStartFrame, firstFrame - 5);
    const skipSteps = (skipFrame - segStartFrame) * 2;
    if (skipSteps > 0) {
      await page.evaluate((n) => window.LX.step(1 / 60, n), skipSteps);
    }
    const warmup = firstFrame - 1 - skipFrame;
    for (let i = 0; i < warmup; i++) {
      await page.evaluate(() => { window.LX.step(1 / 60, 2); window.LX.render(); });
    }
    for (let i = 0; i < frameCount; i++) {
      const frameIndex = firstFrame + i;
      if (!frameExists(framesDir, frameIndex)) {
        await page.evaluate(([f, w, h]) => window.__lxCaptureFrame(f, w, h, true), [frameIndex, W, H]);
      } else {
        await page.evaluate(() => { window.LX.step(1 / 60, 2); window.LX.render(); });
      }
    }
  }
}

async function openWorkerPage(browser, gameUrl) {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await context.newPage();
  await setupPage(page, gameUrl);
  return { context, page };
}

async function worker(id, pw, gameUrl, framesDir, args, state) {
  // Each worker gets its own chromium process: the software renderer
  // uses exactly one CPU core per browser, so sharing one browser
  // across workers gives no parallelism.
  let browser = await launchBrowser(pw);
  try {
    let context = null;
    let page = null;
    try {
      ({ context, page } = await openWorkerPage(browser, gameUrl));
    } catch (err) {
      try { await browser.close(); } catch (e) { /* ignore */ }
      browser = await launchBrowser(pw);
      ({ context, page } = await openWorkerPage(browser, gameUrl));
    }
    // Only the first worker reads the segments (no extra page just for
    // them) and builds the deterministic job list; the others wait for
    // state.ready before touching state.jobs.
    if (id === 0) {
      try {
        const segments = await page.evaluate(() => window.LX.demo.SEGMENTS);
        state.jobs = buildJobs(segments, args);
        state.total = state.jobs.reduce((s, j) => s + j.frameCount, 0);
        state.startTime = Date.now();
        console.log(`Recording ${state.total} video frames in ${state.jobs.length} chunks using ${args.workers} worker(s)...`);
        state.readyResolve();
      } catch (err) {
        state.readyReject(err);
        throw err;
      }
    } else {
      await state.ready;
    }
    while (true) {
      const jobIndex = state.nextJob++;
      if (jobIndex >= state.jobs.length) break;
      const job = state.jobs[jobIndex];
      // --resume: skip chunks whose frames all exist without stepping
      // through them in the browser. buildJobs has no frames array, so
      // the frame range is derived from firstFrame + frameCount.
      let allExist = true;
      for (let f = job.firstFrame; f < job.firstFrame + job.frameCount; f++) {
        if (!frameExists(framesDir, f)) { allExist = false; break; }
      }
      if (args.resume && allExist) {
        state.framesDone += job.frameCount;
        printProgress(id, state);
        continue;
      }
      let retries = 0;
      while (retries < 3) {
        try {
          await processChunk(page, job, framesDir, args);
          break;
        } catch (err) {
          retries++;
          console.error(`[worker ${id}] chunk ${jobIndex} failed (attempt ${retries}/3): ${err.message}`);
          if (retries >= 3) throw err;
          // The renderer may be in a bad state after a failed chunk:
          // close and relaunch the whole browser, not just the page.
          try { await context.close(); } catch (e) { /* ignore */ }
          try { await browser.close(); } catch (e) { /* ignore */ }
          browser = await launchBrowser(pw);
          ({ context, page } = await openWorkerPage(browser, gameUrl));
        }
      }
      state.framesDone += job.frameCount;
      // Print progress after every finished chunk.
      printProgress(id, state);
    }
    await context.close();
  } finally {
    try { await browser.close(); } catch (e) { /* ignore */ }
  }
}

function printProgress(id, state) {
  const now = Date.now();
  const elapsed = (now - state.startTime) / 1000;
  const spf = elapsed / Math.max(1, state.framesDone);
  const eta = (state.total - state.framesDone) * spf;
  console.log(`[worker ${id}] ${state.framesDone}/${state.total} frames (${((state.framesDone / state.total) * 100).toFixed(1)}%), ${spf.toFixed(3)} s/frame, ETA ${formatTime(eta)}`);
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
  };
  await Promise.all(Array.from({ length: args.workers }, (_, i) => worker(i, pw, gameUrl, framesDir, args, state)));
  console.log('Video recording complete.');
}

/* ------------------------------------------------------------------ */
/* audio                                                               */
/* ------------------------------------------------------------------ */

async function runAudio(browser, gameUrl, framesDir, args) {
  const context = await browser.newContext({ viewport: { width: args.width, height: args.height } });
  await context.addInitScript(() => { window.LX_AUDIO_LOG = []; });
  const page = await context.newPage();
  page.setDefaultTimeout(TIMEOUT_MS);
  await waitForGame(page, gameUrl);
  await page.evaluate(async () => { if (window.LX && !window.LX.demo) await window.LX.startDemo(); });
  const segments = await page.evaluate(() => window.LX.demo.SEGMENTS);

  console.log('Playing demo for audio capture...');
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    await page.evaluate((idx) => window.LX.demo.seekSegment(idx), i);
    const frames = Math.round((seg.end - seg.start) * 30);
    await page.evaluate((n) => { for (let k = 0; k < n; k++) window.LX.step(1 / 60, 2); }, frames);
    if (i < segments.length - 1) {
      await page.evaluate(() => {
        const G = window.LX.G;
        if (G.audio && G.audio.voices) {
          for (const v of G.audio.voices.values()) {
            if (v && v.stop) { try { v.stop(undefined, 0.05); } catch (e) { /* ignore */ } }
          }
        }
      });
    }
  }

  const log = await page.evaluate(() => window.LX_AUDIO_LOG);
  console.log(`Audio log collected: ${log.length} events. Rendering offline mix...`);
  await page.evaluate(async (log) => {
    const mod = await import('/extraction/src/audio/engine.js');
    const buf = await mod.renderLog(log, 45, 0, 48000);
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
  }, log);
  await context.close();

  const rawWav = path.join(framesDir, 'audio.wav');
  const normWav = path.join(framesDir, 'audio_norm.wav');
  const fadeStart = 44.5;
  console.log('Normalising audio with ffmpeg loudnorm...');
  await execFileAsync('ffmpeg', [
    '-y', '-i', rawWav,
    '-af', `loudnorm=I=-16:TP=-1.5:LRA=11,afade=t=out:st=${fadeStart}:d=0.5`,
    '-ar', '48000', '-ac', '2', normWav,
  ]);
  console.log('Audio normalised: ' + normWav);
  return normWav;
}

/* ------------------------------------------------------------------ */
/* stills                                                              */
/* ------------------------------------------------------------------ */

async function runStills(browser, gameUrl, framesDir, args) {
  const context = await browser.newContext({ viewport: { width: args.width, height: args.height } });
  const page = await context.newPage();
  await setupPage(page, gameUrl);
  const segments = await page.evaluate(() => window.LX.demo.SEGMENTS);

  // Write stills to <out without extension>_stills/t<seconds>.jpg
  const outBase = args.out.replace(/\.[^/.]+$/, '');
  const stillsDir = outBase + '_stills';
  await fsp.mkdir(stillsDir, { recursive: true });

  for (let i = 0; i < args.stills.length; i++) {
    const t = args.stills[i];
    const frame = Math.round(t * 30);
    let segIndex = 0;
    for (let s = 0; s < segments.length; s++) {
      if (t >= segments[s].start && t < segments[s].end) { segIndex = s; break; }
    }
    await page.evaluate((idx) => window.LX.demo.seekSegment(idx), segIndex);
    const segStartFrame = Math.round(segments[segIndex].start * 30);
    const skipSteps = (frame - segStartFrame) * 2;
    if (skipSteps > 0) {
      await page.evaluate((n) => window.LX.step(1 / 60, n), skipSteps);
    }
    // Warm-up renders (shaders, textures, HUD caches) happen in their own
    // evaluate(); the final render must happen in the same synchronous
    // task as drawImage() or the drawing buffer is already cleared.
    await page.evaluate(() => { for (let k = 0; k < 3; k++) window.LX.render(); });

    // Capture via the upload endpoint into framesDir, then move the file
    // into the stills directory. The upload filename is computed here in
    // Node (the browser context has no access to node:path), and the move
    // uses copyFile + rm because framesDir and stillsDir may live on
    // different file systems.
    const stillPath = path.join(stillsDir, `t${t}.jpg`);
    const uploadName = `still_${t}.jpg`;
    const uploadedPath = path.join(framesDir, uploadName);
    const renderStart = Date.now();
    await page.evaluate(async ([name, W, H]) => {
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
    console.log(`Saved still at t=${t}s (frame ${frame}) -> ${stillPath} (render ${renderSecs.toFixed(2)}s)`);
  }
  await context.close();
}

/* ------------------------------------------------------------------ */
/* encode                                                              */
/* ------------------------------------------------------------------ */

async function encode(audioFile, framesDir, args) {
  const out = args.out;
  const startFrame = Math.round(args.from * 30);
  const endFrame = Math.round(args.to * 30);
  const numFrames = endFrame - startFrame;
  const duration = numFrames / 30;

  if (!args.audioOnly) {
    for (let f = startFrame; f < endFrame; f++) {
      if (!frameExists(framesDir, f)) {
        throw new Error('Missing frame: ' + framePath(framesDir, f));
      }
    }
  }

  const ffmpegArgs = ['-y'];
  if (!args.audioOnly) {
    ffmpegArgs.push('-framerate', '30', '-start_number', String(startFrame), '-i', path.join(framesDir, 'f%05d.jpg'));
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
    if (v.width != args.width || v.height != args.height) throw new Error(`Resolution mismatch: ${v.width}x${v.height} != ${args.width}x${args.height}`);
    if (v.r_frame_rate !== '30/1' && v.avg_frame_rate !== '30/1') throw new Error('FPS mismatch: ' + v.r_frame_rate);
    if (v.codec_name !== 'h264') throw new Error('Video codec mismatch: ' + v.codec_name);
    if (v.nb_frames && v.nb_frames !== 'N/A' && parseInt(v.nb_frames) !== numFrames) throw new Error(`Frame count mismatch: ${v.nb_frames} != ${numFrames}`);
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

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.audioOnly && args.videoOnly) {
    console.error('Error: --audio-only and --video-only cannot be used together.');
    process.exit(1);
  }
  if (args.from >= args.to) {
    console.error('Error: --from must be less than --to.');
    process.exit(1);
  }
  if (args.to > 45) {
    console.error('Error: --to cannot exceed 45 seconds.');
    process.exit(1);
  }
  if (args.stills && args.stills.length === 0) {
    console.error('Error: --stills contains no valid times.');
    process.exit(1);
  }
  if (args.resume && !args.keep) {
    console.error('Error: --resume requires --keep (frames directory must be preserved).');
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
  const baseUrl = `http://127.0.0.1:${port}`;
  const scaleParam = args.scale ? `&scale=${encodeURIComponent(args.scale)}` : '';
  const texParam = args.tex ? `&tex=${encodeURIComponent(args.tex)}` : '';
  const extraParam = args.params ? `&${args.params}` : '';
  const gameUrl = `${baseUrl}/extraction/?demo&manual&w=${args.width}&h=${args.height}&quality=${args.quality}${scaleParam}${texParam}${extraParam}`;
  console.log('Serving dist/ at ' + baseUrl);
  console.log('Game URL: ' + gameUrl);

  let browser = null;
  try {
    const pw = await loadPlaywright();
    if (args.stills) {
      browser = await launchBrowser(pw);
      await runStills(browser, gameUrl, framesDir, args);
      console.log('Stills complete.');
      return;
    }
    let audioFile = null;
    if (!args.videoOnly) {
      browser = await launchBrowser(pw);
      console.log('Recording audio...');
      audioFile = await runAudio(browser, gameUrl, framesDir, args);
      try { await browser.close(); } catch (e) { /* ignore */ }
      browser = null;
    }
    if (!args.audioOnly) {
      // runVideo launches one browser per worker; no shared browser here.
      await runVideo(pw, gameUrl, framesDir, args);
    }
    await encode(audioFile, framesDir, args);
  } catch (err) {
    console.error('Error:', err.message || err);
    process.exitCode = 1;
  } finally {
    if (browser) { try { await browser.close(); } catch (e) { /* ignore */ } }
    server.close();
    if (!args.keep && isTempFrames) {
      try { await fsp.rm(framesDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    }
  }
}

main();
