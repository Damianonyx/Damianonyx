// Records the aeroplane walkthrough frame by frame so the result is exact however slow the machine is.
//
// Usage: node scripts/aeroplane/record.mjs [out.mp4] [options]
//
// Options:
//   [out.mp4]       Output video (default: aeroplane-walkthrough.mp4 in the repo root)
//   --workers N     Number of browser workers (default: 3)
//   --crf N         H.264 CRF (default: 17)
//   --from SEC      First second to draw (default: 0)
//   --to SEC        End second to draw, exclusive (default: 0 = end)
//   --fps N         Frames per second (default: 60)
//   --still A,B     Write PNG stills at the given seconds instead of a video
//   --ss N          Drawing supersampling factor (default: 2)
//   --fresh         Discard existing parts and start over
//   --no-sound      Skip sound synthesis and muxing
//   --sound-only    Remake sound from the saved telemetry and mux again
//   -h, --help      Show this help
//
// Opens dist/aeroplane/ with ?record&ss=N, steps sim.tick(1/fps) for every frame, and draws only
// the frames in [--from, --to). --still writes PNG stills instead of a video. Chunks of two seconds
// are encoded separately under <out>.parts so an interrupted run can resume.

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
import { buildWalkthrough, START_T } from './walkthrough.mjs';
import { makeSound } from './sound.mjs';

const USAGE = `Usage: node scripts/aeroplane/record.mjs [out.mp4] [options]

Options:
  [out.mp4]       Output video (default: aeroplane-walkthrough.mp4 in the repo root)
  --workers N     Number of browser workers (default: 3)
  --crf N         H.264 CRF (default: 17)
  --from SEC      First second to draw (default: 0)
  --to SEC        End second to draw, exclusive (default: 0 = end)
  --fps N         Frames per second (default: 60)
  --still A,B     Write PNG stills at the given seconds instead of a video
  --ss N          Drawing supersampling factor (default: 2)
  --fresh         Discard existing parts and start over
  --no-sound      Skip sound synthesis and muxing
  --sound-only    Remake sound from the saved telemetry and mux again
  -h, --help      Show this help`;
const TELEMETRY_COLUMNS = ['t', 'n1', 'thr', 'V', 'h', 'alpha', 'sep', 'stalled', 'onGround', 'gear', 'flap', 'spoiler', 'qbar', 'nz', 'rate', 'blending', 'phase', 'sub'];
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

function parseArgs(argv) {
  const o = { out: null, workers: 3, crf: 17, from: 0, to: 0, fps: 60, still: null, fresh: false, ss: 2, noSound: false, soundOnly: false };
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
    if (a === '--no-sound') {
      o.noSound = true;
      continue;
    }
    if (a === '--sound-only') {
      o.soundOnly = true;
      continue;
    }
    if (a === '--workers' || a === '--crf' || a === '--from' || a === '--to' || a === '--fps' || a === '--still' || a === '--ss') {
      const v = take(++i, a);
      if (a === '--still') o.still = v.split(',').map((s) => num(s.trim(), '--still'));
      else if (a === '--workers') o.workers = num(v, a);
      else if (a === '--crf') o.crf = num(v, a);
      else if (a === '--from') o.from = num(v, a);
      else if (a === '--to') o.to = num(v, a);
      else if (a === '--ss') o.ss = num(v, a);
      else o.fps = num(v, a);
      continue;
    }
    if (a.startsWith('--workers=')) { o.workers = num(a.slice(10), '--workers'); continue; }
    if (a.startsWith('--crf=')) { o.crf = num(a.slice(6), '--crf'); continue; }
    if (a.startsWith('--from=')) { o.from = num(a.slice(7), '--from'); continue; }
    if (a.startsWith('--to=')) { o.to = num(a.slice(5), '--to'); continue; }
    if (a.startsWith('--fps=')) { o.fps = num(a.slice(6), '--fps'); continue; }
    if (a.startsWith('--still=')) { o.still = a.slice(8).split(',').map((s) => num(s.trim(), '--still')); continue; }
    if (a.startsWith('--ss=')) { o.ss = num(a.slice(5), '--ss'); continue; }
    if (a.startsWith('--')) throw new Error(`Unknown option: ${a}`);
    if (o.out === null) o.out = a;
    else throw new Error(`Unexpected argument: ${a}`);
  }

  if (!Number.isInteger(o.workers) || o.workers < 1) throw new Error('--workers must be a positive integer');
  if (!Number.isInteger(o.crf) || o.crf < 0 || o.crf > 51) throw new Error('--crf must be an integer in [0, 51]');
  if (!(o.fps > 0)) throw new Error('--fps must be positive');
  if (!Number.isInteger(o.ss) || o.ss < 1) throw new Error('--ss must be a positive integer');
  if (o.from < 0 || o.to < 0) throw new Error('--from and --to must be non-negative');
  if (o.to > 0 && o.to <= o.from) throw new Error('--to must be greater than --from');
  if (o.still !== null) {
    if (o.still.length === 0) throw new Error('--still needs at least one time');
    if (o.still.some((t) => t < 0)) throw new Error('--still times must be non-negative');
  }
  if (o.noSound && o.soundOnly) throw new Error('--no-sound and --sound-only cannot be used together');
  if (o.still !== null && o.soundOnly) throw new Error('--still and --sound-only cannot be used together');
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

