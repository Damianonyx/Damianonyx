// Renders the film frame by frame to an MP4 with its soundtrack.
//
//   node scripts/ant/render.mjs [out.mp4] [--workers 3] [--msaa 4] [--from 0] [--to 60] [--order interleave] [--keep] [--chunks-only]
//
// Needs Playwright's Chromium and ffmpeg. Every frame is drawn from its own
// timestamp, so the result is exact however slow the machine is. Set
// SOFTWARE_GL=1 where there is no GPU. Loading the page can take minutes in
// software rendering, so the wait is generous.
//
// Chunks of 30 frames (0.5 s) are written to `${out}.parts` and survive an
// interrupted render: a restart skips what is already there. Frames are read
// back as raw pixels (a JPEG or PNG of the canvas would lose the dark
// gradients) and only ever encoded losslessly enough to be re-encoded once
// more at the end.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { open, ROOT } from '../universe/browser.mjs';

const DURATION = 60; // seconds, as in dist/ant/src/camera.js
const FILM = 'ant';
const WIDTH = 1920, HEIGHT = 1080, FPS = 60;
const CHUNK = 30; // frames per chunk: 0.5 s
const RETRIES = 5; // browser restarts allowed for one chunk
const READY_MS = 900000; // software rendering can be very slow to load
const READY = () => document.documentElement.dataset.ready === '1';
const TAG = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];
// full-range RGB in, limited-range bt709 out
const RANGE = 'scale=in_range=full:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int';

const argv = process.argv.slice(2);
const num = (name, fallback) => {
  const i = argv.indexOf('--' + name);
  return i < 0 ? fallback : +argv.splice(i, 2)[1];
};
const flag = (name) => {
  const i = argv.indexOf('--' + name);
  if (i < 0) return false;
  argv.splice(i, 1);
  return true;
};
const workers = num('workers', 3), msaa = num('msaa', 4);
const keep = flag('keep'), chunksOnly = flag('chunks-only');
const order = (() => {
  const i = argv.indexOf('--order');
  return i < 0 ? 'sequential' : String(argv.splice(i, 2)[1]);
})();
const from = num('from', 0), to = num('to', DURATION);
const out = path.resolve(argv[0] ?? 'ant.mp4');

const parts = `${out}.parts`;
fs.mkdirSync(parts, { recursive: true });

const ffmpeg = (...a) => spawn('ffmpeg', ['-y', '-loglevel', 'error', ...a], { stdio: ['pipe', 'inherit', 'inherit'] });
const done = async (p) => {
  const [code] = await once(p, 'close');
  if (code) throw new Error(`ffmpeg failed (${code})`);
};

const total = Math.round(DURATION * FPS);
const first = Math.max(0, Math.round(from * FPS));
const last = Math.min(total, Math.round(to * FPS));
if (last <= first) throw new Error(`nothing to draw between ${from} s and ${to} s`);

// chunks by their first frame; only the ones asked for
const queue = [];
for (let f = first; f < last; f += CHUNK) {
  queue.push({
    i: f / CHUNK,
    f0: f,
    n: Math.min(CHUNK, last - f),
    file: path.join(parts, `${String(f / CHUNK).padStart(3, '0')}.mp4`),
  });
}
const todo = queue.filter((c) => !fs.existsSync(c.file));

// sequential: the frames in order; interleave: every worker starts in a
// different region of the film, then fills in between
if (order === 'interleave') {
  const n = Math.max(1, workers), buckets = Array.from({ length: n }, () => []);
  todo.forEach((c, k) => buckets[k % n].push(c));
  todo.length = 0;
  for (let k = 0; k < n; k++) todo.push(...buckets[k]);
} else if (order !== 'sequential') {
  throw new Error(`unknown --order ${order}`);
}

