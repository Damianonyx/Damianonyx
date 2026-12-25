"""Every sound effect and voice in the film, synthesised from scratch (no samples, nothing to license).
Snowball and firework cues are read from film.js so sound and picture share one timetable."""
import os, re
import numpy as np
from scipy.signal import butter, sosfilt, sosfiltfilt, fftconvolve
SR, DUR = 48000, 45.0
N = int(SR * DUR); TAU = 2 * np.pi
FILM = os.path.join(os.path.dirname(__file__), '../../dist/christmas/js/film.js')
rng = np.random.default_rng(1719)

def cues():
    s = open(FILM).read();
    fw = [tuple(map(float, m)) for m in re.findall(r'\{ t: (-?[\d.]+), p: \[(-?[\d.]+), (-?[\d.]+), (-?[\d.]+)\]', s)]
    th = [tuple(map(float, m)) for m in re.findall(r'\{ t: ([\d.]+), d: ([\d.]+), a: V3\((-?[\d.]+),.*?b: V3\((-?[\d.]+),', s)]
    assert len(fw) > 20 and len(th) >= 6, (len(fw), len(th)); return fw, th

def band(x, lo, hi, order=2, zero=False):
    lo, hi = max(lo, 15), min(hi, SR * .48); f = sosfiltfilt if zero else sosfilt
    return f(butter(order, [lo, hi], 'band', fs=SR, output='sos'), x)
def lowp(x, f, order=2): return sosfilt(butter(order, f, 'low', fs=SR, output='sos'), x)
def noise(d): return rng.standard_normal(int(d * SR))
def ts(d): return np.arange(int(d * SR)) / SR
def env(t, a, d): return np.minimum(1, t / a) * np.exp(-np.maximum(0, t - a) / d)
def smooth(n, hz):  # slow random curve, unit-ish variance
    k = max(4, int(n / SR * hz) + 4); return np.interp(np.arange(n), np.linspace(0, n, k), rng.standard_normal(k))

class Bus:
    def __init__(self): self.x = np.zeros((N + SR * 4, 2))
    def add(self, t, s, g=1.0, pan=0.0):
        i = int(t * SR)
        if s.ndim == 1: a = (pan + 1) * np.pi / 4; s = np.stack([s * np.cos(a), s * np.sin(a)], 1)
        if i < 0: s, i = s[-i:], 0
        e = min(len(self.x), i + len(s)); self.x[i:e] += g * s[:e - i]

# --- voices: harmonics of a glottal pulse weighted by vowel formants --------------------------------
VOW = dict(o=((430, 80), (820, 90), (2500, 150), (3300, 200)), a=((780, 100), (1250, 110), (2650, 160), (3500, 220)), e=((520, 80), (1850, 120), (2550, 170), (3500, 220)),
           i=((310, 70), (2250, 130), (3000, 190), (3700, 230)), u=((340, 80), (780, 90), (2300, 160), (3200, 220)), y=((640, 90), (1500, 120), (2600, 170), (3500, 220)))
def resp(f, vow, size):
    h = np.zeros_like(f)
    for k, (c, b) in enumerate(VOW[vow]): c, b = c * size, b * size * 1.25; h += (1, .62, .30, .16)[k] / np.sqrt(1 + ((f - c) / b) ** 2)
    return h
def voice(f0, amp, vow='a', size=1.0, breath=.10, tilt=1.15):
    n = len(f0); f0 = f0 * (1 + .006 * smooth(n, 30) + .004 * smooth(n, 7)); ph = np.cumsum(f0) / SR * TAU; out = np.zeros(n)
    for h in range(1, int(9000 / f0.max()) + 1): out += np.sin(h * ph + h * h * .7) * resp(h * f0, vow, size) * h ** -tilt
    air = noise(n / SR)[:n]; air = np.pad(air, (0, n - len(air))); br = sum(band(air, c * size * .8, c * size * 1.25) * g for (c, _), g in zip(VOW[vow], (1, .9, .7, .5)))
    return (out + breath * br * 2.2) * amp
