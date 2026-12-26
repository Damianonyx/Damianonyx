// Records the m4 film frame by frame so the result is exact however slow the machine is.
//
// Usage: node scripts/m4/record.mjs [out.mp4] [options]
//
// Options:
//   [out.mp4]       Output video (default: m4-walkthrough-silent.mp4)
//   --workers N     Number of browser workers (default: 3)
//   --crf N         H.264 CRF (default: 16)
//   --from SEC      First second to draw (default: 0)
//   --to SEC        End second to draw, exclusive (default: 0 = end)
//   --fps N         Frames per second (default: 60)
//   --still A,B     Write PNG stills at the given seconds instead of a video
//   --fresh         Discard existing chunks and start over
//   -h, --help      Show this help
//
// Serves dist/ on a free port and opens /m4/?record in Chromium. The page exposes
//   m4.ready             truthy (or a promise) once the film can run
//   m4.startFilm()       resets the film to its first frame
//   m4.advance(dt, draw) steps the film by dt seconds, drawing when draw is true
//   m4.log               per-frame log, readable after the last frame
// Every frame is stepped with m4.advance(1/fps); only the frames in [--from, --to)
// are drawn and piped to ffmpeg. The film is cut into chunks of 1.5 s which are
// encoded separately under <out>.parts, so an interrupted run carries on.

import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { performance } from 'node:perf_hooks';
import { promises as fs, createReadStream, existsSync } from 'node:fs';

const USAGE = `Usage: node scripts/m4/record.mjs [out.mp4] [options]

Options:
  [out.mp4]       Output video (default: m4-walkthrough-silent.mp4)
  --workers N     Number of browser workers (default: 3)
  --crf N         H.264 CRF (default: 16)
  --from SEC      First second to draw (default: 0)
  --to SEC        End second to draw, exclusive (default: 0 = end)
  --fps N         Frames per second (default: 60)
  --still A,B     Write PNG stills at the given seconds instead of a video
  --fresh         Discard existing chunks and start over
  -h, --help      Show this help`;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const CHUNK_SECONDS = 1.5;    // length of one independently encoded chunk
const BATCH = 60;             // frames advanced per evaluate when not drawing
const FALLBACK_DURATION = 45; // the m4 film is 45 s; used only if the page reports no length
const VIEWPORT = { width: 1920, height: 1080 };

// Recording state shared by the workers, which run concurrently in this process.
let server = null;
let stopped = false;
let shuttingDown = false;
const browsers = new Set();
const pages = new Set();
const activeFfmpeg = new Set();
const stats = { drawn: 0, total: 0, t0: 0 };

const tag = (idx) => String(idx).padStart(3, '0');

