// src/timeline.js — master score. Builds the GSAP timeline, bakes it at 240 Hz, feeds kit's track store.
// Nothing here is driven by gsap.ticker: the timeline is created paused and only ever seeked.
import { gsap } from 'gsap';
import { bakeInto, clearTracks } from './kit.js';

export const DURATION = 45;      // seconds of programme
export const RATE = 240;         // bake rate, Hz
export const TAIL = 0.5;         // safety tail so the last frame is fully resolved

gsap.config({ nullTargetWarn: false });
gsap.ticker.lagSmoothing(0);

/**
 * buildTimeline(modules)
 *   modules: array of scene modules (2D or 3D) exposing score(tl, track).
 *   Returns { tl, count, names }.
 *   count is the last sample index; every baked channel holds count + 1 frames,
 *   so at(name, t) is valid for 0 <= t <= DURATION + TAIL.
 */
export function buildTimeline(modules = []) {
  clearTracks();

  const tl = gsap.timeline({ paused: true, defaults: { ease: 'power2.out', overwrite: false } });
  const registry = new Map();
  const names = [];

  /** track(name, {prop: number, ...}) -> proxy object; initial values are the pre-tween values */
  function track(name, props = {}) {
    if (typeof name !== 'string' || name.length === 0) {
      throw new Error('[timeline] track() needs a non-empty name');
    }
    if (registry.has(name)) throw new Error('[timeline] duplicate track "' + name + '"');
    const proxy = {};
    const initial = {};
    const keys = Object.keys(props);
    for (const k of keys) {
      const v = props[k];
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        throw new Error('[timeline] track "' + name + '" prop "' + k +
          '" must be a finite number (got ' + String(v) + ')');
      }
      proxy[k] = v;
      initial[k] = v;
    }
    registry.set(name, { name, proxy, props: keys, initial });
    names.push(name);
    return proxy;
  }

  // 1. let every scene write its score at absolute times
  for (const m of modules) {
    if (!m) continue;
    if (typeof m.score !== 'function') {
      throw new Error('[timeline] module ' + (m.id || '(anonymous)') + ' exports no score(tl, track)');
    }
    m.score(tl, track);
  }

  // 2. pad the master so it lasts exactly DURATION + TAIL
  const pad = { v: 0 };
  tl.to(pad, { v: 1, duration: TAIL, ease: 'none' }, DURATION);
  const total = DURATION + TAIL;
  const dur = tl.duration();
  if (dur > total + 1e-6) {
    throw new Error('[timeline] score overruns ' + total + 's (timeline ends at ' + dur.toFixed(3) + 's)');
  }

  // 3. allocate bake buffers
  const count = Math.round(total * RATE);
  const entries = [...registry.values()];
  const buffers = entries.map((e) => {
    const d = {};
    for (const p of e.props) d[p] = new Float32Array(count + 1);
    return d;
  });

  // 4. restore pre-tween values: a tween that starts later must not leak its start value backwards
  for (const e of entries) for (const p of e.props) e.proxy[p] = e.initial[p];

  // 5. bake — pure forward seek, suppressEvents so no callbacks fire
  for (let i = 0; i <= count; i++) {
    tl.seek(i / RATE, true);
    for (let k = 0; k < entries.length; k++) {
      const e = entries[k], d = buffers[k], ps = e.props, px = e.proxy;
      for (let j = 0; j < ps.length; j++) {
        const p = ps[j];
        d[p][i] = px[p];
      }
    }
  }

  // 6. publish to kit's track store
  for (let k = 0; k < entries.length; k++) {
    bakeInto(entries[k].name, entries[k].props, buffers[k], RATE, count);
  }

  tl.seek(0, true);
  return { tl, count, names };
}
