"""Dialogue for BUG LIFE: every line is synthesised locally with Kokoro (Apache-2.0),
then shaped per character (pitch, body, grit, buzz). Writes dry 48 kHz mono stems
plus a mouth-opening envelope that the face rigs use for lip sync.

usage: python voices.py <kokoro.onnx> <voices.bin> <out_dir> [line ids...]
"""
import sys, os, json, numpy as np, soundfile as sf
from scipy import signal
from kokoro_onnx import Kokoro

SR = 48000
# id: (speaker, text, speed)
LINES = {
    'vex1':   ('vex', "By sunset, every colony will bow to me!", 0.98),
    'aur1':   ('aurelia', "Protect the nursery! Warriors, take to the skies!", 1.05),
    'sco1':   ('scout', "General! The Golden Hive is falling. We're next!", 1.12),
    'rhe1':   ('rhex', "How many?", 0.86),
    'sco2':   ('scout', "Enough to darken the sky.", 0.98),
    'rhe2':   ('rhex', "Then we'll fight them where their wings mean nothing.", 0.90),
    'tor1':   ('torr', "Let them fight above us. Everything beneath them, belongs to us.", 0.92),
    'rhe3':   ('rhex', "Hold the line! Shields together!", 1.02),
    'vex2':   ('vex', "Look at them! An entire kingdom, beneath our wings!", 1.0),
    'aur2':   ('aurelia', "Then let's bring them down.", 0.92),
    'aur3':   ('aurelia', "Your army cannot defeat them alone.", 0.98),
    'rhe4':   ('rhex', "Neither can yours. Keep them occupied. I have a plan.", 0.95),
    'rhe5':   ('rhex', "Now!", 0.85),
    'vex3':   ('vex', "You are nothing, without your army!", 0.95),
    'rhe6':   ('rhex', "That's precisely why I brought one.", 0.88),
    'nar1':   ('narrator', "The smallest warriors, claimed the greatest victory.", 0.86),
}
# blend of base voices, pitch in semitones (formants move with it), language
CAST = {
    'rhex':     ({'am_onyx': .55, 'am_fenrir': .25, 'bm_lewis': .20}, -2.2, 'en-us'),
    'torr':     ({'bm_lewis': .6, 'am_onyx': .4}, -5.0, 'en-gb'),
    'vex':      ({'bm_daniel': .55, 'bm_fable': .25, 'am_echo': .20}, -0.6, 'en-gb'),
    'aurelia':  ({'bf_emma': .6, 'bf_isabella': .4}, -0.2, 'en-gb'),
    'scout':    ({'am_puck': .6, 'am_liam': .4}, 1.2, 'en-us'),
    'narrator': ({'bm_george': .8, 'bm_lewis': .2}, -1.4, 'en-gb'),
}

def eq(x, f, g, q=0.9):                       # peaking biquad
    A = 10 ** (g / 40); w = 2 * np.pi * f / SR; a = np.sin(w) / (2 * q); c = np.cos(w)
    b = np.array([1 + a * A, -2 * c, 1 - a * A]); d = np.array([1 + a / A, -2 * c, 1 - a / A])
    return signal.lfilter(b / d[0], d / d[0], x)

def comp(x, thr=0.12, ratio=3.0, rel=0.09):
    env = np.abs(signal.hilbert(x)); b = np.exp(-1 / (SR * rel))
    env = np.maximum(signal.lfilter([1 - b], [1, -b], env), 1e-5)
    g = np.where(env > thr, (env / thr) ** (1 / ratio - 1), 1.0)
    return x * g