const began = Date.now();
let doneFrames = 0, failed = false;
const eta = () => {
  if (!doneFrames) return 'eta --:--';
  const left = (last - first - doneFrames) / doneFrames * (Date.now() - began);
  const s = Math.round(left / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return `eta ${h ? h + ':' : ''}${String(h ? m : Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

// the raw RGBA of the canvas, alpha dropped on the way out: 1920*1080*3 bytes
const pixels = (t) => {
  window.film.draw(t);
  const canvas = document.getElementById('film');
  const gl = canvas.getContext('webgl2');
  if (!gl) throw new Error('the film canvas has no webgl2 context to read from');
  const w = canvas.width, h = canvas.height;
  const px = new Uint8Array(w * h * 4), rgb = new Uint8Array(w * h * 3);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
    rgb[i] = px[j]; rgb[i + 1] = px[j + 1]; rgb[i + 2] = px[j + 2];
  }
  let s = '';
  for (let i = 0; i < rgb.length; i += 0x8000) s += String.fromCharCode.apply(null, rgb.subarray(i, i + 0x8000));
  return { w, h, b64: btoa(s) };
};
const send = async (enc, b64) => {
  if (!enc.stdin.write(Buffer.from(b64, 'base64'))) await once(enc.stdin, 'drain');
};

// one browser each: tabs of one browser would queue for the same graphics process
const work = async () => {
  let ctx = null;
  const fresh = async () => {
    await ctx?.close().catch(() => {}); // also on a crash, where close() hangs
    const next = await open();
    const page = await next.browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
    page.on('pageerror', (e) => console.error(e));
    page.on('crash', () => console.error('page crashed'));
    await page.goto(`${next.url}/dist/${FILM}/index.html?still&w=${WIDTH}&msaa=${msaa}`);
    await page.waitForFunction(READY, null, { timeout: READY_MS });
    ctx = next;
    return page;
  };
  try {
    for (let c; (c = todo.shift()) !== undefined; ) {
      if (failed) return;
      let ok = false;
      for (let attempt = 1; attempt <= RETRIES && !ok; attempt++) {
        const tmp = c.file + '.tmp.mp4';
        const beganChunk = Date.now();
        let enc = null, n = 0;
        // raw RGB24 frames, bottom-up, alpha dropped: lossless, and far faster
        // than an image format, which would smear the dark gradients
        enc = ffmpeg('-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${WIDTH}x${HEIGHT}`, '-r', String(FPS), '-i', '-',
          '-vf', RANGE, ...TAG, '-c:v', 'libx264', '-preset', 'medium', '-crf', '12', '-pix_fmt', 'yuv420p', tmp);
        enc.on('error', (e) => console.error(e));
        const ended = done(enc).catch((e) => { throw e; });
        try {
          const page = await fresh();
          for (let f = c.f0; f < c.f0 + c.n; f++) {
            const px = await page.evaluate(pixels, f / FPS);
            if (px.w !== WIDTH || px.h !== HEIGHT) throw new Error(`frame ${f} is ${px.w}x${px.h}, expected ${WIDTH}x${HEIGHT}`);
            await send(enc, px.b64);
            n++;
          }
          enc.stdin.end();
          await ended;
          enc = null;
          fs.renameSync(tmp, c.file); // the chunk is finished: it survives the rest
          ok = true;
        } catch (e) {
          enc?.stdin.destroy();
          enc?.kill('SIGKILL');
          await ended.catch(() => {});
          fs.rmSync(tmp, { force: true });
          console.error(`frame ${c.f0 + n} (${((c.f0 + n) / FPS).toFixed(2)} s), attempt ${attempt} of ${RETRIES}: ${e.message}`);
          if (attempt >= RETRIES) throw new Error(`chunk ${c.i} failed: ${e.message}`);
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
      if (!ok) throw new Error(`chunk ${c.i} failed`);
      doneFrames += c.n;
      const ms = (Date.now() - beganChunk) / c.n;
      console.log(`chunk ${String(c.i).padStart(3, '0')} (${(c.f0 / FPS).toFixed(1)}–${((c.f0 + c.n) / FPS).toFixed(1)} s) done, ${ms.toFixed(0)} ms per frame, ${eta()}`);
    }
  } finally {
    if (!ctx) return;
    await ctx.close().catch(() => {});
  }
};

try {
  await Promise.all(Array.from({ length: Math.min(workers, todo.length) }, work));
  if (failed) process.exitCode = 1;
} catch (e) {
  failed = true;
  console.error(e);
  process.exitCode = 1;
}
if (failed) {
  console.error(`stopped; ${doneFrames} of ${last - first} frames done, finished chunks are in ${parts}`);
} else if (!todo.length && doneFrames === 0 && queue.length) {
  console.log(`all ${queue.length} chunks already done`);
}

if (failed || chunksOnly) {
  console.log(chunksOnly ? `chunks only: ${queue.map((c) => c.file).join(' ')}` : 'nothing joined');
} else {
  // concat the chunks and re-encode once for delivery, with the sound under them
  const list = path.join(parts, 'list.txt');
  fs.writeFileSync(list, queue.map((c) => `file '${c.file}'`).join('\n'));
  const wav = path.join(ROOT, `dist/${FILM}/assets/colony.wav`);
  const mp3 = path.join(ROOT, `dist/${FILM}/assets/colony.mp3`);
  const score = fs.existsSync(wav) ? wav : fs.existsSync(mp3) ? mp3 : null;
  if (!score) console.warn(`No assets/colony.wav or colony.mp3 yet: this video will be silent. See README.md.`);
  const join = path.join(parts, 'join.mp4');
  await done(ffmpeg('-f', 'concat', '-safe', '0', '-i', list, ...(score ? ['-i', score] : []),
    '-map', '0:v:0', ...(score ? ['-map', '1:a:0'] : []),
    '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.2', '-preset', 'slow', '-crf', '17',
    '-maxrate', '24M', '-bufsize', '48M', '-pix_fmt', 'yuv420p', '-g', '120', '-bf', '3',
    '-vf', RANGE, ...TAG, '-r', String(FPS), '-fps_mode', 'cfr', '-frames:v', String(last - first),
    ...(score ? ['-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-ac', '2'] : []),
    '-t', String((last - first) / FPS), '-movflags', '+faststart', join));
  fs.renameSync(join, out);
  if (!keep) fs.rmSync(parts, { recursive: true, force: true });
  else console.log(`chunks kept in ${parts}`);

  // report what was actually written
  const probe = spawn('ffprobe', ['-v', 'error', '-count_packets', '-show_entries',
    'stream=codec_type,width,height,avg_frame_rate,nb_read_packets,duration', '-show_entries', 'format=size,duration',
    '-of', 'json', out], { stdio: ['ignore', 'pipe', 'inherit'] });
  let json = '';
  probe.stdout.on('data', (d) => (json += d));
  await once(probe, 'close');
  const info = JSON.parse(json), v = info.stream.find((s) => s.codec_type === 'video'), a = info.stream.find((s) => s.codec_type === 'audio');
  console.log(`${v.width}x${v.height}  ${v.avg_frame_rate} fps  ${v.nb_read_packets} frames  video ${Number(v.duration).toFixed(3)} s  audio ${a ? Number(a.duration).toFixed(3) + ' s' : 'none'}  ${(info.format.size / 1048576).toFixed(2)} MiB  (${info.format.duration} s)`);
  console.log(out);
}
