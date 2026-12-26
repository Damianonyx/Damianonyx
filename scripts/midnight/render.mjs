// Renders the film frame by frame to an MP4 with its soundtrack.
//
//   node scripts/midnight/render.mjs [out.mp4] [--width 1920] [--fps 60] [--workers 3] [--msaa 4] [--crf 18]
//
// Needs Playwright's Chromium and ffmpeg. Every frame is drawn from its own
// timestamp, so the result is exact however slow the machine is. Set
// SOFTWARE_GL=1 where there is no GPU. Finished chunks are kept next to the
// output until the end, so an interrupted render picks up where it stopped.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { open, ROOT } from '../universe/browser.mjs';

const DURATION = 45; // seconds, as in dist/midnight/src/camera.js

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name);
  return i < 0 ? fallback : +args.splice(i, 2)[1];
};
const width = opt('width', 1920), fps = opt('fps', 60), workers = opt('workers', 3), msaa = opt('msaa', 4), crf = opt('crf', 18);
const out = path.resolve(args[0] ?? 'midnight.mp4');
const parts = `${out}.${width}x${fps}.parts`;
fs.mkdirSync(parts, { recursive: true });

const ffmpeg = (...a) => spawn('ffmpeg', ['-y', '-loglevel', 'error', ...a], { stdio: ['pipe', 'inherit', 'inherit'] });
const done = async (p) => {
  const [code] = await once(p, 'close');
  if (code) throw new Error(`ffmpeg failed (${code})`);
};

const total = Math.round(DURATION * fps), size = fps; // one-second chunks
const queue = [];
for (let i = 0; i * size < total; i++) queue.push(i);
const file = (i) => path.join(parts, `${String(i).padStart(3, '0')}.mp4`);
const todo = queue.filter((i) => !fs.existsSync(file(i)));

const began = Date.now();
let drawn = 0;
const work = async () => {
  // a browser each: tabs of one browser would queue for the same graphics process
  const { browser, url, close } = await open();
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(e));
  await page.goto(`${url}/dist/midnight/index.html?still&w=${width}&msaa=${msaa}`);
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 300000 });
  for (let i; (i = todo.shift()) !== undefined; ) {
    const tmp = file(i) + '.tmp.mp4';
    const enc = ffmpeg('-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(fps), '-i', '-', '-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf),
      '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2:in_range=full:out_range=tv:out_color_matrix=bt709', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', tmp);
    const ended = done(enc);
    for (let f = i * size; f < Math.min(total, (i + 1) * size); f++) {
      const jpg = await page.evaluate((t) => {
        window.film.draw(t);
        return document.getElementById('film').toDataURL('image/jpeg', 0.97);
      }, f / fps);
      if (!enc.stdin.write(Buffer.from(jpg.slice(23), 'base64'))) await once(enc.stdin, 'drain');
      drawn++;
    }
    enc.stdin.end();
    await ended;
    fs.renameSync(tmp, file(i));
    console.log(`second ${i} done, ${((Date.now() - began) / drawn).toFixed(0)} ms per frame overall`);
  }
  await close();
};
await Promise.all(Array.from({ length: Math.min(workers, todo.length) }, work));

// join the chunks and lay the sound under them, minus its run-in
const score = path.join(ROOT, 'dist/midnight/assets/rain.mp3'), sound = fs.existsSync(score);
if (!sound) console.warn('No assets/rain.mp3 yet: this video will be silent. See README.md.');
fs.writeFileSync(path.join(parts, 'list.txt'), queue.map((i) => `file '${file(i)}'`).join('\n'));
await done(ffmpeg('-f', 'concat', '-safe', '0', '-i', path.join(parts, 'list.txt'), ...(sound ? ['-i', score,
  '-filter_complex', `[1:a]atrim=0.25:${0.25 + DURATION},asetpts=PTS-STARTPTS[a]`, '-map', '0:v', '-map', '[a]', '-c:a', 'aac', '-b:a', '256k'] : []),
  '-c:v', 'copy', '-t', String(DURATION), '-movflags', '+faststart', out));
fs.rmSync(parts, { recursive: true });
console.log(out);