function parseArgs(argv) {
  const o = { out: null, workers: 3, crf: 16, from: 0, to: 0, fps: 60, still: null, fresh: false };
  const num = (v, name) => {
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error(`Invalid number for ${name}: ${v}`);
    return n;
  };
  const take = (i, name) => {
    if (i >= argv.length) throw new Error(`Missing value for ${name}`);
    return argv[i];
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      console.log(USAGE);
      process.exit(0);
    }
    if (a === '--fresh') {
      o.fresh = true;
      continue;
    }
    if (a === '--workers' || a === '--crf' || a === '--from' || a === '--to' || a === '--fps' || a === '--still') {
      const v = take(++i, a);
      if (a === '--still') o.still = v.split(',').map((s) => num(s.trim(), '--still'));
      else if (a === '--workers') o.workers = num(v, a);
      else if (a === '--crf') o.crf = num(v, a);
      else if (a === '--from') o.from = num(v, a);
      else if (a === '--to') o.to = num(v, a);
      else o.fps = num(v, a);
      continue;
    }
    if (a.startsWith('--workers=')) { o.workers = num(a.slice(10), '--workers'); continue; }
    if (a.startsWith('--crf=')) { o.crf = num(a.slice(6), '--crf'); continue; }
    if (a.startsWith('--from=')) { o.from = num(a.slice(7), '--from'); continue; }
    if (a.startsWith('--to=')) { o.to = num(a.slice(5), '--to'); continue; }
    if (a.startsWith('--fps=')) { o.fps = num(a.slice(6), '--fps'); continue; }
    if (a.startsWith('--still=')) { o.still = a.slice(8).split(',').map((s) => num(s.trim(), '--still')); continue; }
    if (a.startsWith('--')) throw new Error(`Unknown option: ${a}`);
    if (o.out === null) o.out = a;
    else throw new Error(`Unexpected argument: ${a}`);
  }

  if (o.out === null) o.out = 'm4-walkthrough-silent.mp4';
  if (!Number.isInteger(o.workers) || o.workers < 1) throw new Error('--workers must be a positive integer');
  if (!Number.isInteger(o.crf) || o.crf < 0 || o.crf > 51) throw new Error('--crf must be an integer in [0, 51]');
  if (!(o.fps > 0)) throw new Error('--fps must be positive');
  if (o.from < 0 || o.to < 0) throw new Error('--from and --to must be non-negative');
  if (o.to > 0 && o.to <= o.from) throw new Error('--to must be greater than --from');
  if (o.still !== null) {
    if (o.still.length === 0) throw new Error('--still needs at least one time');
    if (o.still.some((t) => t < 0)) throw new Error('--still times must be non-negative');
  }
  return o;
}

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  try {
    return require('playwright');
  } catch (localError) {
    let globalError;
    try {
      const root = execFileSync('npm', ['root', '-g'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
      return require(path.join(root, 'playwright'));
    } catch (e) {
      globalError = e;
    }
    throw new Error(`Unable to resolve playwright locally or from npm root -g. Local: ${localError.message}; global: ${globalError.message}`);
  }
}

async function startServer(root) {
  const server = http.createServer((req, res) => {
    const send = (code, body, type = 'text/plain; charset=utf-8') => {
      res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(body);
    };
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    } catch {
      send(400, 'Bad request');
      return;
    }
    if (pathname.endsWith('/')) pathname += 'index.html';
    else if (!path.extname(pathname)) pathname += '/index.html';

    const filePath = path.resolve(root, '.' + pathname);
    const rel = path.relative(root, filePath);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      send(403, 'Forbidden');
      return;
    }
    fs.stat(filePath).then((st) => {
      if (!st.isFile()) {
        send(404, 'Not found');
        return;
      }
      const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'no-store' });
      const stream = createReadStream(filePath);
      stream.on('error', () => {
        if (!res.headersSent) send(500, 'Server error');
        else res.destroy();
      });
      stream.pipe(res);
    }).catch(() => send(404, 'Not found'));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

function browserArgs() {
  const common = [
    '--ignore-gpu-blocklist',
    '--enable-unsafe-swiftshader',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
  ];
  return process.env.SOFTWARE_GL
    ? ['--use-gl=angle', '--use-angle=swiftshader', ...common]
    : [...common, '--enable-gpu'];
}

// Waits until the page reports ready; ready may be a boolean or a promise.
async function waitReady(page) {
  await page.waitForFunction(() => Boolean(window.m4 && window.m4.ready), undefined, { timeout: 120000, polling: 100 });
  await page.evaluate(async () => {
    const r = window.m4.ready;
    if (r && typeof r.then === 'function') await r;
  });
}

async function openPage(browser, url) {
  const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  pages.add(page);
  page.on('pageerror', (e) => console.error(`[pageerror] ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(`[console.error] ${m.text()}`);
  });
  page.on('requestfailed', (r) => console.error(`[requestfailed] ${r.url()} ${r.failure()?.errorText || ''}`));
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await waitReady(page);
  return page;
}

async function startFilmPage(page) {
  await page.evaluate(async () => { await window.m4.startFilm(); });
}

// Starts the film and reads its length from whatever the page exposes
// (startFilm() may return { duration, frames } or a length in seconds).
async function readFilmInfo(page, fps) {
  return page.evaluate(async (fps) => {
    const m4 = window.m4;
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    let duration = null;
    let frames = null;
    const pick = (o) => {
      if (!o || typeof o !== 'object') return;
      if (duration == null) duration = num(o.duration);
      if (frames == null) frames = num(o.frames);
      if (frames == null) frames = num(o.totalFrames);
    };
    const started = await m4.startFilm();
    if (typeof started === 'number') duration = started;
    pick(started);
    pick(m4);
    pick(m4.film);
    if (frames == null && duration != null) frames = Math.ceil(duration * fps - 1e-9);
    if (duration == null && frames != null) duration = frames / fps;
    return { duration, frames };
  }, fps);
}

// Advances the page n frames without drawing, in batches of BATCH evaluates.
async function advanceFrames(page, n, fps) {
  while (n > 0) {
    const b = Math.min(BATCH, n);
    await page.evaluate(async ({ fps, b }) => {
      const m4 = window.m4;
      for (let i = 0; i < b; i++) await m4.advance(1 / fps, false);
    }, { fps, b });
    n -= b;
  }
}

function partArgs(fps, crf, tmp) {
  return [
    '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
    '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-pix_fmt', 'yuv420p',
    '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-r', String(fps), '-f', 'mp4', tmp,
  ];
}

function startFfmpeg(args, cwd, active) {
  const opts = { stdio: ['pipe', 'ignore', 'pipe'] };
  if (cwd) opts.cwd = cwd;
  const proc = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], opts);
  active.add(proc);
  let stderr = '';
  proc.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-8000); });
  const done = new Promise((resolve, reject) => {
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with ${code}: ${stderr.trim()}`));
    });
  });
  done.catch(() => {});
  const cleanup = () => active.delete(proc);
  done.then(cleanup, cleanup);
  return { proc, done };
}

