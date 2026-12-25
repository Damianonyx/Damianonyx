#!/usr/bin/env python3
"""Builds dist/christmas/audio/joy.mp3: score + effects, reverb, mix, limiter.
Needs: fluidsynth, a General MIDI SoundFont (musescore-general-soundfont), ffmpeg, numpy, scipy."""
import os, subprocess, sys
import numpy as np
from scipy.io import wavfile
from scipy.ndimage import maximum_filter1d, uniform_filter1d
from scipy.signal import butter, sosfilt
import score, sfx
SR, N = sfx.SR, sfx.N
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(HERE, '../../dist/christmas/audio/joy.mp3')
work = sys.argv[1] if len(sys.argv) > 1 else '/tmp/christmas-audio'

def load(p):
    r, x = wavfile.read(p); assert r == SR; x = x.astype(np.float64); y = np.zeros((N, 2)); y[:min(N, len(x))] = x[:N]; return y
def hp(x, f): return sosfilt(butter(2, f, 'high', fs=SR, output='sos'), x, axis=0)
def rms(x): return 20 * np.log10(np.sqrt((x ** 2).mean()) + 1e-9)
def limit(x, ceil=.84, look=.004, rel=.09):  # look-ahead peak limiter
    k = int(look * SR); p = maximum_filter1d(np.abs(x).max(1), 2 * k + 1); g = np.minimum(1, ceil / np.maximum(p, 1e-9)); a = np.exp(-1 / (rel * SR)); out = np.empty_like(g); s = 1.0
    for i, v in enumerate(g): s = v if v < s else 1 - (1 - s) * a if 1 - (1 - s) * a < v else v; out[i] = s
    return x * uniform_filter1d(out, k)[:, None]

if __name__ == '__main__':
    os.makedirs(work, exist_ok=True); st = os.path.join(work, 'stems')
    if '--keep' not in sys.argv or not os.path.exists(st + '/perc.wav'): score.render(st)
    G = dict(strings=(1.0, .34), winds=(.95, .30), brass=(.72, .36), choir=(1.35, .50), perc=(.95, .34)); stems = {k: load(f'{st}/{k}.wav') for k in G}
    dry = sum(stems[k] * g for k, (g, _) in G.items()); wet = sfx.room(sum(stems[k] * g * w for k, (g, w) in G.items()), 2.3, 6200, 3)
    music = hp(dry + wet, 32); fx, parts = sfx.build(); fx = hp(fx, 28)
    music *= 10 ** ((-17.5 - rms(music)) / 20)
    # the band leans back a little for the jokes
    t = np.arange(N) / SR; duck = np.ones(N)
    for a, b, d in ((18.7, 20.1, .74), (20.9, 21.7, .86), (24.2, 24.75, .82), (28.6, 29.9, .84)): duck -= (1 - d) * np.clip((t - a + .15) / .15, 0, 1) * np.clip((b + .3 - t) / .3, 0, 1)
    mix = music * duck[:, None] + fx * .60
    fade = np.clip(t / .05, 0, 1) * np.clip((45 - t) / .75, 0, 1) ** .8; mix *= fade[:, None]
    mix = limit(np.tanh(mix * .92 * .8) / .8)
    wav = os.path.join(work, 'joy.wav'); wavfile.write(wav, SR, mix.astype(np.float32)); os.makedirs(os.path.dirname(OUT), exist_ok=True)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', wav, '-c:a', 'libmp3lame', '-b:a', '224k', '-metadata', 'title=Joy to the World', OUT], check=True)
    np.savez(os.path.join(work, 'parts.npz'), music=(music * duck[:, None])[::4].astype(np.float32), fx=(fx * .6)[::4].astype(np.float32))
    for k, v in stems.items(): print(f'{k:8s} {rms(v * G[k][0]):6.1f} dB rms')
    print('music', round(rms(music), 1), ' fx', round(rms(fx * .6), 1), ' mix', round(rms(mix), 1), ' peak', round(np.abs(mix).max(), 3), OUT)