function round4(v) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10000) / 10000 : v;
}

function roundSig(v, sig = 5) {
  if (!Number.isFinite(v)) return v;
  if (v === 0) return 0;
  const d = Math.ceil(Math.log10(Math.abs(v)));
  const pow = Math.pow(10, sig - d);
  const r = Math.round(v * pow) / pow;
  return Object.is(r, -0) ? 0 : r;
}

function roundTelemetry(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? roundSig(v, 5) : null;
  return v;
}

async function fileExists(p) {
  try {
    const st = await fs.stat(p);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

function formatStillTime(t) {
  return String(t);
}

function partArgs(fps, crf, tmp) {
  return [
    '-framerate', String(fps), '-f', 'image2pipe', '-c:v', 'mjpeg', '-i', '-',
    '-an', '-c:v', 'libx264', '-preset', 'medium', '-tune', 'stillimage', '-crf', String(crf), '-pix_fmt', 'yuv420p',
    '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-r', String(fps), '-f', 'mp4', tmp,
  ];
}

function startFfmpeg(args, cwd, active) {
  const proc = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd, stdio: ['pipe', 'ignore', 'pipe'] });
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

async function injectOverlay(page, pressPoints) {
  await page.evaluate((presses) => {
    if (document.getElementById('__record_cursor')) return;
    const NS = 'http://www.w3.org/2000/svg';
    const host = document.createElement('div');
    host.id = '__record_cursor';
    host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;z-index:99999;overflow:visible;';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', '28');
    svg.setAttribute('height', '28');
    svg.setAttribute('viewBox', '0 0 28 28');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:absolute;left:0;top:0;overflow:visible;display:block;';
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', 'M0 0 L0 22 L6 16.8 L9.8 25 L13.4 23.3 L9.6 15.2 L18 15.2 Z');
    p.setAttribute('fill', '#000');
    p.setAttribute('stroke', '#fff');
    p.setAttribute('stroke-width', '1.5');
    p.setAttribute('stroke-linejoin', 'round');
    p.setAttribute('stroke-linecap', 'round');
    svg.appendChild(p);
    const ring = document.createElement('div');
    ring.style.cssText = 'position:absolute;left:0;top:0;width:26px;height:26px;margin-left:-13px;margin-top:-13px;border:2.5px solid #c8321f;border-radius:50%;box-sizing:border-box;opacity:0;display:none;will-change:transform,opacity;';
    host.appendChild(svg);
    host.appendChild(ring);
    document.documentElement.appendChild(host);
    window.__recordPresses = presses;
    window.__setRecordFrame = (t, x, y) => {
      svg.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      let best = null;
      let bestAge = Infinity;
      for (const q of window.__recordPresses) {
        const age = t - q.t;
        if (age >= 0 && age < 0.45 && age < bestAge) {
          best = q;
          bestAge = age;
        }
      }
      if (best) {
        const u = bestAge / 0.45;
        const size = 6 + 20 * u;
        ring.style.display = 'block';
        ring.style.opacity = String(Math.max(0, 1 - u));
        ring.style.width = `${size}px`;
        ring.style.height = `${size}px`;
        ring.style.marginLeft = `${-size / 2}px`;
        ring.style.marginTop = `${-size / 2}px`;
        ring.style.transform = `translate3d(${best.x}px, ${best.y}px, 0)`;
      } else {
        ring.style.display = 'none';
        ring.style.opacity = '0';
      }
    };
  }, pressPoints);
}