function noteChunk(chunk, ms) {
  const frames = chunk.drawEnd - chunk.drawStart;
  stats.drawn += frames;
  const chunkFps = frames / Math.max(ms / 1000, 1e-6);
  const elapsed = Math.max((performance.now() - stats.t0) / 1000, 1e-6);
  const rate = stats.drawn / elapsed;
  const left = stats.total - stats.drawn;
  const eta = left > 0 ? Math.ceil(left / Math.max(rate, 1e-6)) : 0;
  console.log(`[chunk ${tag(chunk.idx)}] ${frames} frames in ${(ms / 1000).toFixed(1)} s (${chunkFps.toFixed(1)} fps) | ${stats.drawn}/${stats.total} drawn${left > 0 ? `, ~${eta} s left` : ''}`);
}

// Draws one chunk: steps and screenshots every frame, piping the JPEGs to ffmpeg.
async function encodeChunk(page, chunk, ctx) {
  const ff = startFfmpeg(partArgs(ctx.fps, ctx.crf, chunk.tmp), null, activeFfmpeg);
  let ms = 0;
  const source = (async function* () {
    for (let f = chunk.drawStart; f < chunk.drawEnd; f++) {
      if (stopped) throw new Error('Stopped');
      const t0 = performance.now();
      await page.evaluate(async (fps) => { await window.m4.advance(1 / fps, true); }, ctx.fps);
      yield await page.screenshot({ type: 'jpeg', quality: 96 });
      ms += performance.now() - t0;
    }
  })();
  try {
    await pipeline(Readable.from(source), ff.proc.stdin);
    await ff.done;
  } catch (err) {
    try { ff.proc.kill('SIGKILL'); } catch {}
    await ff.done.catch(() => {});
    throw err;
  }
  await fs.rename(chunk.tmp, chunk.part);
  return ms;
}

// One browser page walks its contiguous run of chunks, only ever moving forwards.
async function runWorker(ctx, group) {
  const browser = await ctx.launchBrowser();
  const page = await openPage(browser, ctx.url);
  let cur = 0; // frames advanced so far; the next frame to draw is frame `cur`
  const ensureAt = async (frame) => {
    if (frame < cur) {
      // Pages only move forwards: a chunk before the present time means a reload.
      await page.reload({ waitUntil: 'load', timeout: 120000 });
      await waitReady(page);
      await startFilmPage(page);
      cur = 0;
    }
    if (frame > cur) {
      await advanceFrames(page, frame - cur, ctx.fps);
      cur = frame;
    }
  };
  try {
    await startFilmPage(page);
    for (const chunk of group) {
      if (stopped) throw new Error('Stopped');
      await ensureAt(chunk.drawStart);
      const ms = await encodeChunk(page, chunk, ctx);
      cur = chunk.drawEnd;
      noteChunk(chunk, ms);
    }
  } finally {
    try { await page.close(); } catch {}
    pages.delete(page);
    try { await browser.close(); } catch {}
    browsers.delete(browser);
  }
}

// Writes one PNG per still time, stepping the page forward between them.
async function runStills(page, stills, totalFrames, fps, outBase) {
  const byFrame = new Map();
  for (const t of stills) {
    const frame = Math.min(totalFrames - 1, Math.max(0, Math.round(t * fps)));
    if (!byFrame.has(frame)) byFrame.set(frame, []);
    byFrame.get(frame).push(`${outBase}-${t.toFixed(2)}.png`);
  }
  let cur = 0;
  for (const frame of [...byFrame.keys()].sort((a, b) => a - b)) {
    if (frame > cur) {
      await advanceFrames(page, frame - cur, fps);
      cur = frame;
    }
    await page.evaluate(async (fps) => { await window.m4.advance(1 / fps, true); }, fps);
    cur += 1;
    const png = await page.screenshot({ type: 'png' });
    for (const target of byFrame.get(frame)) {
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, png);
      console.log(`[still] ${target}`);
    }
  }
}

