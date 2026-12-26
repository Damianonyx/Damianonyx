import * as THREE from 'three';
import { W, H, C, clamp, lerp, smooth } from './kit.js';
import { initVinyl } from './vinyl.js';
import { initShared } from './shared.js';
import { initInstruments } from './instruments.js';
import { makeEnv } from './stage3d.js';
import { buildTimeline } from './timeline.js';
import { Post } from './post.js';

import * as s1 from './s1-record.js';
import * as s2 from './s2-sound.js';
import * as s3 from './s3-city.js';
import * as s4 from './s4-wave.js';
import * as s5 from './s5-chrome.js';
import * as s7 from './s7-rhythm.js';
import * as s8 from './s8-emblem.js';

export const DURATION = 45.0;

const SCENE_TABLE = [
  { id: 's1', mod: s1, start: 0, end: 5 },
  { id: 's2', mod: s2, start: 5, end: 10 },
  { id: 's3', mod: s3, start: 10, end: 16 },
  { id: 's4', mod: s4, start: 16, end: 22 },
  { id: 's5', mod: s5, start: 22, end: 34 },
  { id: 's7', mod: s7, start: 34, end: 40.5 }
];
const S8 = { id: 's8', mod: s8 };
const ALL = [...SCENE_TABLE, S8];
const FX_KEYS = ['zoom', 'zx', 'zy', 'chroma', 'shake', 'flash', 'bloom', 'print', 'blur'];

function sceneAt(t) {
  for (const def of SCENE_TABLE) if (t >= def.start && t < def.end) return def;
  return null;
}

