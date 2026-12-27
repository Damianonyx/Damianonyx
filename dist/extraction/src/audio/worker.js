// audio/worker.js — LAST EXTRACTION
// Module worker: synthesises every sound in synth.js off the main thread and
// posts the mono Float32Arrays back as transferables.  main.js falls back to
// AudioSys.init() (main-thread synthesis) if this worker is unavailable.

import { synth, SOUNDS } from './synth.js';

self.onmessage = function (e) {
  const data = e.data || {};
  const sr = (typeof data.sampleRate === 'number' && data.sampleRate > 0) ? data.sampleRate : 48000;
  const names = (data.names && data.names.length) ? data.names : Object.keys(SOUNDS);
  const out = [];
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    let arr;
    try {
      arr = synth(name, sr);
    } catch (err) {
      arr = null;
    }
    if (!(arr instanceof Float32Array)) arr = new Float32Array(0);
    out.push([name, arr]);
    if ((i & 7) === 7 || i === names.length - 1) {
      try { self.postMessage({ type: 'progress', done: i + 1, total: names.length, name: name }); } catch (err) { /* ignore */ }
    }
  }
  const transfer = [];
  for (let i = 0; i < out.length; i++) transfer.push(out[i][1].buffer);
  try { self.postMessage({ type: 'done', buffers: out }, transfer); } catch (err) { /* ignore */ }
};
