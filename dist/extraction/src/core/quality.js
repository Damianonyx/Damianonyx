// core/quality.js — LAST EXTRACTION
// Device-aware quality selection.  Returns a preset object; G.quality stays the
// string 'low' | 'medium' | 'high' because every other system reads it that way.

const PRESETS = {
  low: {
    name: 'low', label: 'Low',
    scale: 0.55, scaleMin: 0.45, scaleMax: 0.70,
    msaa: 0, shadow: 1024, ao: false,
    maxZombies: 18, particles: 0.45,
    textureSize: 512, detailSize: 512,
    rain: 600, smoke: 700, glow: 500, lights: 4,
    lodBias: 1.5, shadowRadius: 1
  },
  medium: {
    name: 'medium', label: 'Medium',
    scale: 0.75, scaleMin: 0.50, scaleMax: 0.90,
    msaa: 2, shadow: 2048, ao: true,
    maxZombies: 24, particles: 0.75,
    textureSize: 1024, detailSize: 1024,
    rain: 1000, smoke: 1200, glow: 800, lights: 6,
    lodBias: 1.2, shadowRadius: 2
  },
  high: {
    name: 'high', label: 'High',
    scale: 1.0, scaleMin: 0.60, scaleMax: 1.0,
    msaa: 4, shadow: 3072, ao: true,
    maxZombies: 28, particles: 1.0,
    textureSize: 1024, detailSize: 1024,
    rain: 1400, smoke: 1800, glow: 1200, lights: 8,
    lodBias: 1.0, shadowRadius: 2
  }
};

export const QUALITY_PRESETS = PRESETS;

export function detectDevice() {
  const nav = (typeof navigator !== 'undefined') ? navigator : {};
  const win = (typeof window !== 'undefined') ? window : {};
  const ua = nav.userAgent || '';
  let mobile = /Android|iPhone|iPad|iPod|Mobile|Silk|Kindle|IEMobile/i.test(ua);
  try {
    if (win.matchMedia && win.matchMedia('(pointer: coarse)').matches) mobile = true;
  } catch (e) { /* ignore */ }
  const cores = nav.hardwareConcurrency || 4;
  const mem = nav.deviceMemory || 4;
  let rendererStr = '';
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      rendererStr = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
      const lose = gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
    }
  } catch (e) { /* ignore */ }
  return { mobile: mobile, cores: cores, mem: mem, rendererStr: rendererStr };
}

export function loadStoredQuality() {
  try {
    const raw = localStorage.getItem('last-extraction-quality');
    if (raw && PRESETS[raw]) return raw;
  } catch (e) { /* ignore */ }
  return null;
}

export function saveStoredQuality(name) {
  if (!PRESETS[name]) return;
  try { localStorage.setItem('last-extraction-quality', name); } catch (e) { /* ignore */ }
}

export function pickQuality(opts) {
  opts = opts || {};
  const url = opts.urlQuality;
  const stored = opts.stored;
  let name = null;
  if (url && PRESETS[url]) name = url;
  else if (stored && PRESETS[stored]) name = stored;
  if (!name) {
    const dev = opts.device || detectDevice();
    let score = 2;
    if (dev.mobile) score = 0;
    else if (dev.cores <= 2) score = 0;
    else if (dev.cores <= 4) score = 1;
    else score = 2;
    if (dev.mem && dev.mem <= 2) score = Math.min(score, 0);
    else if (dev.mem && dev.mem <= 4) score = Math.min(score, 1);
    const r = (dev.rendererStr || '').toLowerCase();
    if (/swiftshader|llvmpipe|software|basic render|microsoft basic/.test(r)) score = 0;
    else if (/intel.*hd graphics (2000|2500|3000|4000)/.test(r)) score = Math.min(score, 1);
    name = score <= 0 ? 'low' : (score === 1 ? 'medium' : 'high');
  }
  const p = PRESETS[name];
  const out = {};
  for (const k in p) out[k] = p[k];
  // URL overrides used by the recorder / end-to-end tests:
  //   ?tex=128  tiny procedural textures for fast headless boot
  //   ?scale=1  fixed resolution scale
  if (opts.tex != null) {
    const t = parseInt(opts.tex, 10);
    if (t > 0) { out.textureSize = t; out.detailSize = t; }
  }
  if (opts.scale != null) {
    const s = parseFloat(opts.scale);
    if (s > 0) out.scale = s;
  }
  return out;
}

export default pickQuality;