function halton(index, base) {
  let f = 1;
  let r = 0;
  let i = Math.max(1, Math.floor(index));
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

async function loadFonts() {
  const defs = [
    ['Grotesk', '500', 'normal', 'grotesk-500.woff2'],
    ['Grotesk', '700', 'normal', 'grotesk-700.woff2'],
    ['Didone', '400', 'italic', 'serif-400i.woff2'],
    ['Didone', '500', 'italic', 'serif-500i.woff2'],
    ['Didone', '700', 'italic', 'serif-700i.woff2']
  ];
  await Promise.all(defs.map(async ([family, weight, style, file]) => {
    const url = new URL('../fonts/' + file, import.meta.url);
    const face = new FontFace(family, `url("${url.href}")`, { weight, style });
    await face.load();
    document.fonts.add(face);
  }));
}

function canvasTexture(source, premultiplyAlpha) {
  const tex = new THREE.CanvasTexture(source);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.premultiplyAlpha = !!premultiplyAlpha;
  tex.needsUpdate = true;
  return tex;
}

export async function createFilm(canvas, { width = 1920, msaa = 0, cpu2d = false, only = null } = {}) {
  await loadFonts();

  let pw = Math.max(2, Math.round(width));
  let ph = Math.max(2, Math.round(pw * 9 / 16));
  msaa = Math.max(0, Math.round(msaa));

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance'
  });
  renderer.setPixelRatio(1);
  renderer.setSize(pw, ph, false);
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.autoClear = false;
  renderer.setClearColor(C.night, 1);

  const back = document.createElement('canvas');
  const front = document.createElement('canvas');
  back.width = front.width = pw;
  back.height = front.height = ph;
  let backCtx = back.getContext('2d', { alpha: false, willReadFrequently: cpu2d });
  let frontCtx = front.getContext('2d', {
    alpha: true,
    premultiplyAlpha: true,
    willReadFrequently: cpu2d
  });

  const backTex = canvasTexture(back, false);
  const frontTex = canvasTexture(front, true);

  const rt3D = new THREE.WebGLRenderTarget(pw, ph, {
    format: THREE.RGBAFormat,
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
    samples: msaa
  });
  rt3D.texture.colorSpace = THREE.LinearSRGBColorSpace;
  rt3D.texture.generateMipmaps = false;
  rt3D.texture.wrapS = THREE.ClampToEdgeWrapping;
  rt3D.texture.wrapT = THREE.ClampToEdgeWrapping;

  const post = new Post(renderer, pw, ph);

  await initVinyl();
  await initShared();
  await initInstruments();
  const env = { renderer, envMap: makeEnv(renderer).env };

  const enabled = only == null ? null : new Set(only);
  const isEnabled = (id) => enabled === null || enabled.has(id);
  for (const def of ALL) {
    if (isEnabled(def.id) && typeof def.mod.init === 'function') await def.mod.init(env);
  }

  // Scores are pure GSAP descriptions, so building all of them also keeps global
  // track names available in isolated previews. Only enabled modules are initialised.
  await buildTimeline(ALL.map((def) => def.mod));

  const failed = new Set();
  function fail(id, t, err) {
    if (failed.has(id)) return;
    failed.add(id);
    console.error('[film] ' + id + ' failed at t=' + Number(t).toFixed(3), err);
  }

  function readFx(def, t) {
    if (!def || typeof def.mod.fx !== 'function') return {};
    try {
      const value = def.mod.fx(t);
      const out = {};
      if (value) {
        for (const key of FX_KEYS) {
          if (Number.isFinite(value[key])) out[key] = value[key];
        }
      }
      return out;
    } catch (err) {
      fail(def.id, t, err);
      return {};
    }
  }

  function mergeFx(t) {
    const fx = {
      zoom: 0, zx: 960, zy: 540, chroma: 0, shake: 0,
      flash: 0, bloom: 0.3, print: 0.5, blur: 0
    };
    const def = sceneAt(t);
    if (def && isEnabled(def.id)) Object.assign(fx, readFx(def, t));

    if (t >= 39.3 && isEnabled('s8')) {
      const f8 = readFx(S8, t);
      if (t >= 40.0) {
        Object.assign(fx, f8);
      } else {
        for (const key of FX_KEYS) {
          if (f8[key] !== undefined) fx[key] = Math.max(fx[key], f8[key]);
        }
      }
    }
    return fx;
  }

  function reset2D(ctx, canvas, fill) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    ctx.imageSmoothingEnabled = true;
  }

  function render3D(def, ts, n) {
    if (!def || !def.mod.scene || !def.mod.camera || typeof def.mod.update !== 'function') return false;
    let ok = false;
    try {
      const camera = def.mod.camera;
      camera.clearViewOffset();
      camera.aspect = 16 / 9;
      camera.updateProjectionMatrix();

      def.mod.update(ts);

      const scene = def.mod.scene;
      const cam = def.mod.camera;
      cam.aspect = 16 / 9;
      if (n > 1) {
        // Halton(2,3) gives deterministic, sub-pixel camera jitter for real MSAA-like blur.
        const jx = (halton(n + 1, 2) - 0.5) * 0.75;
        const jy = (halton(n + 1, 3) - 0.5) * 0.75;
        cam.setViewOffset(pw, ph, -jx, -jy, pw, ph);
      }
      cam.updateProjectionMatrix();

      renderer.setRenderTarget(rt3D);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, true);
      renderer.render(scene, cam);
      ok = true;
    } catch (err) {
      fail(def.id, ts, err);
    } finally {
      renderer.setRenderTarget(null);
    }
    return ok;
  }

  function draw(time, { samples = 1, shutter = 0.55 } = {}) {
    const t = clamp(Number.isFinite(time) ? time : 0, 0, DURATION);
    const sampleCount = Number.isFinite(samples) ? samples : 1;
    const shutterValue = Number.isFinite(shutter) ? shutter : 0.55;
    const fx = mergeFx(t);

    let n = 1;
    if (sampleCount > 1) {
      n = Math.round(lerp(
        Math.max(3, sampleCount * 0.35),
        sampleCount,
        smooth(clamp(fx.blur, 0, 1))
      ));
      n = Math.max(1, n);
    }

    post.begin();
    for (let k = 0; k < n; k++) {
      let ts = t;
      if (n > 1) {
        ts = clamp(t + ((k + 0.5) / n - 0.5) * shutterValue / 60, 0, DURATION);
      }

      reset2D(backCtx, back, C.night);
      reset2D(frontCtx, front, null);

      const def = sceneAt(ts);
      const active = def && isEnabled(def.id) ? def : null;
      if (active && typeof active.mod.draw === 'function') {
        backCtx.save();
        try {
          active.mod.draw(backCtx, ts);
        } catch (err) {
          fail(active.id, ts, err);
        } finally {
          backCtx.restore();
        }
      }
      backTex.needsUpdate = true;

      const has3D = active ? render3D(active, ts, n) : false;

      let frontDirty = false;
      if (ts >= 39.3 && isEnabled('s8') && typeof S8.mod.drawFront === 'function') {
        frontDirty = true;
        frontCtx.save();
        try {
          S8.mod.drawFront(frontCtx, ts);
        } catch (err) {
          fail('s8', ts, err);
        } finally {
          frontCtx.restore();
        }
      }
      if (frontDirty) frontTex.needsUpdate = true;

      post.add(backTex, has3D ? rt3D : null, frontDirty ? frontTex : null, 1 / n);
    }
    post.finish(fx, t);
  }

  function resize(newWidth = 1920) {
    const w = Math.max(2, Math.round(newWidth));
    const h = Math.max(2, Math.round(w * 9 / 16));
    pw = w;
    ph = h;

    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    back.width = front.width = w;
    back.height = front.height = h;
    backCtx = back.getContext('2d', { alpha: false, willReadFrequently: cpu2d });
    frontCtx = front.getContext('2d', {
      alpha: true,
      premultiplyAlpha: true,
      willReadFrequently: cpu2d
    });

    backTex.image = back;
    frontTex.image = front;
    backTex.needsUpdate = true;
    frontTex.needsUpdate = true;
    rt3D.setSize(w, h);
    post.resize(w, h);
  }

  return { draw, DURATION, renderer, resize };
}