def syl(d, f0, f1, vow, size, breath=.12, att=.025, bend=0):
    t = ts(d); u = t / d; f = f0 + (f1 - f0) * u ** .8 + bend * np.sin(np.pi * u); a = np.minimum(1, t / att) * (1 - np.clip((u - .55) / .45, 0, 1) ** 1.4) ; v = voice(f, a, vow, size, breath)
    h = band(noise(.075), 700 * size, 5200) * np.hanning(int(.075 * SR)) * .30; out = np.zeros(len(v) + int(.055 * SR)); out[:len(h)] += h; out[int(.055 * SR):] += v; return out
def laugh(k, f0, vow='a', size=1.0, rate=5.6, fall=.80, d=.12, breath=.16):
    step = 1 / rate; out = np.zeros(int((k * step + .4) * SR))
    for i in range(k):
        u = i / max(1, k - 1); f = f0 * (1.05 - (1 - fall) * u) * (1 + rng.normal(0, .025)) * (1.10 if i == 1 else 1); s = syl(d * rng.uniform(.9, 1.15), f * 1.08, f * .88, vow, size, breath, .014) * (1 - .55 * u) * rng.uniform(.8, 1.05); j = int((i * step + rng.uniform(-.008, .008) + .01) * SR); out[j:j + len(s)] += s
    return out
def crowd(d, people, vow='e', lo=170, hi=430, rise=.25):  # a cheer: many voices swooping up, then easing off
    n = int(d * SR); out = np.zeros((n, 2)); t = np.arange(n) / SR
    for _ in range(people):
        f = rng.uniform(lo, hi); s = rng.uniform(0, .22); L = rng.uniform(.55, 1.0) * (d - s - .1); tt = np.clip((t - s) / L, 0, 1); g = f * (1 - rise * .5 + rise * np.sin(np.pi * tt ** .6)); a = np.clip((t - s) / .09, 0, 1) * (1 - tt) ** .8 * (t >= s)
        v = voice(g, a, rng.choice([vow, 'e', 'a', 'y']), rng.uniform(.98, 1.30) * (1 if f < 260 else 1.1), .25); p = rng.uniform(-.85, .85); th = (p + 1) * np.pi / 4; out += np.stack([v * np.cos(th), v * np.sin(th)], 1)
    return out / np.sqrt(people)

# --- objects ----------------------------------------------------------------------------------------
JM = rng.uniform(3100, 11500, (14, 5))
def jingle(v=1.0, n=9, d=.16):  # one shake of a strap of sleigh bells
    out = np.zeros(int(.42 * SR)); t = ts(.36)
    for _ in range(n):
        m = JM[rng.integers(14)]; s = sum(np.sin(TAU * f * t + rng.uniform(0, 6)) * np.exp(-t / (d * rng.uniform(.35, 1.0) * (5200 / f) ** .5)) * rng.uniform(.4, 1) for f in m); j = int(abs(rng.normal(0, .014)) * SR); out[j:j + len(s)] += s * rng.uniform(.4, 1)
    return out * v / n
def bell(f, d=4.0):  # church bell partials
    t = ts(d); return sum(a * np.sin(TAU * f * r * t + k) * np.exp(-t / (d * q)) for k, (r, a, q) in enumerate(((.5, .55, .55), (1, .9, .34), (1.19, .55, .26), (1.5, .30, .22), (2, .85, .20), (2.52, .26, .13), (3.01, .22, .10), (4.1, .16, .07)))) * np.minimum(1, t / .004) * .4
def shimmer(t0, k, d, up=True, lo=2100, hi=8200):  # a bell tree
    out = np.zeros((int((d + 1.4) * SR), 2)); t = ts(1.1)
    for i in range(k):
        u = i / k; f = lo * (hi / lo) ** (u if up else 1 - u) * rng.uniform(.97, 1.03); s = (np.sin(TAU * f * t) + .4 * np.sin(TAU * f * 2.41 * t)) * np.exp(-t / rng.uniform(.12, .32)) * np.minimum(1, t / .002) * rng.uniform(.4, 1); j = int((u * d + rng.uniform(0, .02)) * SR); p = rng.uniform(0, np.pi / 2); out[j:j + len(s), 0] += s * np.cos(p); out[j:j + len(s), 1] += s * np.sin(p)
    return out * .12