async function measureRects(page) {
  return page.evaluate(() => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
    };
    const one = (sel) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error(`Missing element ${sel}`);
      return box(el);
    };
    return {
      stage: one('#stage'),
      forces: one('#t-forces'),
      pressure: one('#t-pressure'),
      section: one('#t-section'),
      labels: one('#t-labels'),
      orbit: one('#t-orbit'),
      cruise: one('#p-list button[data-phase="2"]'),
      recovery: one('[data-phase="5"]'),
      throttle: one('#c-throttle'),
      timeline: one('#timeline'),
    };
  });
}

async function preparePage(page) {
  const rects = await measureRects(page);
  await page.click('#t-section');
  await page.evaluate(() => { for (let i = 0; i < 5; i++) window.sim.tick(1 / 60); });
  rects.sec = await page.evaluate(() => {
    const el = document.querySelector('#sec');
    if (!el) throw new Error('Missing element #sec');
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
  });
  await page.click('#t-section');
  await page.click('#t-forces');
  await page.evaluate((startT) => {
    const sim = window.sim;
    sim.flight.seek(startT);
    sim.flight.play();
    for (let i = 0; i < 30; i++) {
      sim.tick(1 / 60);
      sim.flight.seek(startT);
    }
  }, START_T);
  return rects;
}

async function muxAudio(videoPath, wavPath, outPath, activeFfmpeg) {
  const tmp = outPath + '.mux.tmp.mp4';
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', videoPath, '-i', wavPath,
    '-map', '0:v:0', '-map', '1:a:0',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest',
    '-movflags', '+faststart', tmp,
  ];
  const ff = startFfmpeg(args, path.dirname(outPath), activeFfmpeg);
  try {
    await ff.done;
  } catch (err) {
    try { ff.proc.kill('SIGKILL'); } catch {}
    await ff.done.catch(() => {});
    throw err;
  }
  await fs.rename(tmp, outPath);
}