def character(x, who):
    x = signal.sosfilt(signal.butter(3, 65, 'hp', fs=SR, output='sos'), x)
    t = np.arange(len(x)) / SR
    if who == 'rhex':
        x = eq(eq(x, 130, 4), 2800, 2.5)
        x = x + .10 * np.tanh(6 * signal.sosfilt(signal.butter(2, [90, 900], 'bp', fs=SR, output='sos'), x))
    elif who == 'torr':                        # gravel: rough amplitude modulation and drive
        rng = np.random.default_rng(3); n = signal.lfilter([.02], [1, -.98], rng.normal(size=len(x)))
        rough = 1 + .42 * np.sign(np.sin(2 * np.pi * (36 * t + 1.5 * np.cumsum(n) / SR * 60))) * np.minimum(1, np.abs(x) * 10)
        low = signal.sosfilt(signal.butter(3, 1400, 'lp', fs=SR, output='sos'), x * rough)
        x = eq(.62 * x + .55 * np.tanh(4.2 * low) * .42, 110, 5); x = eq(x, 2300, 3.5)
    elif who == 'vex':                         # cold edge with a trace of wing buzz
        bz = .5 + .5 * signal.sawtooth(2 * np.pi * 148 * t)
        hi = signal.sosfilt(signal.butter(2, 1700, 'hp', fs=SR, output='sos'), x)
        x = eq(eq(x, 250, -3), 3400, 4.5) + .20 * hi * bz
        d = int(.0042 * SR); y = x.copy(); y[d:] += .26 * x[:-d]; x = y
    elif who == 'aurelia':
        x = eq(eq(x, 220, 1.5), 4200, 2.5)
    elif who == 'scout':
        x = eq(x, 1800, 2.5)
    elif who == 'narrator':
        x = eq(eq(x, 120, 3.5), 3200, 1.5)
    x = comp(x)
    return x / np.max(np.abs(x)) * .89

def main():
    model, voices, out = sys.argv[1:4]; only = sys.argv[4:]
    os.makedirs(out, exist_ok=True); k = Kokoro(model, voices)
    meta = {}
    mp = os.path.join(out, 'lines.json')
    if os.path.exists(mp): meta = json.load(open(mp))
    for lid, (who, text, speed) in LINES.items():
        if only and lid not in only: continue
        blend, semi, lang = CAST[who]
        style = sum(w * k.get_voice_style(v) for v, w in blend.items()).astype('f4')
        r = 2 ** (semi / 12)
        s, sr = k.create(text, voice=style, speed=min(2.0, speed / r), lang=lang)
        # resample by the pitch ratio: speed was pre-corrected so duration is as directed
        n = int(len(s) / sr * SR / r); x = signal.resample_poly(s, 2, 1)
        x = np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x)
        e = np.convolve(np.abs(x), np.ones(480) / 480, 'same'); on = np.where(e > .012 * e.max() + 1e-4)[0]
        x = x[max(0, on[0] - 960):on[-1] + 3400]
        f = np.ones(len(x)); f[:300] = np.linspace(0, 1, 300); f[-1800:] = np.linspace(1, 0, 1800)
        x = character(x * f, who)
        sf.write(f'{out}/{lid}.wav', x.astype('f4'), SR, subtype='FLOAT')
        # mouth: 60 fps opening (low band energy) and width (high/low balance)
        lo = signal.sosfiltfilt(signal.butter(2, [200, 1100], 'bp', fs=SR, output='sos'), x)
        hi = signal.sosfiltfilt(signal.butter(2, [1800, 5000], 'bp', fs=SR, output='sos'), x)
        nf = int(np.ceil(len(x) / 800)); rm = lambda y: np.sqrt(np.array([np.mean(y[i*800:(i+1)*800]**2) for i in range(nf)]) + 1e-9)
        a, b = rm(lo), rm(hi)
        op = np.clip(a / np.percentile(a, 92), 0, 1.15) ** .75; wd = np.clip(b / (a + b * 1.5 + 1e-4) * 1.5, 0, 1)
        op = signal.savgol_filter(np.pad(op, 4, mode='edge'), 5, 2)[4:-4]
        meta[lid] = dict(who=who, text=text, dur=len(x) / SR, open=[round(float(v), 3) for v in np.clip(op, 0, 1.1)], wide=[round(float(v), 3) for v in wd])
        f0 = signal.find_peaks(np.correlate(x[len(x)//3:len(x)//3+9600], x[len(x)//3:len(x)//3+9600], 'full')[9600:9600+900][110:])[0]
        print(f"{lid} {who:9s} {len(x)/SR:5.2f}s  rms {np.sqrt(np.mean(x**2)):.3f}", flush=True)
    json.dump(meta, open(mp, 'w'))

if __name__ == '__main__': main()
