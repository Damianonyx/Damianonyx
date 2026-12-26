// Renders "The Art of Sound" frame by frame to an MP4 with its soundtrack.
//
//   node scripts/sound/render.mjs [out.mp4] [--width 1920] [--fps 60] [--samples 10] [--msaa 0]
//                                 [--workers 4] [--crf 17] [--maxrate 0] [--from 0] [--to 45] [--keep 1]
//
// Needs Playwright's Chromium and ffmpeg. Every frame is drawn from its own timestamp,
// so the result is exact however slow the machine is. --samples is the number of
// sub-frames averaged for motion blur in the fastest moments. Finished chunks are kept
// next to the output until the end, so an interrupted render picks up where it stopped.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { open, ROOT } from '../universe/browser.mjs';

process.env.SOFTWARE_GL ??= process.env.HARDWARE_GL ? '' : '1';

const DURATION = 45;
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name);
  return i < 0 ? fallback : +args.splice(i, 2)[1];
};
const width = opt('width', 1920), fps = opt('fps', 60), samples = opt('samples', 10), msaa = opt('msaa', 0);
const workers = opt('workers', 4), crf = opt('crf', 17), maxrate = opt('maxrate', 0);
const from = opt('from', 0), to = opt('to', DURATION), keep = opt('keep', 0);
const out = path.resolve(args[0] ?? 'the-art-of-sound.mp4');
const parts = `${out}.${width}x${fps}.parts`;
fs.mkdirSync(parts, { recursive: true });

const ffmpeg = (...a) => spawn('ffmpeg', ['-y', '-loglevel', 'error', ...a], { stdio: ['pipe', 'inherit', 'inherit'] });
const done = async (p) => {
  const [code] = await once(p, 'close');
  if (code) throw new Error(`${p.spawnfile} failed (${code})`);
};

// half-second chunks, stored almost losslessly; the final encode happens once, at the end
const size = Math.round(fps / 2), total = Math.round(DURATION * fps);
const chunks = [];
for (let i = 0; i * size < total; i++) if ((i + 1) * size > from * fps && i * size < to * fps) chunks.push(i);
const file = (i) => path.join(parts, `${String(i).padStart(3, '0')}.mkv`);
const todo = chunks.filter((i) => !fs.existsSync(file(i)));

const began = Date.now();
let drawn = 0;
const work = async () => {
  // a browser each: tabs of one browser would queue for the same graphics process
  const { browser, url, close } = await open();
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(e));
  page.on('console', (m) => m.type() === 'error' && console.error(m.text()));
  await page.goto(`${url}/dist/sound/index.html?still&cpu2d&w=${width}&msaa=${msaa}`);
  await page.waitForFunction(() => document.documentElement.dataset.ready, null, { timeout: 300000 });
  const failed = await page.evaluate(() => document.documentElement.dataset.error);
  if (failed) throw new Error(failed);
  for (let i; (i = todo.shift()) !== undefined; ) {
    const tmp = file(i) + '.tmp.mkv';
    const enc = ffmpeg('-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(fps), '-i', '-',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '8', '-threads', '2', '-pix_fmt', 'yuv420p',
      '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', tmp);
    const ended = done(enc);
    for (let f = i * size; f < Math.min(total, (i + 1) * size); f++) {
      const jpg = await page.evaluate(([t, n]) => {
        window.film.draw(t, { samples: n });
        return document.getElementById('film').toDataURL('image/jpeg', 0.98);
      }, [f / fps, samples]);
      if (!enc.stdin.write(Buffer.from(jpg.slice(23), 'base64'))) await once(enc.stdin, 'drain');
      drawn++;
    }
    enc.stdin.end();
    await ended;
    fs.renameSync(tmp, file(i));
    const ms = (Date.now() - began) / drawn;
    console.log(`${(i / 2).toFixed(1)} s done, ${ms.toFixed(0)} ms per frame, about ${((todo.length * size * ms) / 60000).toFixed(0)} min left`);
  }
  await close();
};
await Promise.all(Array.from({ length: Math.min(workers, todo.length) }, work));

// the soundtrack is synthesised fresh, so picture and sound always come from the same source
const wav = path.join(parts, 'sound.wav');
await done(spawn(process.execPath, [path.join(ROOT, 'scripts/sound/score.mjs'), wav], { stdio: 'inherit' }));

fs.writeFileSync(path.join(parts, 'list.txt'), chunks.map((i) => `file '${file(i)}'`).join('\n'));
const start = (chunks[0] * size) / fps, length = Math.min(DURATION, ((chunks.at(-1) + 1) * size) / fps) - start;
await done(ffmpeg('-f', 'concat', '-safe', '0', '-i', path.join(parts, 'list.txt'), '-ss', String(start), '-i', wav,
  '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-profile:v', 'high', '-pix_fmt', 'yuv420p',
  ...(maxrate ? ['-maxrate', `${maxrate}k`, '-bufsize', `${maxrate * 2}k`] : []),
  '-r', String(fps), '-g', String(fps), '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
  '-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-t', String(length), '-movflags', '+faststart',
  '-metadata', 'title=The Art of Sound', '-metadata', 'artist=DAMIANONYX', out));
if (!keep) fs.rmSync(parts, { recursive: true });
console.log(out);
