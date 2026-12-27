// Renders the film frame by frame to an MP4 with its soundtrack.
//
//   SOFTWARE_GL=1 node scripts/ant/render.mjs ant.mp4 [--workers 4] [--from 0] [--to 60] [--width 1920] [--fps 60] [--minutes 0] [--chunks-only]
//
// Needs Playwright's Chromium and ffmpeg. Every frame is drawn from its own timestamp, so the result is
// the same however slow the machine is. Set SOFTWARE_GL=1 where there is no GPU. Half-second chunks go to
// <out>.parts and survive an interruption: a restart skips what is there. --minutes stops (exit code 3)
// after that time; run it again to go on. One browser per worker, because one alone does not fill the cores.
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { open } from '../universe/browser.mjs';

const argv = process.argv.slice(2), num = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : +argv.splice(i, 2)[1]; }, flag = (n) => { const i = argv.indexOf('--' + n); return i >= 0 && !!argv.splice(i, 1); };
const workers = num('workers', 4), W = num('width', 1920), H = Math.round(W * 9 / 16), FPS = num('fps', 60), from = num('from', 0), to = num('to', 60), minutes = num('minutes', 0), chunksOnly = flag('chunks-only');
const out = path.resolve(argv[0] ?? 'ant.mp4'), parts = `${out}.parts`, SIZE = Math.max(1, Math.round(FPS / 2)); fs.mkdirSync(parts, { recursive: true });
const sound = path.resolve(import.meta.dirname, '../../dist/ant/assets/colony.wav');
const TAG = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'], first = Math.round(from * FPS), last = Math.round(to * FPS), chunks = [];
for (let f = first; f < last; f += SIZE) chunks.push({ f, n: Math.min(SIZE, last - f), file: path.join(parts, `${String(f).padStart(5, '0')}.mkv`) });
// spread over the film, so that every worker meets light and heavy scenes and the estimate is fair
const todo = chunks.filter((c) => !fs.existsSync(c.file)).map((c, i) => [(i * 0.618034) % 1, c]).sort((a, b) => a[0] - b[0]).map((x) => x[1]), t0 = Date.now(), total = todo.reduce((a, c) => a + c.n, 0); let done = 0, stop = false;

// runs in the page: draw, read back, flip and drop alpha; the bytes travel as base64
const frame = async (t) => {
  const { film } = window, gl = film.renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, a = window.__a ??= new Uint8Array(w * h * 4), b = window.__b ??= new Uint8Array(w * h * 3); film.draw(t); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, a);
  for (let y = 0; y < h; y++) for (let x = 0, i = (h - 1 - y) * w * 4, j = y * w * 3; x < w; x++, i += 4, j += 3) { b[j] = a[i]; b[j + 1] = a[i + 1]; b[j + 2] = a[i + 2]; }
  const url = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(new Blob([b])); }); return { w, h, s: url.slice(url.indexOf(',') + 1) };
};
async function work(id) {
  let ctx = null, page = null, fails = 0; const errors = [];
  while (!stop && todo.length) {
    const c = todo.shift(), tmp = c.file + '.tmp';
    try {
      if (!page) { ctx = await open(); page = await ctx.browser.newPage({ viewport: { width: W, height: H } }); page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); }); await page.goto(`${ctx.url}/dist/ant/index.html?still&w=${W}&msaa=4`); await page.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 600000 }); await page.evaluate(() => window.film.draw(20)); }
      const enc = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-', '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int', ...TAG, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '8', '-pix_fmt', 'yuv420p', '-f', 'matroska', tmp], { stdio: ['pipe', 'inherit', 'inherit'] }), closed = once(enc, 'close');
      for (let k = 0; k < c.n; k++) { const p = await page.evaluate(frame, (c.f + k) / FPS); if (p.w !== W || p.h !== H) throw new Error(`frame is ${p.w}x${p.h}`); if (errors.length) throw new Error(errors.splice(0).join('\n')); if (!enc.stdin.write(Buffer.from(p.s, 'base64'))) await once(enc.stdin, 'drain'); done++; }
      enc.stdin.end(); if ((await closed)[0]) throw new Error('ffmpeg failed'); fs.renameSync(tmp, c.file); const dt = (Date.now() - t0) / 1000; console.log(`${(c.f / FPS).toFixed(1)}s  ${done}/${total}  ${(dt / done).toFixed(2)} s/frame  left ${((total - done) * dt / done / 60).toFixed(0)} min`);
    } catch (e) { console.error(`worker ${id}: ${e.message}`); todo.push(c); await ctx?.close?.().catch(() => {}); page = null; if (++fails > 4) throw e; }
    if (minutes && Date.now() - t0 > minutes * 60000) stop = true;
  }
  await ctx?.close?.().catch(() => {});
}
await Promise.all(Array.from({ length: Math.min(workers, todo.length) }, (_, i) => new Promise((r) => setTimeout(r, i * 1500)).then(() => work(i))));
if (chunks.some((c) => !fs.existsSync(c.file))) { console.log('not finished yet: run again to go on'); process.exit(3); }
if (chunksOnly) process.exit(0);
const list = path.join(parts, 'list.txt'); fs.writeFileSync(list, chunks.map((c) => `file '${c.file}'`).join('\n'));
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-stats', '-r', String(FPS), '-f', 'concat', '-safe', '0', '-i', list, '-ss', String(from), '-t', String(to - from), '-i', sound, '-map', '0:v', '-map', '1:a', ...TAG, '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-maxrate', '28M', '-bufsize', '56M', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-af', 'volume=-1.5dB', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', out], { stdio: 'inherit' });
console.log(out);