def crunch(d=.13, v=1.0, lo=500, hi=5200):  # a boot in dry snow
    n = int(d * SR); g = (rng.random(n) < .035) * rng.standard_normal(n) * 5 + rng.standard_normal(n) * .35; return band(g, lo, hi) * np.sin(np.pi * np.linspace(0, 1, n) ** .6) * v
def whoosh(d, f0, f1, q=.55, peak=.5):
    n = int(d * SR); x = noise(d); out = np.zeros(n); B = 1024; w = np.hanning(2 * B)  # noise with a gliding band
    for i in range(0, n - 2 * B, B):
        u = i / n; f = f0 * (f1 / f0) ** u; X = np.fft.rfft(x[i:i + 2 * B] * w); fr = np.fft.rfftfreq(2 * B, 1 / SR); out[i:i + 2 * B] += np.fft.irfft(X * np.exp(-.5 * (np.log(np.maximum(fr, 1) / f) / q) ** 2))
    u = np.linspace(0, 1, n); return out * np.where(u < peak, (u / peak) ** 2, ((1 - u) / (1 - peak)) ** 1.5)
def boom(size=1.0):
    t = ts(1.8); f = 38 + 62 * np.exp(-t / .05); b = np.sin(TAU * np.cumsum(f) / SR) * env(t, .004, .22 * size); r = lowp(noise(1.8), 420) * env(t, .006, .34 * size) * 2.6; c = band(noise(1.8), 500, 3800) * env(t, .002, .035) * .7; return b * .9 + r + c
def crackle(d=1.1, dens=110):
    n = int(d * SR); x = np.zeros(n); k = int(dens * d)
    for i in (rng.random(k) ** .8 * (n - 900)).astype(int): m = int(rng.uniform(80, 420)); x[i:i + m] += rng.standard_normal(m) * np.exp(-np.arange(m) / (m * .22)) * rng.uniform(.2, 1)
    return band(x, 1800, 11000) * np.linspace(1, 0, n) ** .7
def splat():
    t = ts(.34); return lowp(noise(.34), 1500) * env(t, .002, .045) * 1.5 + band(noise(.34), 1800, 7500) * env(t, .003, .07) * .5 + np.sin(TAU * (120 * t - 90 * t * t)) * env(t, .002, .04) * .6
def boing():
    t = ts(.62); f = 210 + 330 * (t / .62) ** .7 + 46 * np.sin(TAU * 13 * t) * np.exp(-t * 2); p = TAU * np.cumsum(f) / SR; return (np.sin(p) + .45 * np.sin(2 * p) + .2 * np.sin(3 * p)) * env(t, .004, .20) * .7
def tock(f=880): t = ts(.12); return (np.sin(TAU * f * t) + .5 * np.sin(TAU * f * 2.7 * t)) * env(t, .001, .018) + band(noise(.12), 900, 5000) * env(t, .001, .006) * .6

def room(x, d, bright, seed, pre=.018):  # diffuse stereo reverb
    r = np.random.default_rng(seed); n = int(d * 1.4 * SR); t = np.arange(n) / SR; ir = r.standard_normal((n, 2)); lo = np.stack([lowp(ir[:, c], bright * .45) for c in (0, 1)], 1); hi = np.stack([band(ir[:, c], bright * .3, bright) for c in (0, 1)], 1)
    ir = lo * np.exp(-6.9 * t / d)[:, None] * 1.6 + hi * np.exp(-6.9 * t / (d * .62))[:, None]; ir *= np.minimum(1, t / .012)[:, None]
    for k in range(9): j = int(r.uniform(.006, .075) * SR); ir[j] += r.choice([-1, 1], 2) * 9 * (1 - k / 12)
    ir = np.vstack([np.zeros((int(pre * SR), 2)), ir]); ir /= np.sqrt((ir ** 2).sum(0)); return np.stack([fftconvolve(x[:, c], ir[:, c])[:len(x)] for c in (0, 1)], 1)

