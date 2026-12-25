// The score, synthesised from nothing. Every sound is placed from the same cue
// sheet as the picture, rendered offline, and folded so that its tail wraps
// into its own beginning: the loop has no seam to hear.
// `node scripts/universe/score.mjs` runs this in a browser and writes dist/universe/assets/score.mp3.
import { DURATION, CUE, TICKS } from '../../dist/universe/src/timeline.js';
import { RING_TIMES } from '../../dist/universe/src/tunnel.js';
import { rng, smooth, lerp, clamp, TAU } from '../../dist/universe/src/util.js';

export const RATE = 48000;
const TAIL = 9;
// balance between beds and mechanism
const PAD = 0.36, CHOIR = 0.46, SUB = 0.28, TICK = 2.3, MECH = 2.1, THUD = 0.62;

/** Renders one act (1 to 5) as a folded, unmastered loop. */
export async function renderAct(act) {
  const ctx = new OfflineAudioContext(2, (DURATION + TAIL) * RATE, RATE);
  const rand = rng(7 * act);

  /* ---- busses ---- */
  const master = ctx.createGain();
  master.connect(ctx.destination);
  const impulse = (seconds, dark, seed) => {
    const n = Math.floor(seconds * RATE), b = ctx.createBuffer(2, n, RATE), r = rng(seed);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const k = i / n;
        lp += ((r() * 2 - 1) - lp) * lerp(0.75, dark, Math.sqrt(k));
        d[i] = lp * Math.pow(1 - k, 2.2) * Math.exp(-k * 3.2) * Math.min(1, i / 300);
      }
    }
    return b;
  };
  const reverb = (buffer, gain) => {
    const v = ctx.createConvolver(), g = ctx.createGain();
    v.buffer = buffer;
    g.gain.value = gain;
    v.connect(g).connect(master);
    return v;
  };
  const room = reverb(impulse(2.4, 0.16, 1), 0.55);
  const hall = reverb(impulse(6.5, 0.05, 2), 0.85);

  const white = ctx.createBuffer(1, RATE * 4, RATE);
  {
    const d = white.getChannelData(0), r = rng(33);
    for (let i = 0; i < d.length; i++) d[i] = r() * 2 - 1;
  }
  const out = (node, pan = 0, dry = 1, wetRoom = 0, wetHall = 0) => {
    const p = ctx.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    node.connect(p);
    for (const [bus, g] of [[master, dry], [room, wetRoom], [hall, wetHall]]) {
      if (!g) continue;
      const k = ctx.createGain();
      k.gain.value = g;
      p.connect(k).connect(bus);
    }
    return p;
  };
  const noise = (t, dur) => {
    const s = ctx.createBufferSource();
    s.buffer = white;
    s.loop = true;
    s.start(t, rand() * 3, dur);
    return s;
  };
  const filt = (type, f, q = 1) => {
    const b = ctx.createBiquadFilter();
    b.type = type;
    b.frequency.value = f;
    b.Q.value = q;
    return b;
  };

  /* ---- small instruments ---- */
  // damped resonances: anything struck
  const modes = (t, list, gain, o = {}) => {
    const g = ctx.createGain();
    g.gain.value = gain;
    for (const [f, dec, a] of list) {
      const s = ctx.createOscillator(), e = ctx.createGain();
      s.frequency.value = f;
      e.gain.setValueAtTime(0, t);
      e.gain.linearRampToValueAtTime(a, t + 0.0006);
      e.gain.exponentialRampToValueAtTime(a * 0.0008, t + dec);
      s.connect(e).connect(g);
      s.start(t);
      s.stop(t + dec + 0.02);
    }
    out(g, o.pan, o.dry ?? 1, o.room ?? 0.15, o.hall ?? 0);
  };
  const burst = (t, f, q, dur, gain, o = {}) => {
    const n = noise(t, dur + 0.02), b = filt(o.type ?? 'bandpass', f, q), e = ctx.createGain();
    e.gain.setValueAtTime(0, t);
    e.gain.linearRampToValueAtTime(gain, t + (o.att ?? 0.0008));
    e.gain.exponentialRampToValueAtTime(gain * 0.001, t + dur);
    n.connect(b).connect(e);
    out(e, o.pan, o.dry ?? 1, o.room ?? 0.15, o.hall ?? 0);
  };
  const click = (t, level, pitch = 1, o = {}) => {
    const gain = level * MECH;
    burst(t, 3600 * pitch, 1.2, 0.012, gain * 1.1, o);
    modes(t, [[2450 * pitch, 0.05, 0.3], [4130 * pitch, 0.035, 0.22], [6900 * pitch, 0.02, 0.12]], gain, o);
  };
  const clank = (t, level, pitch = 1, o = {}) => {
    const gain = level * MECH * 0.8;
    burst(t, 1500 * pitch, 0.7, 0.05, gain * 0.9, o);
    modes(t, [[187, 0.28, 0.5], [523, 0.5, 0.3], [871, 0.62, 0.24], [1409, 0.5, 0.17], [2230, 0.38, 0.11], [3571, 0.22, 0.07]].map(([f, d, a]) => [f * pitch, d, a]), gain, o);
  };
  const thud = (t, f, dur, level, o = {}) => {
    const gain = level * THUD;
    const s = ctx.createOscillator(), e = ctx.createGain();
    s.frequency.setValueAtTime(f * 2.4, t);
    s.frequency.exponentialRampToValueAtTime(f, t + 0.09);
    e.gain.setValueAtTime(0, t);
    e.gain.linearRampToValueAtTime(gain, t + 0.006);
    e.gain.exponentialRampToValueAtTime(gain * 0.001, t + dur);
    s.connect(e);
    s.start(t);
    s.stop(t + dur);
    out(e, o.pan, 1, o.room ?? 0.1, o.hall ?? 0.2);
  };
  // moving air: a noise band whose centre and level follow a curve
  const whoosh = (t0, t1, f, gain, o = {}) => {
    const n = noise(t0, t1 - t0), b = filt('bandpass', f[0], o.q ?? 1.1), e = ctx.createGain(), d = t1 - t0;
    const N = f.length - 1;
    b.frequency.setValueAtTime(f[0], t0);
    for (let i = 1; i <= N; i++) b.frequency.exponentialRampToValueAtTime(f[i], t0 + (d * i) / N);
    const peak = o.peak ?? 0.5, C = 48, c = new Float32Array(C);
    for (let i = 0; i < C; i++) {
      const x = i / (C - 1);
      c[i] = gain * Math.pow(x < peak ? x / peak : (1 - x) / (1 - peak), o.shape ?? 2);
    }
    e.gain.setValueCurveAtTime(c, t0, d);
    n.connect(b).connect(e);
    const p = out(e, 0, o.dry ?? 1, o.room ?? 0.1, o.hall ?? 0.25);
    if (o.pan) {
      p.pan.setValueAtTime(o.pan[0], t0);
      p.pan.linearRampToValueAtTime(o.pan[1], t1);
    }
  };
  const ratchet = (t0, t1, r0, r1, gain, o = {}) => {
    let t = t0, i = 0;
    while (t < t1) {
      const x = (t - t0) / (t1 - t0);
      const g = gain * Math.pow(Math.sin(Math.PI * clamp(x * 0.96 + 0.02)), 0.6) * rand.range(0.7, 1.1);
      burst(t, (i % 2 ? 2700 : 3500) * (o.pitch ?? 1) * rand.range(0.94, 1.06), 3.5, 0.018, g, { pan: (o.pan ?? 0) + rand.range(-0.25, 0.25), room: 0.2, hall: o.hall ?? 0 });
      if (i % 4 === 0) modes(t, [[(o.pitch ?? 1) * 1630, 0.04, 0.4]], g * 0.6, { pan: o.pan ?? 0 });
      t += 1 / lerp(r0, r1, x);
      i++;
    }
  };

  /* ---- sustained voices ---- */
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const swellCurve = (e, t0, a, t1, r, g) => {
    e.gain.value = 0; // silent until the swell begins, whatever is already running
    e.gain.setValueAtTime(0, t0);
    e.gain.setTargetAtTime(g, t0, a / 3);
    e.gain.setTargetAtTime(0, t1, r / 3.5);
  };
  // strings: detuned saws behind a slow filter
  const pad = (notes, t0, t1, gain, o = {}) => {
    const { a = 2.5, r = 3, cut = 700, cut2 = cut, hall: h = 0.5 } = o;
    const end = Math.min(t1 + r * 1.6, DURATION + TAIL);
    notes.forEach((m, k) => {
      const f = filt('lowpass', cut, 0.6), e = ctx.createGain();
      f.frequency.setValueAtTime(cut, t0);
      f.frequency.linearRampToValueAtTime(cut2, t1);
      swellCurve(e, t0, a, t1, r, (gain * PAD) / Math.sqrt(notes.length));
      for (const d of [-7, 0, 6]) {
        const s = ctx.createOscillator();
        s.type = 'sawtooth';
        s.frequency.value = hz(m);
        s.detune.value = d + rand.range(-2, 2);
        s.start(t0);
        s.stop(end);
        s.connect(f);
      }
      f.connect(e);
      out(e, ((k / Math.max(1, notes.length - 1)) * 2 - 1) * 0.55, 0.5, 0, h);
    });
  };
  // voices: saws shaped by the formants of an open "ah"
  const choir = (notes, t0, t1, gain, o = {}) => {
    const { a = 1.6, r = 3.2 } = o;
    const end = Math.min(t1 + r * 1.6, DURATION + TAIL);
    notes.forEach((m, k) => {
      const mix = ctx.createGain(), e = ctx.createGain();
      swellCurve(e, t0 + k * 0.12, a, t1, r, (gain * CHOIR) / Math.sqrt(notes.length));
      for (const [f, q, g] of [[640, 6, 1], [1060, 8, 0.55], [2500, 9, 0.22], [3300, 9, 0.12]]) {
        const b = filt('bandpass', f * rand.range(0.97, 1.03), q), bg = ctx.createGain();
        bg.gain.value = g;
        mix.connect(b).connect(bg).connect(e);
      }
      for (let i = 0; i < 4; i++) {
        const s = ctx.createOscillator(), v = ctx.createOscillator(), vg = ctx.createGain();
        s.type = 'sawtooth';
        s.frequency.value = hz(m);
        s.detune.value = rand.range(-11, 11);
        v.frequency.value = rand.range(4.6, 5.8);
        vg.gain.value = rand.range(5, 11);
        v.connect(vg).connect(s.detune);
        for (const n of [s, v]) {
          n.start(t0);
          n.stop(end);
        }
        s.connect(mix);
      }
      out(e, (k % 2 ? 1 : -1) * 0.5 * ((k + 1) / notes.length), 0.45, 0, 0.8);
    });
  };
  const sine = (f0, f1, t0, t1, gain, o = {}) => {
    const s = ctx.createOscillator(), e = ctx.createGain();
    s.type = o.type ?? 'sine';
    s.frequency.setValueAtTime(f0, t0);
    s.frequency.exponentialRampToValueAtTime(f1, t1);
    swellCurve(e, t0, o.a ?? 1, t1, o.r ?? 1, gain * SUB);
    s.connect(e);
    s.start(t0);
    s.stop(Math.min(t1 + (o.r ?? 1) * 1.6, DURATION + TAIL));
    out(e, o.pan ?? 0, 1, 0, o.hall ?? 0.1);
  };
  const glass = (t, m, gain, pan) =>
    modes(t, [[hz(m), 2.6, 0.5], [hz(m) * 2.76, 1.5, 0.2], [hz(m) * 5.4, 0.8, 0.09]], gain, { pan, dry: 0.5, room: 0, hall: 0.7 });

  /* ================= ACT 1: the watch ================= */
  if (act === 1) {
    // ticking: unlock, impulse, drop. Louder as the lens closes in.
    for (const { t, tock } of TICKS) {
      const tau = t > 24 ? t - DURATION : t;
      const near = 0.34 + 0.66 * smooth(0.5, 5.5, tau);
      const g = TICK * near * (tau < 0 ? lerp(0.6, 1, smooth(-1.6, -0.5, tau)) : 1);
      const p = tock ? 0.86 : 1;
      const o = { pan: tock ? 0.12 : -0.12, room: lerp(0.5, 0.16, near) };
      burst(t, 5200 * p, 2, 0.006, g * 0.34, o);
      click(t + 0.0085, g * 0.62, p, o);
      burst(t + 0.0085, 900 * p, 1.6, 0.04, g * 0.5, o);
      modes(t + 0.019, [[1180 * p, 0.07, 0.3], [3050 * p, 0.05, 0.16]], g * 0.5, o);
      // hairspring shiver, only audible up close
      modes(t + 0.03, [[7900 * p, 0.12, 0.05], [9300, 0.1, 0.03]], g * near * 0.5, { pan: 0.3, room: 0.3 });
    }
    // the train turning over, very quietly
    ratchet(2.5, 8.2, 16, 22, 0.05, { pitch: 1.35 });
    // chain creak on the swing
    for (let k = 0; k < 3; k++) burst(0.9 + k * 2.25, 2100, 9, 0.16, 0.05, { att: 0.05, pan: k % 2 ? 0.4 : -0.4, room: 0.5 });
    // the opening chord starts before the loop point and carries across it
    pad([26, 38, 45], 41.8, 45 + 7.2, 0.17, { a: 2.6, r: 3.2, cut: 300, cut2: 460 });
    pad([57, 60, 64], 43.0, 45 + 6.6, 0.05, { a: 3, r: 3, cut: 900, cut2: 1500 });
    sine(36.7, 36.7, 42.2, 45 + 7.4, 0.2, { a: 2.4, r: 2 });
    whoosh(43.2, 45 + 5, [240, 420, 260], 0.05, { q: 0.5, shape: 0.8, hall: 0.5 });
    [[1.0, 81], [3.3, 76], [5.4, 84]].forEach(([t, m], i) => glass(t, m, 0.045, i % 2 ? 0.5 : -0.5));
  }

  /* ================= ACT 2: the unfolding ================= */
  if (act === 2) {
    clank(CUE.release, 0.55, 1.25, { room: 0.5, hall: 0.2 });
    thud(CUE.release, 48, 0.9, 0.6, { hall: 0.3 });
    ratchet(CUE.release + 0.05, CUE.handsGone, 26, 62, 0.17, { pitch: 1.2 });
    whoosh(CUE.crystalLift, CUE.crystalLift + 1.1, [900, 3800, 6400], 0.10, { q: 2, hall: 0.6 });
    modes(CUE.crystalLift + 0.1, [[2093, 1.8, 0.3], [5270, 1.1, 0.12]], 0.10, { hall: 0.8 });
    for (let k = 0; k < 9; k++) click(CUE.chainUp + k * 0.09 + rand() * 0.03, 0.12, 0.7 + rand() * 0.4, { pan: rand.range(-0.4, 0.4), room: 0.4 });
    for (let i = 0; i < 12; i++) {
      const t = CUE.sectorOpen(i), pan = Math.sin((i / 12) * TAU) * 0.75;
      click(t, 0.42, 0.62 + i * 0.022, { pan, room: 0.35 });
      whoosh(t + 0.02, t + 0.7, [500, 1500, 800], 0.07, { q: 2.2, peak: 0.3, pan: [pan * 0.4, pan] });
      clank(t + CUE.sectorOpenDur * 0.92, 0.10, 1.5 + (i % 3) * 0.14, { pan, room: 0.4, hall: 0.2 });
    }
    ratchet(CUE.gearsOut, CUE.gearsOut + 2.6, 34, 15, 0.13, { pitch: 0.8, hall: 0.15 });
    clank(CUE.shutter, 0.32, 0.7, { hall: 0.4 });
    whoosh(CUE.shutter, CUE.shutter + 1.4, [300, 1900, 420], 0.20, { q: 1.6, peak: 0.45, hall: 0.4 });
    // rings swinging through the air
    whoosh(CUE.ringsOut, CUE.ringsOut + 1.5, [120, 420, 160], 0.55, { q: 0.9, pan: [-0.8, 0.8] });
    whoosh(CUE.ringsOut + 0.6, CUE.ringsOut + 2.4, [160, 560, 140], 0.45, { q: 0.9, pan: [0.8, -0.7] });
    clank(CUE.ringsOut + 2.5, 0.35, 0.5, { room: 0.5, hall: 0.5 });
    pad([22, 34, 41, 50], 8.0, 12.0, 0.17, { a: 2.4, r: 2.6, cut: 300, cut2: 900 });
    // the eye: a breath, a low bloom
    sine(41, 55, CUE.eyeRise, CUE.lidsOpen + 0.4, 0.26, { a: 1.6, r: 1.6 });
    whoosh(CUE.lidsOpen - 0.9, CUE.lidsOpen + 1.1, [260, 1200, 340], 0.17, { q: 0.7, peak: 0.55, hall: 0.7 });
    thud(CUE.lidsOpen + 0.35, 36, 2.2, 0.55, { hall: 0.6 });
    burst(CUE.lidsOpen + 0.12, 620, 2, 0.12, 0.05, { att: 0.03 });
    burst(CUE.blink + 0.06, 480, 1.4, 0.09, 0.09, { att: 0.02 });
    burst(CUE.blink + 0.2, 700, 1.6, 0.1, 0.05, { att: 0.03 });
    // wings: silk, weight, then a chord of voices
    for (let k = 0; k < 4; k++) {
      const t = CUE.wings + 0.25 + k * 0.2;
      whoosh(t, t + 1.7, [180, 760, 300], 0.30, { q: 0.7, peak: 0.6, pan: k % 2 ? [-0.2, -0.95] : [0.2, 0.95], hall: 0.3 });
      whoosh(t + 0.2, t + 2.1, [2600, 5200, 3300], 0.055, { q: 0.8, peak: 0.55, pan: k % 2 ? [-0.3, -0.9] : [0.3, 0.9], hall: 0.4 });
    }
    for (let i = 0; i < 70; i++) {
      // individual vanes sliding over one another
      const t = CUE.wings + 0.5 + Math.pow(rand(), 0.8) * 2.8;
      burst(t, rand.range(3000, 7000), 1.4, 0.05, 0.022, { att: 0.015, pan: rand.range(-0.9, 0.9), hall: 0.1 });
    }
    whoosh(15.1, 16.5, [140, 420, 170], 0.2, { q: 0.8, pan: [0.5, -0.5] });
    choir([57, 62, 66, 69, 74], 12.4, 16.6, 0.36, { a: 2.4, r: 1.8 });
    pad([26, 38, 45, 50, 54], 11.9, 16.7, 0.20, { a: 1.8, r: 1.8, cut: 500, cut2: 1500 });
    [78, 81, 86, 90, 93, 98].forEach((m, i) => glass(13.1 + i * 0.27, m, 0.05, i % 2 ? 0.7 : -0.7));
    // drawn into the pupil
    whoosh(15.7, CUE.cross + 0.05, [90, 260, 1500, 5200], 0.62, { q: 0.8, peak: 0.97, shape: 2.6, hall: 0.3 });
    sine(55, 233, 15.9, CUE.cross, 0.10, { a: 1.9, r: 0.15, type: 'triangle', hall: 0.4 });
    for (let i = 0, t = 15.6, g = 0.62; t < 17.95; i++) {
      // heartbeat, quickening
      thud(t, 41, 0.34, 0.5);
      thud(t + 0.17, 37, 0.3, 0.32);
      t += g;
      g *= 0.86;
    }
  }

  /* ================= ACT 3: the tunnel ================= */
  if (act === 3) {
    thud(CUE.cross, 30, 3.2, 1.0, { hall: 0.7 });
    clank(CUE.cross, 0.24, 0.32, { hall: 1 });
    {
      // the machine's roar, throbbing with the wheels
      const n = noise(17.9, 11), b = filt('lowpass', 150, 0.9), e = ctx.createGain(), lfo = ctx.createOscillator(), lg = ctx.createGain();
      b.frequency.setValueAtTime(150, 18);
      b.frequency.linearRampToValueAtTime(420, 27.6);
      swellCurve(e, 17.9, 1.4, CUE.tunnelEnd - 0.05, 0.8, 0.62);
      lfo.frequency.setValueAtTime(3, 18);
      lfo.frequency.linearRampToValueAtTime(9, 27.8);
      lg.gain.value = 0.25;
      lfo.connect(lg).connect(e.gain);
      lfo.start(18);
      lfo.stop(CUE.tunnelEnd);
      n.connect(b).connect(e);
      out(e, 0, 1, 0, 0.3);
    }
    RING_TIMES.forEach((t, i) => {
      // each ring rushes up, passes the lens and falls away
      const s = i % 2 ? 1 : -1, big = i % 2 === 0;
      whoosh(t - 0.42, t + 0.36, [240, big ? 1500 : 2300, 300], 0.42, { q: 1.5, peak: 0.55, shape: 2.6, pan: [-s * 0.7, s * 0.9], hall: 0.2 });
      thud(t, big ? 58 : 74, 0.3, 0.34, { hall: 0.15 });
      clank(t, 0.10, big ? 0.62 : 0.88, { pan: s * 0.5, room: 0.2, hall: 0.4 });
    });
    // time itself: ticks stretched, smeared and falling in pitch
    for (let i = 0, t = 18.5; t < 27.6; i++) {
      const x = (t - 18.5) / 9.1, p = lerp(0.72, 0.3, x) * (i % 2 ? 0.86 : 1);
      click(t, 0.30, p, { pan: Math.sin(i * 1.3) * 0.7, dry: 0.7, room: 0.3, hall: 0.6 });
      t += lerp(0.5, 0.27, x * x);
    }
    ratchet(18.6, 27.4, 11, 27, 0.075, { pitch: 0.7, hall: 0.25 });
    pad([26, 33, 39, 45], 18.0, 27.0, 0.22, { a: 2, r: 0.9, cut: 260, cut2: 1900 });
    pad([63, 64, 70], 21.5, 27.4, 0.06, { a: 4, r: 0.6, cut: 700, cut2: 3200 });
    // endless rise: Shepard tone
    for (let k = 0; k < 6; k++) {
      const s = ctx.createOscillator(), e = ctx.createGain(), N = 96, fc = new Float32Array(N), gc = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        const oct = (k + (i / (N - 1)) * 2.0) % 6;
        fc[i] = 48 * Math.pow(2, oct);
        gc[i] = 0.055 * Math.exp(-(((oct - 2.6) / 1.35) ** 2)) * smooth(0, 0.3, i / N) * (oct > 5.85 || oct < 0.15 ? 0 : 1);
      }
      s.type = 'triangle';
      s.frequency.setValueCurveAtTime(fc, 20, 7.8);
      e.gain.setValueCurveAtTime(gc, 20, 7.8);
      s.connect(e);
      s.start(20);
      s.stop(27.8);
      out(e, k % 2 ? 0.4 : -0.4, 0.8, 0, 0.4);
    }
    whoosh(25.6, CUE.tunnelEnd + 0.12, [200, 700, 6800], 0.5, { q: 0.7, peak: 0.96, shape: 3, hall: 0.4 });
  }

  /* ================= ACT 4: Saturn ================= */
  if (act === 4) {
    thud(CUE.tunnelEnd, 27, 4.5, 0.95, { hall: 1 });
    whoosh(CUE.tunnelEnd - 0.02, CUE.tunnelEnd + 3.4, [5200, 700, 130], 0.34, { q: 0.6, peak: 0.02, shape: 2.6, hall: 0.9 });
    pad([31, 43, 50, 57, 62], 28.0, 33.4, 0.20, { a: 3, r: 3.4, cut: 420, cut2: 1300, hall: 0.8 });
    choir([62, 67, 69, 74], 28.9, 33.2, 0.27, { a: 3, r: 3 });
    pad([29, 41, 48, 55, 64], 33.2, 38.2, 0.19, { a: 2.4, r: 2.8, cut: 900, cut2: 1500, hall: 0.8 });
    choir([60, 65, 72, 76], 33.8, 37.6, 0.2, { a: 2.4, r: 3 });
    sine(24.5, 24.5, 28.2, 38.5, 0.24, { a: 2, r: 2 });
    [[29.2, 86], [30.1, 81], [31.0, 93], [31.9, 88], [33.0, 79], [33.7, 91]].forEach(([t, m], i) => glass(t, m, 0.06, i % 2 ? 0.8 : -0.8));
    // a moon sliding past the lens
    whoosh(31.6, 33.6, [70, 190, 80], 0.4, { q: 0.8, peak: 0.55, pan: [-0.3, -1] });
    // time keeps counting out here, one soft beat a second
    for (let t = 29; t < 39.2; t++) click(t, 0.09, 0.42, { dry: 0.35, room: 0, hall: 0.9 });
    // through the rings: ice, thick at each crossing of the plane
    for (let i = 0; i < 260; i++) {
      const t = rand.range(34.1, 38.0);
      const d = Math.exp(-(((t - CUE.ringDive) / 0.55) ** 2)) + 0.8 * Math.exp(-(((t - CUE.ringRise) / 0.5) ** 2)) + 0.16;
      if (rand() > d) continue;
      const f = rand.range(2600, 9800);
      modes(t, [[f, rand.range(0.05, 0.28), 0.4], [f * 1.53, 0.05, 0.2]], 0.05 * rand.range(0.4, 1.2), { pan: rand.range(-1, 1), dry: 0.7, room: 0.15, hall: 0.45 });
    }
    whoosh(CUE.ringDive - 1.2, CUE.ringDive + 0.9, [320, 1900, 480], 0.34, { q: 0.8, peak: 0.58, pan: [-0.6, 0.6] });
    whoosh(CUE.ringRise - 0.7, CUE.ringRise + 1.3, [420, 1500, 220], 0.28, { q: 0.8, peak: 0.4, pan: [0.6, -0.4] });
    whoosh(37.3, 39.4, [120, 300, 700], 0.22, { q: 0.7, peak: 0.8, hall: 0.6 });
  }

  /* ================= ACT 5: the reassembly ================= */
  if (act === 5) {
    clank(CUE.sweepStart, 0.42, 0.8, { room: 0.4, hall: 0.6 });
    thud(CUE.sweepStart, 40, 1.6, 0.6, { hall: 0.5 });
    whoosh(CUE.sweepStart, CUE.sweepEnd + 0.1, [600, 1300, 3400], 0.15, { q: 3, peak: 0.85, shape: 1, pan: [-0.6, 0.6], hall: 0.4 });
    ratchet(CUE.sweepStart, CUE.sweepEnd, 20, 30, 0.12, { pitch: 1.0, hall: 0.1 });
    for (let i = 0; i < 12; i++) {
      const t = CUE.sectorClose(i), land = t + CUE.sectorCloseDur, pan = Math.sin((i / 12) * TAU) * 0.75;
      whoosh(t, land, [700, 2400, 900], 0.08, { q: 2, peak: 0.8, pan: [pan, pan * 0.5] });
      click(land, 0.55, 0.66 + i * 0.028, { pan: pan * 0.7, room: 0.35 });
      clank(land + 0.004, 0.15, 1.3, { pan: pan * 0.7, room: 0.3 });
    }
    pad([33, 45, 52, 57, 61], 39.2, 42.2, 0.20, { a: 1.4, r: 1.6, cut: 500, cut2: 2100 });
    whoosh(CUE.shrink, CUE.shrinkEnd + 0.1, [2600, 700, 150], 0.26, { q: 1.1, peak: 0.8, hall: 0.5 });
    sine(330, 62, CUE.shrink, CUE.shrinkEnd, 0.11, { a: 0.8, r: 0.3, type: 'triangle', hall: 0.4 });
    thud(CUE.shrinkEnd, 52, 0.7, 0.5);
    click(CUE.shrinkEnd, 0.5, 0.55, { room: 0.4 });
    // wheels dropping on to their pivots
    for (let i = 0; i < 9; i++) click(CUE.gearsIn + 1.25 + i * 0.105, 0.26, 0.8 + rand() * 0.5, { pan: rand.range(-0.6, 0.6), room: 0.3 });
    ratchet(CUE.gearsIn, 43.4, 40, 14, 0.12, { pitch: 1.15 });
    ratchet(CUE.handsIn, CUE.handsIn + 0.9, 55, 18, 0.13, { pitch: 1.5 });
    modes(CUE.handsIn + 0.55, [[3520, 0.7, 0.3], [7100, 0.3, 0.12]], 0.13, { hall: 0.3 });
    // crown, bow and chain arrive
    for (let k = 0; k < 11; k++) click(CUE.crownIn + 0.04 + k * 0.035, 0.12, 0.6 + rand() * 0.5, { pan: rand.range(-0.3, 0.3), room: 0.4 });
    clank(CUE.crownLock, 0.62, 1.05, { room: 0.5, hall: 0.25 });
    thud(CUE.crownLock, 62, 0.6, 0.55);
    clank(CUE.crownLock + 0.14, 0.16, 1.3, { room: 0.4 });
    modes(CUE.crystalClose, [[1568, 0.5, 0.35], [4180, 0.9, 0.25], [6270, 0.5, 0.1]], 0.2, { room: 0.4, hall: 0.3 });
  }

  /* ---- fold the tail into the head ---- */
  const long = await ctx.startRendering();
  const n = DURATION * RATE;
  const loop = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: RATE });
  for (let c = 0; c < 2; c++) {
    const a = long.getChannelData(c), b = loop.getChannelData(c);
    b.set(a.subarray(0, n));
    for (let i = n; i < a.length; i++) b[i - n] += a[i];
  }
  return loop;
}