async function concatChunks(chunks, partsDir, outPath) {
  const list = chunks.map((c) => `file ${path.basename(c.part)}\n`).join('');
  await fs.writeFile(path.join(partsDir, 'concat.txt'), list);
  const ff = startFfmpeg(['-f', 'concat', '-safe', '0', '-i', 'concat.txt', '-c', 'copy', '-movflags', '+faststart', outPath], partsDir, activeFfmpeg);
  await ff.done;
}

// Duration, size and frame count of the finished file, straight from ffprobe.
function probeVideo(outPath) {
  const j = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'format=duration,size', '-show_entries', 'stream=nb_frames',
    '-of', 'json', outPath,
  ], { encoding: 'utf8' }));
  let frames = j.streams && j.streams[0] ? j.streams[0].nb_frames : null;
  if (frames == null) {
    const k = JSON.parse(execFileSync('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0', '-count_frames',
      '-show_entries', 'stream=nb_read_frames', '-of', 'json', outPath,
    ], { encoding: 'utf8' }));
    frames = k.streams && k.streams[0] ? k.streams[0].nb_read_frames : null;
  }
  return {
    duration: j.format && j.format.duration != null ? Number(j.format.duration) : null,
    size: j.format && j.format.size != null ? Number(j.format.size) : null,
    frames: frames != null ? Number(frames) : null,
  };
}

async function shutdown(signal) {
  if (shuttingDown) {
    process.exit(1);
    return;
  }
  shuttingDown = true;
  stopped = true;
  console.error(`[record] ${signal} received, stopping`);
  const hard = setTimeout(() => process.exit(1), 5000);
  for (const ff of activeFfmpeg) {
    try { ff.proc.kill('SIGKILL'); } catch {}
  }
  if (server) {
    try { server.closeAllConnections?.(); } catch {}
  }
  await Promise.allSettled([...pages].map((p) => p.close().catch(() => {})));
  await Promise.allSettled([...browsers].map((b) => b.close().catch(() => {})));
  if (server && server.listening) {
    try { await new Promise((resolve) => server.close(resolve)); } catch {}
  }
  clearTimeout(hard);
  process.exit(signal === 'SIGINT' ? 130 : 143);
}

process.on('SIGINT', () => { shutdown('SIGINT'); });
process.on('SIGTERM', () => { shutdown('SIGTERM'); });