def build():
    fw, th = cues(); near, far, amb = Bus(), Bus(), Bus()   # close, outdoors, bed
    # Bed: soft wind, and a hush of falling snow
    for c, s in ((-.8, 0), (.8, 1)):
        w = band(noise(DUR), 160, 620) * (1 + .5 * smooth(N, .35)) * .16 + band(noise(DUR), 2500, 9000) * .010 * (1 + .3 * smooth(N, .5)); amb.add(0, w * np.clip(1.25 - np.abs(ts(DUR) - 0) * 0, .6, 1.25), .32, c)
    # 0-10 village: distant bells, footsteps, children laughing, a gasp of delight
    far.add(.25, bell(293.66, 5), .16, -.5); far.add(1.25, bell(220, 5), .12, -.5)
    for t in np.arange(1.0, 6.2, .31): near.add(t, crunch(.12, rng.uniform(.5, 1)), .050, .1 + .05 * t)
    for t in np.arange(6.3, 9.3, .235): near.add(t, crunch(.10, rng.uniform(.6, 1)), .060, .25 - .08 * (t - 6))
    for t, k, f, p, g, v in ((2.2, 5, 385, -.45, .6, 'a'), (3.5, 6, 430, -.15, .8, 'e'), (4.6, 7, 372, -.35, 1, 'a'), (5.3, 5, 455, .25, .85, 'e'), (6.6, 5, 410, .45, .8, 'a'), (7.3, 4, 215, .55, .6, 'a'), (8.4, 6, 440, -.45, .75, 'e'), (9.2, 4, 395, .1, .6, 'a')): far.add(t, laugh(k, f, v, 1.22 if f > 300 else 1.05), .16 * g, p)
    far.add(7.75, syl(.55, 330, 480, 'a', 1.2, .2, .05, 60), .10, .5)
    # 10-19 sleigh: bells on the trot, runner whoosh, stardust, snow spray
    for i, t in enumerate(np.arange(.5, 10, .5)): far.add(t, jingle(1, 6), .10 if i % 2 else .16, .3)
    k = 0
    for t in np.arange(10, 19.0, .25):
        k += 1; a = np.interp(t, (10, 12.8, 13.05, 15.9, 16.1, 17.5, 18.5, 19), (.16, .30, .62, .74, .40, .72, .66, .22)); p = np.interp(t, (10, 13, 13.1, 16, 16.2, 18.6), (-.6, .3, .35, -.1, .55, .1)); near.add(t + rng.normal(0, .006), jingle(1, 12), a * (1 if k % 2 else .62) * .62, p)
    for t in np.arange(19.5, 45, .5): near.add(t, jingle(1, 8), np.interp(t, (19.5, 20, 28, 30, 33, 41, 43), (.05, .04, .05, .10, .22, .26, .24)), .4)
    near.add(12.7, whoosh(1.5, 260, 1500, .6, .35), .55, .3); near.add(15.6, whoosh(2.1, 1500, 240, .6, .55), .60, .5)
    far.add(10.6, shimmer(0, 34, 1.7), .55); far.add(13.2, shimmer(0, 30, 1.6, False), .35)
    t = ts(.9); near.add(17.47, np.sin(TAU * (74 * t - 24 * t * t)) * env(t, .006, .13) + lowp(noise(.9), 700) * env(t, .004, .10) * 1.2, .42, .35)
    sl = band(noise(1.75), 700, 6500) * np.interp(ts(1.75), (0, .06, .5, 1.75), (0, 1, .6, 0)) * (1 + .4 * smooth(int(1.75 * SR), 24)); near.add(17.5, sl, .16, .3)
    for t in np.arange(17.55, 19.0, .115): near.add(t, crunch(.08, rng.uniform(.5, 1), 300, 3000), .10, rng.uniform(-.1, .4))
    far.add(17.75, crowd(1.5, 16, 'e', 230, 460), .16)
    # Ho ho ho
    for i, (t, f, d) in enumerate(((18.72, 142, .30), (19.14, 132, .30), (19.55, 120, .50))): near.add(t, syl(d, f * 1.10, f * .84, 'o', .90, .10, .03), .62, .05); far.add(t, syl(d, f * 1.10, f * .84, 'o', .90, .10, .03), .16, .05)
    # 20-25.6 the thief: giggle, tiptoe, tap tap, boo
    near.add(20.95, laugh(6, 560, 'i', 1.32, 8.2, .92, .075, .12), .20, -.15); near.add(22.35, laugh(4, 600, 'i', 1.32, 8.6, 1.1, .07, .12), .14, -.2)
    for t in np.arange(21.75, 24.0, .25): near.add(t, crunch(.07, .8, 900, 6000), .075, -.1)
    near.add(23.5, whoosh(.6, 300, 700, .5, .6), .22, .2)
    for i, t in enumerate((24.22, 24.36, 24.50)): near.add(t, tock(760 + 40 * i), .20, .05)
    near.add(24.93, boing(), .26, 0); near.add(24.97, syl(.50, 520, 900, 'a', 1.32, .15, .02, 260), .24, -.1); near.add(25.52, crunch(.16, 1.4, 200, 3500), .20, -.2); near.add(25.15, laugh(5, 190, 'a', .98, 5.2, .85, .15), .24, .2)
    # snowballs
    for t, d, a, b in th: near.add(t - .03, whoosh(d + .06, 520, 1100, .5, .4), .26, np.clip((a + 9) / 4, -.6, .6)); near.add(t + d, splat(), .34, np.clip((b + 9) / 4, -.7, .7))
    near.add(26.55, syl(.22, 260, 200, 'o', 1.0, .2, .02), .16, .4); near.add(26.72, laugh(5, 610, 'i', 1.32, 8, .95, .075), .17, -.45); near.add(28.62, laugh(9, 585, 'e', 1.30, 6.6, .82, .09), .30, -.05)
    for t, k, f, p, v in ((26.1, 5, 420, .4, 'e'), (27.0, 6, 390, .5, 'a'), (27.7, 6, 455, .2, 'e'), (28.2, 7, 205, .45, 'a'), (28.9, 6, 405, .45, 'a'), (29.4, 6, 440, -.3, 'e')): far.add(t, laugh(k, f, v, 1.2 if f > 300 else 1.0), .20, p)
    # 30-45 celebration
    near.add(31.9, laugh(5, 545, 'i', 1.3, 7.4, 1.05, .08), .16, -.05); near.add(32.35, laugh(4, 128, 'o', .90, 3.4, .86, .20, .1), .26, .2)
    for t, d, k, g in ((30.35, 1.8, 18, .14), (33.0, 2.2, 22, .17), (36.8, 2.2, 24, .18), (39.2, 1.8, 20, .13), (41.0, 2.2, 24, .16), (43.05, 2.2, 30, .24)): far.add(t, crowd(d, k), g)
    for t in np.arange(33.4, 42.5, .62): u = rng.random(); far.add(t + rng.uniform(-.15, .15), laugh(rng.integers(4, 8), *((rng.uniform(370, 470), rng.choice(['a', 'e']), 1.22) if u < .62 else (rng.uniform(170, 250), 'a', 1.03))), .115, rng.uniform(-.7, .7))
    near.add(34.2, laugh(4, 126, 'o', .90, 3.3, .85, .21, .1), .22, .0); near.add(37.4, laugh(4, 130, 'o', .90, 3.3, .85, .21, .1), .22, .05)
    for i, t in enumerate(np.arange(33, 41, .5)): near.add(t + .01, crunch(.10, 1, 250, 2600), .10, rng.uniform(-.5, .5)); near.add(t + .5 * (i % 2), band(noise(.05), 900, 4200) * np.hanning(int(.05 * SR)), .16, rng.uniform(-.5, .5))
    for i, (t, x, y, z) in enumerate(fw):
        p = np.clip(x / 60, -.8, .8); far.add(t - .75, whoosh(.78, 900, 2300, .16, .85), .035, p); far.add(t + .07, boom(rng.uniform(.8, 1.2)), .30 if t < 40 else .26, p); far.add(t + .42, crackle(rng.uniform(.8, 1.3)), .055, p)
    for t, f in ((41, 329.63), (42, 246.94), (43, 329.63), (43.7, 415.3)): far.add(t, bell(f, 5), .10, -.45)
    far.add(43.1, shimmer(0, 40, 1.5, False), .5)
    out = near.x + room(near.x, .7, 6500, 5) * .22 + far.x * .7 + room(far.x, 2.1, 5200, 6, .03) * .75 + amb.x
    return out[:N], dict(near=near.x[:N], far=far.x[:N], amb=amb.x[:N])