async function main() {
  const startedAt = performance.now();
  let server = null;
  const browsers = new Set();
  const pages = new Set();
  const activeFfmpeg = new Set();
  const recordErrors = new Set();
  const reportRecordError = (message) => {
    if (recordErrors.has(message)) return;
    recordErrors.add(message);
    console.error(`[record] ${message}`);
  };
  let stopped = false;

  try {
    const opts = parseArgs(process.argv.slice(2));
    const scriptDir = path.dirname(fileURLToPath(import.meta.url));
    const repoRoot = path.resolve(scriptDir, '../..');
    const outPath = opts.out ? path.resolve(opts.out) : path.join(repoRoot, 'aeroplane-walkthrough.mp4');
    const outBase = /\.mp4$/i.test(outPath) ? outPath.slice(0, -4) : outPath;
    const telemetryPath = outBase + '.json';
    const wavPath = outBase + '.wav';

    if (opts.soundOnly) {
      let telemetry;
      try {
        telemetry = JSON.parse(await fs.readFile(telemetryPath, 'utf8'));
      } catch {
        throw new Error(`Missing telemetry for --sound-only: ${telemetryPath}`);
      }
      if (!existsSync(outPath)) throw new Error(`Missing video for --sound-only: ${outPath}`);
      await makeSound(telemetry, wavPath);
      console.log(`[sound] ${wavPath}`);
      await muxAudio(outPath, wavPath, outPath, activeFfmpeg);
      console.log(`[done] ${outPath} | sound only`);
      return;
    }

    const distDir = path.resolve(repoRoot, 'dist');
    if (!existsSync(distDir)) throw new Error(`Missing dist directory: ${distDir}`);

    const { chromium } = loadPlaywright();
    server = await startServer(distDir);
    const port = server.address().port;
    const ss = opts.ss;
    const url = `http://127.0.0.1:${port}/aeroplane/?record&ss=${ss}`;
    const launchBrowser = async () => {
      const b = await chromium.launch({
        headless: true,
        args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', ...(process.env.SOFTWARE_GL ? ['--use-gl=angle', '--use-angle=swiftshader'] : ['--enable-gpu'])],
      });
      browsers.add(b);
      return b;
    };

    const mouse = new WeakMap();

    async function stepFrame(page, f, draw, ctx) {
      const t = f / ctx.fps;
      const c = ctx.walk.cursor(t);
      let m = mouse.get(page);
      if (!m) {
        m = { x: NaN, y: NaN, down: false };
        mouse.set(page, m);
      }
      if (c.x !== m.x || c.y !== m.y) {
        await page.mouse.move(c.x, c.y);
        m.x = c.x;
        m.y = c.y;
      }
      if (c.down !== m.down) {
        if (c.down) await page.mouse.down();
        else await page.mouse.up();
        m.down = c.down;
      }
      const result = await page.evaluate(({ fps, t, x, y, down, draw }) => {
        if (window.__setRecordFrame) window.__setRecordFrame(t, x, y, down);
        const sim = window.sim;
        sim.tick(1 / fps);
        const stepMs = 1000 / fps;
        const errors = [];
        for (const anim of document.getAnimations()) {
          try {
            if (!anim.effect) continue;
            if (anim.playState !== 'paused') anim.pause();
            const timing = anim.effect.getComputedTiming();
            let ct = anim.currentTime == null ? 0 : Number(anim.currentTime);
            ct += stepMs;
            const end = timing.endTime;
            if (Number.isFinite(end) && ct >= end) {
              anim.currentTime = end;
              anim.finish();
            } else {
              anim.currentTime = ct;
            }
          } catch (err) {
            errors.push(err && err.message ? err.message : String(err));
          }
        }
        if (draw) sim.draw();
        const s = sim.state;
        const paused = s.paused ?? sim.flight?.paused ?? false;
        const rate = paused ? 0 : (s.rate ?? sim.flight?.rate ?? 1);
        return {
          t,
          n1: s.n1,
          thr: s.thr,
          V: s.V,
          h: s.h,
          alpha: s.alpha,
          sep: s.sep,
          stalled: s.stalled,
          onGround: s.onGround,
          gear: s.gear,
          flap: s.flap,
          spoiler: s.spoiler,
          qbar: s.qbar,
          nz: s.nz,
          rate,
          blending: s.blending,
          phase: s.phase,
          sub: s.sub,
          errors,
        };
      }, { fps: ctx.fps, t, x: c.x, y: c.y, down: c.down, draw });
      for (const message of result.errors) reportRecordError(message);
      return result;
    }

    async function runStills(page, ctx, totalFrames, opts, outPath) {
      const byFrame = new Map();
      for (const t of opts.still) {
        const frame = Math.min(totalFrames - 1, Math.max(0, Math.round(t * ctx.fps)));
        if (!byFrame.has(frame)) byFrame.set(frame, []);
        byFrame.get(frame).push({ t, file: `${outPath}.${formatStillTime(t)}.png` });
      }
      let current = 0;
      for (const frame of [...byFrame.keys()].sort((a, b) => a - b)) {
        for (let f = current; f < frame; f++) await stepFrame(page, f, false, ctx);
        await stepFrame(page, frame, true, ctx);
        const png = await page.screenshot({ type: 'png' });
        for (const target of byFrame.get(frame)) {
          await fs.mkdir(path.dirname(target.file), { recursive: true });
          await fs.writeFile(target.file, png);
          console.log(`[still] ${target.file}`);
        }
        current = frame + 1;
      }
    }

    const newPage = async (b) => {
      const p = await b.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
      pages.add(p);
      p.on('pageerror', (e) => console.error(`[pageerror] ${e.message}`));
      p.on('console', (m) => {
        if (m.type() === 'error') console.error(`[console.error] ${m.text()}`);
      });
      p.on('requestfailed', (r) => console.error(`[requestfailed] ${r.url()} ${r.failure()?.errorText || ''}`));
      await p.goto(url, { waitUntil: 'load', timeout: 120000 });
      await p.waitForFunction(() => document.documentElement.dataset.ready === '1' && window.sim && typeof window.sim.tick === 'function' && typeof window.sim.draw === 'function' && window.sim.flight, undefined, { timeout: 120000 });
      return p;
    };

    const browser = await launchBrowser();
    const page0 = await newPage(browser);
    const rects = await preparePage(page0);
    const walk = buildWalkthrough(rects);
    const totalFrames = Math.max(1, Math.ceil(walk.duration * opts.fps - 1e-9));
    const pressPoints = walk.clicks.map((ct) => {
      const c = walk.cursor(ct);
      return { t: ct, x: c.x, y: c.y };
    });
    const ctx = { walk, fps: opts.fps };
    await injectOverlay(page0, pressPoints);

    if (opts.still) {
      await runStills(page0, ctx, totalFrames, opts, outPath);
      return;
    }

    const columns = {};
    for (const c of TELEMETRY_COLUMNS) columns[c] = [];
    for (let f = 0; f < totalFrames; f++) {
      const tele = await stepFrame(page0, f, false, ctx);
      for (const c of TELEMETRY_COLUMNS) columns[c].push(roundTelemetry(tele[c]));
    }
    const telemetry = {
      fps: opts.fps,
      duration: round4(walk.duration),
      columns,
      clicks: walk.clicks,
      beats: walk.beats,
    };
    await fs.mkdir(path.dirname(telemetryPath), { recursive: true });
    await fs.writeFile(telemetryPath, JSON.stringify(telemetry));
    console.log(`[telemetry] ${telemetryPath} (${totalFrames} frames)`);
    await page0.close();
    pages.delete(page0);
    await browser.close();
    browsers.delete(browser);

    const drawStart = Math.max(0, Math.ceil(opts.from * opts.fps - 1e-9));
    const drawEnd = opts.to > 0 ? Math.min(totalFrames, Math.max(drawStart, Math.ceil(opts.to * opts.fps - 1e-9))) : totalFrames;
    if (drawEnd <= drawStart) throw new Error(`Nothing to draw in [${opts.from}, ${opts.to || 'end'})`);

    const partsDir = outPath + '.parts';
    const keyPath = path.join(partsDir, 'key.json');
    const key = { fps: opts.fps, crf: opts.crf, duration: round4(walk.duration), ss, from: opts.from, to: opts.to, out: { width: 1920, height: 1080 } };
    let existingKey = null;
    try {
      existingKey = JSON.parse(await fs.readFile(keyPath, 'utf8'));
    } catch {}
    const sameKey = existingKey && existingKey.fps === key.fps && existingKey.crf === key.crf && existingKey.duration === key.duration && existingKey.ss === key.ss && existingKey.from === key.from && existingKey.to === key.to && existingKey.out?.width === key.out.width && existingKey.out?.height === key.out.height;
    if (opts.fresh || !sameKey) {
      await fs.rm(partsDir, { recursive: true, force: true });
    }
    await fs.mkdir(partsDir, { recursive: true });
    await fs.writeFile(keyPath, JSON.stringify(key) + '\n');

    const chunkSize = Math.max(1, Math.round(2 * opts.fps));
    const chunks = [];
    for (let idx = 0, start = 0; start < totalFrames; idx++, start += chunkSize) {
      const end = Math.min(totalFrames, start + chunkSize);
      const ds = Math.max(start, drawStart);
      const de = Math.min(end, drawEnd);
      if (ds < de) chunks.push({ idx, start, end, drawStart: ds, drawEnd: de, part: path.join(partsDir, String(idx).padStart(3, '0') + '.mp4') });
    }
    const tasks = [];
    for (const ch of chunks) if (!(await fileExists(ch.part))) tasks.push(ch);

    let progressFrames = 0;
    let progressTotal = tasks.reduce((n, task) => n + (task.drawEnd - task.drawStart), 0);
    let progressStart = 0;
    let lastProgressAt = 0;
    function noteFrame(now, drawn) {
      if (drawn) progressFrames++;
      if (now - lastProgressAt < 10000) return;
      lastProgressAt = now;
      const pct = progressTotal > 0 ? (progressFrames / progressTotal) * 100 : 0;
      const elapsed = (now - progressStart) / 1000;
      const remaining = progressFrames > 0 ? elapsed * (progressTotal - progressFrames) / progressFrames : 0;
      const eta = progressFrames > 0 ? `${Math.max(0, remaining).toFixed(1)}s` : 'unknown';
      console.log(`[progress] frames drawn ${progressFrames}/${progressTotal} (${pct.toFixed(1)}%) | estimated time left ${eta}`);
    }

    async function encodeChunk(page, task) {
      const tmp = task.part + '.tmp';
      const ff = startFfmpeg(partArgs(opts.fps, opts.crf, tmp), partsDir, activeFfmpeg);
      let elapsed = 0;
      const source = (async function* () {
        for (let f = task.start; f < task.end; f++) {
          if (stopped) throw new Error('Stopped');
          const t0 = performance.now();
          const draw = f >= task.drawStart && f < task.drawEnd;
          await stepFrame(page, f, draw, ctx);
          if (draw) {
            const jpeg = await page.screenshot({ type: 'jpeg', quality: 96 });
            noteFrame(performance.now(), true);
            yield jpeg;
          } else {
            noteFrame(performance.now(), false);
          }
          elapsed += performance.now() - t0;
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
      await fs.rename(tmp, task.part);
      const frames = task.drawEnd - task.drawStart;
      console.log(`[chunk ${String(task.idx).padStart(3, '0')}] ${task.start}-${task.end} drawn ${task.drawStart}-${task.drawEnd} ${(elapsed / Math.max(1, frames)).toFixed(2)} ms/frame`);
    }

    const workerCount = Math.max(0, Math.min(opts.workers, tasks.length));
    const workerPages = [];
    for (let i = 0; i < workerCount; i++) {
      const b = await launchBrowser();
      const p = await newPage(b);
      await preparePage(p);
      await injectOverlay(p, pressPoints);
      workerPages.push(p);
    }
    let nextTask = 0;
    progressStart = performance.now();
    lastProgressAt = progressStart;
    async function worker(wi) {
      const page = workerPages[wi];
      let cur = 0;
      while (!stopped) {
        const ti = nextTask++;
        if (ti >= tasks.length) break;
        const task = tasks[ti];
        for (; cur < task.start; cur++) await stepFrame(page, cur, false, ctx);
        await encodeChunk(page, task);
        cur = task.end;
      }
    }
    await Promise.all(workerPages.map((_, i) => worker(i)));

    for (const ch of chunks) if (!(await fileExists(ch.part))) throw new Error(`Missing part after encoding: ${ch.part}`);
    await fs.writeFile(path.join(partsDir, 'concat.txt'), chunks.map((ch) => `file ${path.basename(ch.part)}\n`).join(''));
    const concat = startFfmpeg(['-f', 'concat', '-safe', '0', '-i', 'concat.txt', '-c', 'copy', '-movflags', '+faststart', outPath], partsDir, activeFfmpeg);
    await concat.done;
    await fs.rm(partsDir, { recursive: true, force: true });
    console.log(`[picture] ${outPath} | ${walk.duration.toFixed(2)}s | ${totalFrames} frames`);

    if (!opts.noSound) {
      await makeSound(telemetry, wavPath);
      console.log(`[sound] ${wavPath}`);
      await muxAudio(outPath, wavPath, outPath, activeFfmpeg);
    }
    console.log(`[done] ${outPath} | ${walk.duration.toFixed(2)}s | ${totalFrames} frames | ${((performance.now() - startedAt) / 1000).toFixed(1)}s`);
  } catch (err) {
    stopped = true;
    console.error(err && err.stack || err);
    process.exitCode = 1;
  } finally {
    for (const p of activeFfmpeg) {
      try { p.kill('SIGKILL'); } catch {}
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
