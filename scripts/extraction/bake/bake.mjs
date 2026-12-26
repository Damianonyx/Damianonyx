// CLI: node bake.mjs [names...] [--draft] [--jobs 4]
// Each model runs in its own child process (fork --one <name>).
import { readdirSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fork } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { meshSculpt, writeModel, getMeshopt, setEncoder } from './mesher.mjs';
import { radiusFor } from './skeleton.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const MODELS_DIR = path.join(HERE, 'models');
const OUT_DIR = process.env.OUT ? path.resolve(process.env.OUT) : path.join(ROOT, 'dist', 'extraction', 'models');
const SELF = fileURLToPath(import.meta.url);

function applyDraft(sculpt) {
  for (const p of sculpt.parts) {
    p.res *= 1.8;
    p.tris = Math.max(24, Math.floor(p.tris / 3));
  }
}
function prepareBones(sculpt) {
  if (!sculpt.skeleton) return;
  for (const b of sculpt.skeleton.bones) b.radius = radiusFor(b.name, sculpt.boneRadius);
}

async function bakeOne(name, draft) {
  const t0 = process.hrtime.bigint();
  const file = path.join(MODELS_DIR, name + '.mjs');
  const mod = await import(pathToFileURL(file).href);
  const factory = mod.default;
  if (typeof factory !== 'function') throw new Error(`${name}: default export must be a function returning a Sculpt`);
  let res = factory();
  if (res && typeof res.then === 'function') res = await res;
  const sculpts = Array.isArray(res) ? res : [res];
  if (!sculpts.length) throw new Error(`${name}: no sculpts`);
  mkdirSync(OUT_DIR, { recursive: true });
  const { Enc } = await getMeshopt();
  setEncoder(Enc);
  const info = { name, seconds: 0, vertices: 0, tris: [0, 0, 0], bytes: 0, bbox: null, files: [] };
  for (const sculpt of sculpts) {
    if (draft) applyDraft(sculpt);
    prepareBones(sculpt);
    const mesh = await meshSculpt(sculpt);
    const fname = sculpts.length > 1 ? (sculpt.name || name) + '.bin' : name + '.bin';
    const fpath = path.join(OUT_DIR, fname);
    const bytes = writeModel(sculpt, mesh, fpath);
    info.vertices += mesh.vertexCount;
    for (let i = 0; i < 3; i++) info.tris[i] += mesh.lodIndices[i].length / 3;
    info.bytes += bytes;
    info.files.push(fname);
    info.bbox = mesh.bbox;
  }
  info.seconds = Number(process.hrtime.bigint() - t0) / 1e9;
  return info;
}

function formatLine(m) {
  const bb = m.bbox;
  const bs = bb ? `bbox [${bb.min.map((v) => v.toFixed(2)).join(',')}]..[${bb.max.map((v) => v.toFixed(2)).join(',')}]` : 'bbox -';
  return `[${m.name}] ${m.seconds.toFixed(2)}s  verts ${m.vertices}  tris ${m.tris[0]}/${m.tris[1]}/${m.tris[2]}  bytes ${m.bytes}  ${bs}`;
}

async function runOne() {
  const args = process.argv.slice(2);
  const name = args[args.indexOf('--one') + 1];
  const draft = args.includes('--draft');
  try {
    const info = await bakeOne(name, draft);
    if (process.send) process.send({ type: 'done', ...info });
    else console.log(formatLine(info));
  } catch (e) {
    const stack = (e && e.stack) || String(e);
    if (process.send) process.send({ type: 'error', name, stack });
    else console.error(stack);
    process.exit(1);
  }
}

async function main() {
  const args = process.argv.slice(2);
  let draft = false, jobs = 0;
  const names = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--draft') draft = true;
    else if (a === '--jobs') jobs = parseInt(args[++i], 10) || 0;
    else if (a.startsWith('--jobs=')) jobs = parseInt(a.slice(7), 10) || 0;
    else if (a.startsWith('-')) { /* ignore unknown flags */ }
    else names.push(a);
  }
  if (!names.length) {
    const files = readdirSync(MODELS_DIR);
    for (const f of files) if (f.endsWith('.mjs') && !f.startsWith('_')) names.push(f.slice(0, -4));
  }
  names.sort();
  if (!names.length) { console.error('no models to bake'); process.exit(1); }
  if (!jobs) jobs = Math.max(1, (os.cpus().length || 2) - 1);
  console.log(`baking ${names.length} model(s) -> ${OUT_DIR} (jobs ${jobs}${draft ? ', draft' : ''})`);

  let next = 0, done = 0, failed = 0, running = 0;
  await new Promise((resolve) => {
    function spawn() {
      while (running < jobs && next < names.length) {
        const name = names[next++];
        running++;
        const child = fork(SELF, ['--one', name, ...(draft ? ['--draft'] : [])],
          { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
        let got = false;
        child.on('message', (msg) => {
          got = true;
          if (msg.type === 'done') console.log(formatLine(msg));
          else { failed++; console.error(`[${msg.name}] FAILED\n${msg.stack}`); }
        });
        child.on('exit', (code) => {
          if (!got) { failed++; console.error(`[${name}] FAILED (exit ${code})`); }
          running--; done++;
          if (done === names.length) resolve();
          else spawn();
        });
      }
    }
    spawn();
  });
  console.log(failed ? `FAILED: ${failed} model(s)` : 'all models baked');
  process.exit(failed ? 1 : 0);
}

if (process.argv.includes('--one')) runOne();
else main();