async function main() {
  const startedAt = performance.now();
  const opts = parseArgs(process.argv.slice(2));
  const outPath = path.resolve(opts.out);
  const outBase = /\.mp4$/i.test(outPath) ? outPath.slice(0, -4) : outPath;
  const distDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist');
  if (!existsSync(distDir)) throw new Error(`Missing dist directory: ${distDir}`);

  const { chromium } = loadPlaywright();
  server = await startServer(distDir);
  const port = server.address().port;
  const url = `http://127.0.0.1:${port}/m4/?record`;
  const launchBrowser = async () => {
    const b = await chromium.launch({ headless: true, args: browserArgs() });
    browsers.add(b);
    return b;
  };

  try {
    // Page 0 reads the film's length and, at the end, produces the log.
    const browser0 = await launchBrowser();
    const page0 = await openPage(browser0, url);
    const info = await readFilmInfo(page0, opts.fps);
    let totalFrames = info.frames == null ? null : Math.max(1, Math.round(info.frames));
    if (totalFrames == null) {
      totalFrames = Math.ceil(FALLBACK_DURATION * opts.fps - 1e-9);
      console.log(`[film] page reports no length, assuming ${FALLBACK_DURATION} s`);
    }
    const duration = info.duration == null ? totalFrames / opts.fps : info.duration;
    console.log(`[film] ${duration.toFixed(2)} s, ${totalFrames} frames @ ${opts.fps} fps`);

    if (opts.still) {
      await runStills(page0, opts.still, totalFrames, opts.fps, outBase);
      return;
    }

    // Drawing window [drawStart, drawEnd) in frames; the rest of the film is only stepped.
    const drawStart = Math.max(0, Math.ceil(opts.from * opts.fps - 1e-9));
    const drawEnd = opts.to > 0 ? Math.min(totalFrames, Math.max(drawStart, Math.ceil(opts.to * opts.fps - 1e-9))) : totalFrames;
    if (drawEnd <= drawStart) throw new Error(`Nothing to draw in [${opts.from}, ${opts.to || 'end'})`);

    const chunkFrames = Math.max(1, Math.round(CHUNK_SECONDS * opts.fps));
    const partsDir = outPath + '.parts';
    const chunks = [];
    for (let idx = 0, start = 0; start < totalFrames; idx++, start += chunkFrames) {
      const end = Math.min(totalFrames, start + chunkFrames);
      const ds = Math.max(start, drawStart);
      const de = Math.min(end, drawEnd);
      if (ds < de) {
        const name = `chunk-${tag(idx)}.mp4`;
        chunks.push({ idx, start, end, drawStart: ds, drawEnd: de, part: path.join(partsDir, name), tmp: path.join(partsDir, name + '.tmp') });
      }
    }

    // Resume: chunks of an earlier run with the same parameters are kept.
    const key = { fps: opts.fps, crf: opts.crf, duration, frames: totalFrames, chunkFrames, from: opts.from, to: opts.to, viewport: VIEWPORT };
    const keyPath = path.join(partsDir, 'key.json');
    let sameKey = false;
    try {
      sameKey = JSON.stringify(JSON.parse(await fs.readFile(keyPath, 'utf8'))) === JSON.stringify(key);
    } catch {}
    if (opts.fresh || !sameKey) await fs.rm(partsDir, { recursive: true, force: true });
    await fs.mkdir(partsDir, { recursive: true });
    await fs.writeFile(keyPath, JSON.stringify(key) + '\n');

    const todo = [];
    for (const c of chunks) {
      if (existsSync(c.part)) console.log(`[chunk ${tag(c.idx)}] exists, skipped`);
      else todo.push(c);
    }
    stats.total = todo.reduce((n, c) => n + (c.drawEnd - c.drawStart), 0);
    stats.drawn = 0;

    if (todo.length === 0) {
      console.log('[plan] all chunks already exist, nothing to draw');
    } else {
      stats.t0 = performance.now();
      const workerCount = Math.max(1, Math.min(opts.workers, todo.length));
      const ctx = { url, fps: opts.fps, crf: opts.crf, launchBrowser };
      console.log(`[plan] ${chunks.length} chunks of ${chunkFrames} frames, ${todo.length} to draw, ${workerCount} worker${workerCount > 1 ? 's' : ''}`);
      // Every worker gets one contiguous run of chunks so that its page only moves forwards.
      await Promise.all(Array.from({ length: workerCount }, (_, w) => {
        const a = Math.floor((w * todo.length) / workerCount);
        const b = Math.floor(((w + 1) * todo.length) / workerCount);
        return runWorker(ctx, todo.slice(a, b));
      }));
    }

    for (const c of chunks) if (!existsSync(c.part)) throw new Error(`Missing chunk after encoding: ${c.part}`);

    // The log comes from a separate page that advances the whole film without drawing.
    console.log('[log] advancing one page through the whole film without drawing');
    await page0.bringToFront();
    await advanceFrames(page0, totalFrames, opts.fps);
    const log = await page0.evaluate(() => window.m4.log);
    const frames = Array.isArray(log) ? log : log && Array.isArray(log.frames) ? log.frames : null;
    if (frames == null) throw new Error('m4.log is missing or has no frames array');
    if (frames.length !== totalFrames) console.error(`[warn] m4.log has ${frames.length} frames, expected ${totalFrames}`);
    const jsonPath = outBase + '.json';
    await fs.mkdir(path.dirname(jsonPath), { recursive: true });
    await fs.writeFile(jsonPath, JSON.stringify({ fps: opts.fps, frames }));
    console.log(`[log] ${jsonPath} (${frames.length} frames)`);

    await concatChunks(chunks, partsDir, outPath);
    await fs.rm(partsDir, { recursive: true, force: true });

    let rep = null;
    try {
      rep = probeVideo(outPath);
    } catch (err) {
      console.error(`[warn] ffprobe failed: ${err && err.message ? err.message : err}`);
    }
    const dur = rep && rep.duration != null ? `${rep.duration.toFixed(2)} s` : '?';
    const size = rep && rep.size != null ? `${(rep.size / (1024 * 1024)).toFixed(1)} MB` : '?';
    const nfr = rep && rep.frames != null ? `${rep.frames} frames` : '?';
    console.log(`[done] ${outPath} | ${dur} | ${size} | ${nfr} | ${((performance.now() - startedAt) / 1000).toFixed(1)} s wall`);
  } catch (err) {
    stopped = true;
    if (!shuttingDown) {
      console.error(err && err.stack || err);
      process.exitCode = 1;
    }
  } finally {
    for (const ff of activeFfmpeg) {
      try { ff.proc.kill('SIGKILL'); } catch {}
    }
    for (const p of pages) {
      try { await p.close(); } catch {}
    }
    for (const b of browsers) {
      try { await b.close(); } catch {}
    }
    if (server) {
      try { server.closeAllConnections?.(); } catch {}
      if (server.listening) await new Promise((resolve) => server.close(resolve));
    }
  }
}

main().catch((err) => {
  console.error(err && err.stack || err);
  process.exitCode = 1;
});
