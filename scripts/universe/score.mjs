// Renders score.js, masters it, and writes dist/universe/assets/score.mp3.
//   node scripts/universe/score.mjs [also-write-this.wav]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { FILM, open } from './browser.mjs';

const RATE = 48000, N = 45 * RATE, PAD = 0.25 * RATE;
const { browser, url, close } = await open();
const acts = await Promise.all([1, 2, 3, 4, 5].map(async (n) => {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('act', n, e));
  await page.goto(`${url}/scripts/universe/score.html`);
  await page.waitForFunction(() => window.act);
  const b = Buffer.from(await page.evaluate((k) => window.act(k), n), 'base64');
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}));
await close();

const mix = new Float32Array(N * 2);
for (const a of acts) for (let i = 0; i < mix.length; i++) mix[i] += a[i];

// A 28 Hz high-pass, run twice round so its state matches at the loop point.
for (let c = 0; c < 2; c++) {
  const w = (2 * Math.PI * 28) / RATE, al = Math.sin(w) / 1.414, cs = Math.cos(w), a0 = 1 + al;
  const b0 = (1 + cs) / 2 / a0, b1 = -(1 + cs) / a0, a1 = (-2 * cs) / a0, a2 = (1 - al) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const src = mix.filter((_, i) => i % 2 === c);
  for (let pass = 0; pass < 2; pass++)
    for (let i = 0; i < N; i++) {
      const x = src[i], y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
      if (pass) mix[i * 2 + c] = y;
    }
}

// Look-ahead limiter, also circular. DRIVE sets how loud the film plays.
const DRIVE = +(process.env.DRIVE ?? 2.3), CEIL = 0.82, LOOK = Math.floor(0.004 * RATE);
const need = new Float32Array(N);
for (let i = 0; i < N; i++) need[i] = Math.min(1, CEIL / (DRIVE * Math.max(Math.abs(mix[i * 2]), Math.abs(mix[i * 2 + 1]), 1e-6)));
const gain = new Float32Array(N);
let g = 1;
const release = 1 - Math.exp(-1 / (0.14 * RATE));
for (let pass = 0; pass < 2; pass++)
  for (let i = 0; i < N; i++) {
    let m = 1;
    // coarse look-ahead: enough to be ahead of every peak
    for (let k = 0; k <= LOOK; k += 8) m = Math.min(m, need[(i + k) % N]);
    g = m < g ? g + (m - g) * 0.05 : g + (m - g) * release;
    gain[i] = g;
  }
const pcm = Buffer.alloc((N + 2 * PAD) * 4);
for (let i = 0; i < N + 2 * PAD; i++) {
  const j = (i - PAD + N) % N;
  for (let c = 0; c < 2; c++) {
    let x = mix[j * 2 + c] * DRIVE * gain[j];
    x = Math.abs(x) < 0.7 ? x : Math.sign(x) * (0.7 + 0.28 * Math.tanh((Math.abs(x) - 0.7) / 0.28));
    pcm.writeInt16LE(Math.round(x * 32767), (i * 2 + c) * 2);
  }
}
// A quarter second of lead-in and run-out keeps the encoder's edges outside the loop.
const raw = path.join(FILM, 'assets/score.pcm'), src = ['-f', 's16le', '-ar', `${RATE}`, '-ac', '2', '-i', raw];
fs.writeFileSync(raw, pcm);
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...src, ...a]);
ff('-c:a', 'libmp3lame', '-b:a', '224k', path.join(FILM, 'assets/score.mp3'));
if (process.argv[2]) ff('-ss', '0.25', '-t', '45', process.argv[2]);
fs.unlinkSync(raw);
