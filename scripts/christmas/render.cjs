#!/usr/bin/env node
// Renders the film frame by frame to an MP4 (default 1920x1080, 60 fps) with its soundtrack.
//   node scripts/christmas/render.cjs out.mp4 [--workers 2] [--height 1080] [--fps 60] [--gl egl|swiftshader|default] [--rate 9M] [--audio file.wav]
// Work is saved one second at a time in <out>.parts, so an interrupted run carries on where it stopped.
// Needs playwright (with Chromium) and ffmpeg.
const http = require('http'), fs = require('fs'), path = require('path'), { spawn, execFileSync } = require('child_process'), { chromium } = require('playwright');
const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf('--' + k); return i < 0 ? d : argv[i + 1]; };
const out = path.resolve(argv[0] && !argv[0].startsWith('--') ? argv[0] : 'christmas.mp4'), H = +opt('height', 1080), W = H * 16 / 9, FPS = +opt('fps', 60), DUR = 45, NW = +opt('workers', 2), GL = opt('gl', 'egl'), LAST = +opt('seconds', DUR);
const ROOT = path.join(__dirname, '../../dist/christmas'), parts = out + '.parts'; fs.mkdirSync(parts, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mp3': 'audio/mpeg' }, sinks = {};
const PAGE = `<!DOCTYPE html><script type="importmap">{"imports":{"three":"/vendor/three.module.min.js"}}</script><script type="module">
import * as THREE from 'three'; import { createFilm } from '/js/film.js'; const W=${W},H=${H},c=document.createElement('canvas'),r=new THREE.WebGLRenderer({canvas:c,antialias:false,preserveDrawingBuffer:true}); r.setSize(W,H,false); const film=createFilm(r,W,H),g=r.getContext(),px=new Uint8Array(W*H*4);
// A Blob, because Playwright keeps a copy of every plain request body.
window.shoot=async(id,t)=>{film.frame(t);g.readPixels(0,0,W,H,g.RGBA,g.UNSIGNED_BYTE,px);if(g.getError())throw Error('GL error');const q=await fetch('/frame/'+id,{method:'POST',body:new Blob([px])});if(!q.ok)throw Error('sink');}; window.ready=1;</script>`;
const server = http.createServer((q, s) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  if (q.method === 'POST') { q.on('end', () => { s.writeHead(200); s.end(); }); q.pipe(sinks[u.slice(7)].stdin, { end: false }); return; } // streamed: a frame is 8 MB
  if (u === '/') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end(PAGE); }
  const f = path.join(ROOT, path.normalize(u)); fs.readFile(f, (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); s.end(b); });
});
const file = i => path.join(parts, String(i).padStart(2, '0') + '.mkv');
const ARGS = { egl: ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist'], swiftshader: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'], default: ['--ignore-gpu-blocklist'] }[GL];

// One second of film in a browser of its own: a long-lived one keeps growing until the machine runs out of memory.
async function second(w, i, tmp) {
  const b = await chromium.launch({ args: ARGS }); let ff;
  try {
    const p = await b.newPage(), broken = new Promise((_, no) => p.on('pageerror', no)); broken.catch(() => {}); p.on('console', m => { if (m.type() === 'error') console.error(m.text().slice(0, 800)); });
    await Promise.race([broken, p.goto(url).then(() => p.waitForFunction('window.ready', null, { timeout: 180000 }))]);
    ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', FPS, '-i', '-', '-vf', 'vflip,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '5', '-threads', '1', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', tmp], { stdio: ['pipe', 'inherit', 'inherit'] }); ff.stdin.on('error', () => {});
    const end = new Promise((ok, no) => ff.on('close', c => c ? no(Error('ffmpeg ' + c)) : ok())); end.catch(() => {}); sinks[w] = ff;
    for (let k = 0; k < FPS; k++) await Promise.race([broken, end.then(() => { throw Error('ffmpeg stopped early'); }), p.evaluate(([w, t]) => shoot(w, t), [w, i + k / FPS])]);
    ff.stdin.end(); await end;
  } catch (e) { if (ff) ff.kill('SIGKILL'); throw e; } finally { await b.close().catch(() => {}); }
}

let url;
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r)); url = `http://127.0.0.1:${server.address().port}/`;
  const only = opt('only'), todo = (only ? only.split(',').map(Number) : [...Array(LAST).keys()]).filter(i => !fs.existsSync(file(i))), total = todo.length * FPS, t0 = Date.now(); let n = 0; console.log(`${todo.length} s to render, ${NW} workers`);
  await Promise.all([...Array(Math.min(NW, todo.length)).keys()].map(async w => {
    while (todo.length) {
      const i = todo.shift(), tmp = file(i) + '.tmp.mkv';
      for (let tries = 1; ; tries++) try { await second(w, i, tmp); break; } catch (e) { console.error(`second ${i}, attempt ${tries}: ${String(e.message || e).split('\n')[0]}`); if (tries === 3) throw e; }
      fs.renameSync(tmp, file(i)); n += FPS; const s = (Date.now() - t0) / 1000; console.log(`second ${i} done, ${n}/${total} frames, ${(s / n).toFixed(2)} s/frame, ${Math.round((total - n) * s / n / 60)} min left`);
    }
  })); server.close();
  if (only) return;
  const list = path.join(parts, 'list.txt'); fs.writeFileSync(list, [...Array(LAST).keys()].map(i => `file '${file(i)}'`).join('\n'));
  const enc = (pass, extra) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, ...extra(pass)], { stdio: 'inherit' }), rate = opt('rate', '9M'), log = path.join(parts, 'pass'), v = ['-c:v', 'libx264', '-preset', 'slow', '-tune', 'animation', '-b:v', rate, '-maxrate', '20M', '-bufsize', '30M', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-passlogfile', log];
  enc(1, () => [...v, '-pass', '1', '-an', '-f', 'null', '-']); enc(2, () => ['-i', path.resolve(opt('audio', path.join(ROOT, 'audio/joy.mp3'))), '-map', '0:v', '-map', '1:a', ...v, '-pass', '2', '-c:a', 'aac', '-b:a', '224k', '-t', String(LAST), '-movflags', '+faststart', '-metadata', 'title=Joy to the World', out]); console.log('wrote', out, (fs.statSync(out).size / 1e6).toFixed(1), 'MB');
})().catch(e => { console.error(e); process.exit(1); });
