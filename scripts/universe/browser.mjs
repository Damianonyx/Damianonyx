// Shared by the tools: a tiny static server and a headless Chromium.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const FILM = path.join(ROOT, 'dist/universe');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mp3': 'audio/mpeg' };

function playwright() {
  const local = createRequire(import.meta.url);
  try {
    return local('playwright');
  } catch {
    return createRequire(execSync('npm root -g').toString().trim() + '/')('playwright');
  }
}

export async function open() {
  const server = http.createServer((req, res) => {
    const file = path.join(ROOT, path.normalize(decodeURIComponent(req.url.split('?')[0])));
    fs.readFile(file.endsWith('/') ? file + 'index.html' : file, (e, data) => {
      if (!file.startsWith(ROOT) || e) return res.writeHead(404).end();
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
      res.end(data);
    });
  });
  await new Promise((r) => server.listen(0, r));
  const browser = await playwright().chromium.launch({
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--enable-unsafe-swiftshader', ...(process.env.SOFTWARE_GL ? ['--use-gl=angle', '--use-angle=swiftshader'] : [])],
  });
  return { browser, url: `http://localhost:${server.address().port}`, close: async () => (await browser.close(), server.close()) };
}
