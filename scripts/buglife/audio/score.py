"""Original orchestral score for BUG LIFE. Composed as data in absolute film time, played by FluidSynth
(MuseScore General soundfont, MIT licence) one stem at a time, plus synthesised drums, booms and risers.

usage: python score.py <out_dir>      writes strings/brass/winds/choir/perc/deep .wav, 48 kHz stereo, 184 s
"""
import sys, os, subprocess, numpy as np, mido, soundfile as sf
from scipy import signal
SR = 48000; LEN = 184.; SF = os.environ.get('BL_SF', '/usr/share/sounds/sf3/MuseScore_General_Full.sf3')
R = np.random.default_rng(8)
#          stem, bank, program, pan(0-127)
INST = dict(
 vf=('strings', 20, 48, 46), v2f=('strings', 25, 48, 56), vaf=('strings', 30, 48, 70), cef=('strings', 40, 48, 80), bsf=('strings', 50, 48, 88),
 vs=('strings', 20, 49, 46), v2s=('strings', 25, 49, 56), vas=('strings', 30, 49, 70), ces=('strings', 40, 49, 80), bss=('strings', 50, 49, 88),
 vt=('trem', 20, 44, 46), v2t=('trem', 25, 44, 56), vat=('trem', 30, 44, 72), cet=('trem', 40, 44, 80), bst=('trem', 50, 44, 88), pz=('trem', 20, 45, 50), pzc=('trem', 40, 45, 80), pzb=('trem', 50, 45, 88), vcs=('trem', 0, 42, 70), vns=('trem', 0, 40, 54), harp=('trem', 0, 46, 36),
 hn=('brass', 0, 60, 48), hn2=('brass', 0, 60, 40), tp=('brass', 0, 56, 76), tb=('brass', 0, 57, 84), tu=('brass', 0, 58, 80), br=('brass', 0, 61, 66),
 fl=('winds', 0, 73, 58), pic=('winds', 0, 72, 60), ob=('winds', 0, 68, 66), cl=('winds', 0, 71, 54), bn=('winds', 0, 70, 70), eh=('winds', 0, 69, 68), cel=('winds', 0, 8, 44), glk=('winds', 0, 9, 40), bell=('winds', 0, 14, 64), mar=('winds', 0, 12, 74), xy=('winds', 0, 13, 72), 
 ch=('choir', 0, 52, 64), oo=('choir', 0, 53, 64), chl=('choir', 0, 52, 78), chh=('choir', 0, 52, 50),
 timp=('perc', 0, 47, 64), kit=('perc', 128, 48, 64), snr=('perc', 128, 56, 60), tk=('perc', 0, 116, 60), bd=('perc', 8, 116, 64))
NOTES, CC = [], []
def n(i, t, d, p, v=80, h=.006):
    for q in (p if isinstance(p, (list, tuple)) else [p]): NOTES.append((i, max(0, t+R.normal(0, h)), d, int(q), int(np.clip(v+R.normal(0, 3), 8, 127))))
def dyn(i, pts):
    """expression curve: [(t, 0..127), ...]"""
    for a in (i if isinstance(i, (list, tuple)) else [i]):
        for (t0, v0), (t1, v1) in zip(pts, pts[1:]):
            for u in np.linspace(0, 1, max(2, int((t1-t0)/.06))): CC.append((a, t0+(t1-t0)*u, v0+(v1-v0)*u))
def bend(i, pts): 
    for (t0, v0), (t1, v1) in zip(pts, pts[1:]):
        for u in np.linspace(0, 1, max(2, int((t1-t0)/.03))): CC.append((i, t0+(t1-t0)*u, ('b', v0+(v1-v0)*u)))
P = {k: v for k, v in zip(('C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'), range(12))}; P['F#'] = 6; P['C#'] = 1
def m(s): return P[s[:-1]]+12*(int(s[-1])+1)       # 'D4' -> 62
def tri(c):                                       # 'Dm', 'Bb', 'A7' ... -> root, pitch classes
    r = c.rstrip('m7dimsus459/aj'); k = c[len(r):]; r = P[r]; t = {'': (0, 4, 7), 'm': (0, 3, 7), '7': (0, 4, 7, 10), 'm7': (0, 3, 7, 10), 'dim': (0, 3, 6), 'sus4': (0, 5, 7), 'maj7': (0, 4, 7, 11), '5': (0, 7, 7)}[k]; return r, [(r+x) % 12 for x in t]
def near(pcs, lo, hi): return [p for p in range(lo, hi+1) if p % 12 in pcs]
def pad(t, d, c, v=60, hi=True, slow=True, low=True):
    r, pc = tri(c); s = 's' if slow else 'f'
    if low: n('bs'+s, t, d*1.02, near([r], 28, 40)[0], v); n('ce'+s, t, d*1.02, [near([r], 38, 50)[0], near([pc[2]], 43, 56)[0]], v)
    n('va'+s, t, d*1.02, near(pc, 55, 66)[:2], v-4)
    if hi: q = near(pc, 65, 80); n('v2'+s, t, d*1.02, q[:2], v-2); n('v'+s, t, d*1.02, q[2:4], v)
def ost(t, d, bt, c, v=76, pat=(1, 0, .55, 0, .8, 0, .55, .4), div=4, ins=('cef', 'vaf'), octv=0):
    """driving short-note figure: div notes per beat, chord tones rock around the root"""
    r, pc = tri(c); lo = near([r], 38, 50)[0]+12*octv; f = pc[2]; fi = near([f], lo, lo+12)[0]; th = near([pc[1]], lo, lo+12)[0]; fig = [lo, lo+12, fi, lo+12, th+12 if th < lo+6 else th, lo+12, fi, lo+12]; k = int(round(d/bt*div))
    for i in range(k):
        a = pat[i % len(pat)]
        for j, x in enumerate(ins): n(x, t+i*bt/div, bt/div*.72, fig[i % 8]+(12 if x[:2] in ('va', 'v2') else 24 if x == 'vf' else 0), v*(.62+.38*a)-j*4)
def bass(t, d, bt, c, v=84, rh=(0, 1.5, 2, 3), ins=('bsf', 'cef')):
    r, _ = tri(c); lo = near([r], 28, 40)[0]
    for b0 in np.arange(0, d/bt-1e-6, 4):
        for b in rh:
            if (b0+b)*bt < d-1e-6: 
                for x in ins: n(x, t+(b0+b)*bt, bt*.42, lo+(12 if x[:2] == 'ce' else 0), v)
def mel(ins, t, bt, seq, v=88, oc=0, leg=.98, swell=6):
    """melody in beats: 'D4:1.5 A4:.5 -:1'"""
    x = t; tot = sum(float(q.split(':')[1]) for q in seq.split())
    for q in seq.split():
        p, b = q.split(':'); b = float(b)
        if p != '-':
            for k in (ins if isinstance(ins, (list, tuple)) else [ins]):
                k, o = k if isinstance(k, tuple) else (k, 0); n(k, x, b*bt*leg, m(p)+12*(oc+o), v+swell*np.sin(np.pi*(x-t)/(tot*bt)))
        x += b*bt
    return x
def stab(t, c, v=108, d=.28, hi=True, lowonly=False):
    r, pc = tri(c); n('tu', t, d, near([r], 26, 38)[0], v); n('tb', t, d, [near([r], 38, 50)[0], near([pc[2]], 43, 55)[0]], v)
    if not lowonly: n('hn', t, d, near(pc, 50, 64)[:3], v-4)
    if hi and not lowonly: n('tp', t, d, near(pc, 62, 76)[:3], v-6)
def fall(t0, t1, v0=20, v1=110, p=(49,)):         # suspended cymbal roll into a downbeat
    for x in np.arange(t0, t1, .055): n('kit', x, .3, 57 if len(p) == 1 else p[0], v0+(v1-v0)*((x-t0)/(t1-t0))**1.6, .004)
def crash(t, v=112): n('kit', t, 3, 49, v); n('kit', t, 3, 57, v-14)
def troll(t0, t1, p, v0=30, v1=110):
    for x in np.arange(t0, t1, .062): n('timp', x, .2, p, v0+(v1-v0)*((x-t0)/(t1-t0))**1.4, .004)
def snare(t, d, bt, v=70, pat='x..xx.x.x.xxx.x.'):
    for i in range(int(round(d/bt*4))):
        c = pat[i % len(pat)]
        if c != '.': n('snr', t+i*bt/4, .1, 38, v*(1.12 if c == 'X' else .82))
DR = []                                           # synthesised drums: (time, kind, gain, pan)
def drum(t, k='taiko', g=1., pan=0.): DR.append((t+R.normal(0, .003), k, g, pan))
def taikos(t, d, bt, g=.8, pat='X..x..X.x.X.xxx.'):
    for i in range(int(round(d/bt*4))):
        c = pat[i % len(pat)]
        if c != '.': drum(t+i*bt/4, 'taiko' if c == 'X' else 'tom', g*(1 if c == 'X' else .62), .35*np.sin(i*1.7))

LEG = ("D4:1 D4:.5 E4:.5 F4:1 A4:1 G4:1.5 F4:.5 E4:2 D4:1 F4:.5 G4:.5 A4:1 C5:1 Bb4:1.5 A4:.5 A4:2", "D5:1.5 C5:.5 Bb4:1 A4:1 G4:1.5 A4:.5 Bb4:1 G4:1 A4:1.5 G4:.5 F4:1 E4:1 D4:4")
LEGH = (('Dm', 'C', 'Dm', 'A'), ('Bb', 'Gm', 'A', 'Dm'))
VIC = ("D4:1 D4:.5 E4:.5 F#4:1 A4:1 G4:1.5 F#4:.5 E4:2 D4:1 F#4:.5 G4:.5 A4:1 C#5:1 B4:1.5 A4:.5 A4:2", "D5:1.5 C#5:.5 B4:1 A4:1 G4:1.5 A4:.5 B4:1 G4:1 A4:1.5 G4:.5 F#4:1 E4:1 D4:4")
VICH = (('D', 'A', 'D', 'A'), ('G', 'Em', 'A', 'D'))
QUE = ("F4:1.5 Bb4:.5 D5:2 C5:1 Bb4:.5 C5:.5 F4:2 G4:1.5 C5:.5 Eb5:1 D5:1 C5:4", "D5:1.5 F5:.5 F5:2 Eb5:1 D5:.5 C5:.5 Bb4:2 C5:1.5 D5:.5 Eb5:1 A4:1 Bb4:4")
QUEH = (('Bb', 'F', 'Cm', 'F'), ('Bb', 'Eb', 'F', 'Bb'))
def full(t, bt, th, hm, v=92, bars=4, lead=(('hn', 0), ('tb', -1)), top=(('vs', 1),), drums=True, choir=False, osti=True, g=.85):
    s = th.split(); beats = 0; cut = []
    for q in s:
        if beats >= bars*4: break
        cut.append(q); beats += float(q.split(':')[1])
    mel(list(lead), t, bt, ' '.join(cut), v+8); mel(list(top), t, bt, ' '.join(cut), v-4)
    for i, c in enumerate(hm[:bars]):
        a = t+i*4*bt; pad(a, 4*bt, c, v-24, hi=False)
        if osti: ost(a, 4*bt, bt, c, v-14, ins=('cef', 'vaf', 'v2f'))
        bass(a, 4*bt, bt, c, v-4); r, pc = tri(c); n('tu', a, 2*bt*.95, near([r], 26, 38)[0], v-8); n('tu', a+2*bt, 2*bt*.95, near([r], 26, 38)[0], v-12); n('timp', a, .5, near([r], 38, 50)[0], v+4)
        if choir: n('ch', a, 4*bt, near(pc, 60, 74)[:4], v-14); n('chl', a, 4*bt, near(pc, 46, 57)[:2], v-16)
        if drums: taikos(a, 4*bt, bt, g); snare(a, 4*bt, bt, v-26)

def compose():
    b = .4                                         # 150 bpm: the film's battle pulse
    # ---- 0-15 invasion
    n('bss', 0, 5, [26+12, 38], 78); n('cet', 0, 3.3, [50, 51], 70); n('vat', .8, 2.5, [62, 63], 62); n('v2t', 1.6, 1.7, [69, 75], 62); n('vt', 2.2, 1.1, [74, 80, 81], 66); dyn(('cet', 'vat', 'v2t', 'vt'), [(0, 45), (3.1, 122), (3.25, 122)]); n('chl', 0, 3.2, [38, 45], 70); n('ch', 1.2, 2, [62, 63, 69], 60); dyn(('ch', 'chl'), [(0, 30), (3.1, 115)])
    ost(0, 3.2, b, 'D5', 70, ins=('cef', 'bsf')); [drum(x, 'taiko', g) for x, g in ((0, 1.), (.8, .5), (1.2, .6), (1.6, .9), (2.2, .6), (2.4, .7), (2.8, .8), (3., .6))]; mel(('tb', 'tu'), .8, b, "D3:1 Eb3:.5 D3:.5 Ab3:2 G3:.5 Ab3:.5 F#3:1.4", 92, 0)
    for i, p in enumerate((65, 69, 72, 77, 81, 84, 89, 84, 81, 77)): n('harp', 3.22+i*.09, 1.2, p, 70)
    n('cel', 3.3, .5, 89, 62); n('cel', 3.7, .5, 93, 58); mel(('fl',), 3.3, .3, "C5:1 F5:1 A5:1.5 G5:.5", 74); pad(3.22, 1.4, 'F', 44); n('tb', 4.35, .7, [38, 44], 70); n('tu', 4.35, .7, 26, 80); dyn(('tb', 'tu'), [(4.35, 30), (5., 127), (9, 120)]); n('bst', 4.3, .75, [26+12, 32], 80); troll(4.4, 4.98, 38)
    stab(5., 'Dm', 118, .5); crash(5.); drum(5., 'boom', 1.2); fall(4.5, 5.)
    ost(5., 2.1, b, 'Dm', 92, ins=('cef', 'vaf', 'v2f')); taikos(5., 2., b, 1.); [stab(5+x, 'Dm' if i % 2 else 'Eb', 100, .16) for i, x in enumerate((.6, .8, 1.4, 1.6, 1.8))]; n('vt', 5, 2, [86, 87], 84); mel(('xy', 'pic'), 5., b/2, "A5:1 Ab5:1 D6:1 A5:1 Eb6:1 D6:1 A5:1 Ab5:1 D6:1", 70)
    n('bst', 7., 2.7, [38, 26+12], 66); n('cet', 7., 2.7, [44, 45], 56); drum(7., 'boom', .7); mel(('tb', 'tu', 'bn'), 9.0, .22, "D3:1 Ab2:1 G2:1.5", 96, 0); drum(9.6, 'taiko', .9)
    pad(9.72, 2.9, 'Bb', 62); mel((('hn', 0),), 9.72, b, "F4:1.5 Bb4:.5 D5:2 C5:1 Bb4:.5 C5:.5 F4:1", 76); troll(11.8, 12.58, 41)
    stab(12.6, 'Bb', 112, .4); crash(12.6); full(12.6, b, QUE[1], ('Bb', 'Eb'), 98, 1, lead=(('hn', 0), ('tp', 0)), choir=True, g=1.); mel((('hn', 0), ('tp', 0), ('vs', 1)), 14.2, b, "Eb5:1 D5:1", 104); ost(14.2, .8, b, 'Eb', 88); taikos(14.2, .8, b, 1.); drum(14.98, 'boom', .6); crash(14.98, 80)
    # ---- 15-35 warning: the city beneath the roots
    B = .6
    for i, c in enumerate(('Dm', 'Gm', 'Dm')):
        t = 15+i*2.4; d = min(2.4, 21.4-t); r, pc = tri(c)
        for j in range(int(d/(B/2)+.01)): n('pzc', t+j*B/2, .3, near(pc, 40, 58)[(j*2) % 5], 88 if j % 4 == 0 else 66); n('pz', t+j*B/2+.0, .2, near(pc, 62, 80)[(j*3) % 5], 56 if j % 2 else 70); (n('mar', t+j*B/2, .2, near(pc, 50, 66)[(j*3+1) % 4], 54))
        for j in range(int(d/B+.01)): n('pzb', t+j*B, .4, near([r], 28, 40)[0]+(7 if j % 2 else 0), 92); drum(t+j*B, 'tom', .34, .2 if j % 2 else -.2)
        n('vas', t, d, near(pc, 55, 66)[:2], 46)
    mel(('bn', 'cl'), 15.3, B, "D3:.5 F3:.5 A3:1 G3:.75 F3:.25 E3:1 D3:.5 F3:.5 G3:.5 Bb3:.5 A3:1.5", 82, 0); n('vt', 18.6, 2.9, [81, 82], 50); n('cet', 18.6, 2.9, [38, 39], 60); dyn(('vt', 'cet'), [(18.6, 40), (21.3, 108), (21.6, 40)]); drum(21.55, 'boom', .7)
    n('bss', 21.6, 7.6, [26+12], 62); n('ces', 21.6, 4.8, [45], 50); mel(('vcs',), 21.7, .62, "D3:1.5 A3:.5 G3:2", 78); n('oo', 24, 2.4, [57, 60], 40); n('vt', 24.1, 2.1, [77, 76], 42); n('ces', 26.4, 2.8, [46, 53], 54); n('vas', 26.4, 2.8, [62, 65], 48); mel(('hn',), 27.2, .55, "D4:1 F4:.5 G4:.5 A4:2", 62); drum(28.62, 'taiko', .8); drum(29.05, 'taiko', 1.); troll(28.7, 29.38, 38, 20, 100)
    q = 5.6/12
    for i, c in enumerate(LEGH[0][:3]):
        a = 29.4+i*4*q; ost(a, 4*q, q, c, 78+5*i, ins=('cef', 'vaf') if i < 1 else ('cef', 'vaf', 'v2f')); bass(a, 4*q, q, c, 88); taikos(a, 4*q, q, .62+.16*i, 'X...x.x.X..xx.x.'); snare(a, 4*q, q, 54+10*i); n('timp', a, .5, near([tri(c)[0]], 38, 50)[0], 90)
        for k in range(4): n('kit', a+(k+.5)*q, .2, 80, 60)
    mel((('hn', 0),), 29.4, q, "D4:1 D4:.5 E4:.5 F4:1 A4:1 G4:1.5 F4:.5 E4:2 D4:1 F4:.5 G4:.5 A4:1 C5:1", 90); mel((('tb', -1), ('vs', 1)), 32.0, q, "-:.43 G4:1 F4:.5 E4:2 D4:1 F4:.5 G4:.5 A4:1 C5:.8", 92); fall(34.2, 34.98)
    # ---- 35-55 the Earth Kingdom
    drum(35., 'boom', 1.); n('bell', 35., 4, 48, 80); n('chl', 35, 3.2, [36, 43], 78); n('oo', 35, 3.2, [48, 55, 60], 62); n('bss', 35, 6.5, [36], 80); n('ces', 35, 6.5, [43, 48], 64); mel((('bn', 0), ('tu', -1), ('bss', -1)), 35.2, .75, "C3:2 Db3:1 C3:1 G2:2 Bb2:1 Ab2:1", 88); n('tb', 36.3, 2.6, [48, 55, 60], 74); n('hn', 36.3, 2.6, [60, 64, 67], 78); dyn(('tb', 'hn'), [(36.3, 40), (38, 120), (38.9, 60), (41.6, 100)]); n('ch', 36.3, 2.8, [60, 64, 67, 72], 74); crash(36.35, 84)
    for i in range(8): drum(35.+i*.75, 'tom', .5, .3 if i % 2 else -.3); drum(35.375+i*.75, 'tom', .28)
    for i in range(16): n('xy', 39.2+i*.15, .1, (60, 61, 67, 60, 68, 67, 61, 60)[i % 8]-12, 70); n('mar', 39.2+i*.15, .1, (48, 49, 55, 48)[i % 4], 74); n('pzc', 39.2+i*.15, .1, (48, 43)[i % 2], 60)
    n('chl', 41.6, 5.4, [36, 43], 62); n('bss', 41.6, 5.4, [36], 66); n('cet', 41.6, 5.4, [48, 49], 40); mel((('bn', 0),), 46.3, .22, "C3:1 Db3:1 C3:1", 80); drum(45.45, 'taiko', .9)
    n('vt', 47., 3.2, [83, 84, 90], 48); n('bst', 47., 3.2, [36, 37], 66); dyn(('vt', 'bst'), [(47, 34), (50.1, 124)]); [drum(47+x, 'heart', .8) for x in (0, .22, .9, 1.12, 1.8, 2.02, 2.5, 2.68)]; n('v2t', 48.4, 1.8, [78, 79], 50); troll(49.2, 50.16, 36, 20, 118)
    drum(50.22, 'boom', 1.5); drum(50.9, 'boom', 1.); crash(50.22); stab(50.22, 'C', 120, .9, lowonly=True); n('tb', 50.22, 1.3, [36, 42, 49], 116); n('bst', 50.3, 2.6, [36, 37, 42], 96); n('vt', 50.3, 2.5, [84, 85, 90, 91], 84); ost(50.6, 2.4, b, 'Cm', 90); taikos(50.6, 2.4, b, .95); n('ch', 50.6, 2.4, [60, 61, 66, 67], 80); mel(('vf', 'v2f'), 51., .1, ' '.join(f'{x}:1' for x in ('C6', 'B5', 'Bb5', 'A5', 'Ab5', 'G5', 'Gb5', 'F5', 'E5', 'Eb5', 'D5', 'Db5', 'C5', 'B4', 'Bb4', 'A4', 'Ab4', 'G4', 'Gb4', 'F4')), 84)
    n('oo', 53, 2, [48, 54, 55], 60); n('vt', 53, 2, [78, 84, 85], 54); n('bss', 53, 2, [36], 70); [drum(53.05+i*.5, 'heart', .9) for i in range(4)]; dyn(('vt', 'oo'), [(53, 40), (54.95, 127), (55.1, 110)]); fall(54.1, 54.98); troll(54.2, 54.98, 45)
    # ---- 55-85 the great battle
    crash(55.); drum(55., 'boom', 1.1); full(55, b, LEG[0], LEGH[0], 100, 4, g=1.); full(61.4, b, "D5:1.5 C5:.5 Bb4:1 A4:1", ('Bb',), 104, 1, lead=(('hn', 0), ('tp', 0), ('tb', -1)), g=1.1); crash(60.06); drum(60.06, 'boom', 1.1); crash(61.4, 90)
    for i, c in enumerate(('Dm', 'Bb', 'Gm', 'A', 'Dm')):
        t = 63+i*1.6; d = min(1.6, 69.98-t); 
        if d <= 0: continue
        ost(t, d, b, c, 88, ins=('cef', 'vaf', 'v2f')); bass(t, d, b, c, 92); taikos(t, d, b, .85, 'X.x.X..xX.x.xXx.'); n('timp', t, .4, near([tri(c)[0]], 38, 50)[0], 100)
    mel((('hn', 0),), 63., b, "D4:.5 F4:.5 A4:1 D5:1 C5:.5 A4:.5 Bb4:1 A4:.5 G4:.5 F4:2 G4:1 Bb4:.5 A4:.5 G4:1 D5:1 C#5:2 A4:2", 94); mel((('vf', 1), ('v2f', 0)), 63., b, "A4:.5 D5:.5 F5:.5 E5:.5 D5:1 F5:1 F5:.5 D5:.5 Bb4:.5 D5:.5 F5:2 G5:.5 F5:.5 D5:.5 Bb4:.5 G5:2 E5:1 C#5:1 E5:2", 88)
    for x in (67.72, 67.97, 68.14): stab(x, 'Dm', 112, .2); drum(x, 'taiko', 1.1)
    n('vt', 68.3, 1.7, [81, 86], 74); fall(69., 70.); drum(70.02, 'boom', 1.5); crash(70.02, 120); stab(70.02, 'D5', 120, 1.); drum(70.4, 'boom', .9); drum(70.9, 'boom', .8); n('ch', 70.05, 2.4, [62, 69, 74, 77], 92); n('chl', 70.05, 2.4, [38, 50], 92); n('bss', 70.05, 2.5, [38], 90); n('ces', 70.05, 2.5, [45, 50], 86); mel((('hn', 0), ('tb', -1), ('vs', 1)), 70.4, .5, "D5:1.5 C5:.5 Bb4:1 A4:1", 100)
    taikos(72.6, 2.3, b, .55, 'X...x...X...x.x.'); n('bst', 72.6, 2.3, [38, 45], 64); n('vat', 72.6, 2.3, [62], 48); stab(74.12, 'Dm', 118, .5); drum(74.12, 'boom', 1.); stab(74.5, 'Dm', 100, .16); stab(74.7, 'Dm', 104, .16); stab(74.9, 'A', 110, .5); crash(74.12, 90); ost(74.9, .9, b, 'Dm', 90)
    for i, c in enumerate(('Dm', 'Eb', 'Dm', 'Gm')):
        t = 75.8+i*1.3; ost(t, 1.3, .325, c, 86, pat=(1, 0, 0, .8, 0, 0, .9, 0), ins=('cef', 'vaf')); taikos(t, 1.3, .325, .8, 'X..X..X.X..X.xx.'); bass(t, 1.3, .325, c, 94, (0, .75, 1.5, 2.5, 3.25)); stab(t+.65, c, 92, .14, hi=False)
    n('vt', 75.8, 5.2, [80, 81], 62); dyn('vt', [(75.8, 60), (81, 118)]); mel(('tp',), 77., .325, "Ab4:.5 A4:.5 D5:1 Ab4:.5 A4:.5 Eb5:2 D5:1 A4:1", 88)
    for i, c in enumerate(('Dm', 'C', 'Bb', 'A')): t = 81+i; pad(t, 1.02, c, 84); n('ch', t, 1., near(tri(c)[1], 62, 78)[:4], 84); n('chl', t, 1., near([tri(c)[0]], 38, 50)[0], 88); ost(t, 1., .333, c, 70); drum(t, 'taiko', .9); drum(t+.5, 'taiko', .5); n('tu', t, .9, near([tri(c)[0]], 26, 38)[0], 90)
    mel((('vs', 1), ('hn', 0)), 81., 1., "A4:.5 F4:.5 G4:.5 E4:.5 F4:.5 D4:.5 E4:1", 96); fall(84.2, 84.95)
    # ---- 85-110 death from above
    drum(85.05, 'boom', .9); n('bss', 85.35, 3.1, [38], 60); n('vs', 85.8, 2.6, [93, 94], 34); n('bst', 86.4, 2., [38, 39], 60); n('chl', 86.4, 2., [38, 44], 60); n('v2t', 87., 1.4, [74, 75, 80], 56); dyn(('bst', 'chl', 'v2t'), [(85.4, 16), (88.3, 124)]); [drum(85.9+i*.62, 'heart', .8) for i in range(4)]; fall(87.5, 88.35)
    drum(88.4, 'boom', 1.4); crash(88.4, 104)
    for i in range(4): t = 88.4+i*.75; stab(t, 'Dm' if i % 2 == 0 else 'Eb', 112, .5, hi=False); drum(t, 'taiko', 1.1); drum(t+.375, 'tom', .6)
    n('vt', 88.4, 3., [86, 87, 92, 93], 88); bend('vt', [(88.4, 0), (89.9, 1.8), (91.3, -1.8), (91.4, 0)]); n('ch', 88.4, 3., [62, 63, 68, 69], 88); ost(88.4, 3., .375, 'Dm', 88, ins=('cef', 'vaf', 'v2f'))
    for i, c in enumerate(('Dm', 'Eb', 'E', 'F')): t = 91.4+i*.74; ost(t, .74, .37, c, 88+4*i, ins=('cef', 'vaf', 'v2f', 'vf')); taikos(t, .74, .37, .8+.1*i, 'X.xxX.xx'); bass(t, .74, .37, c, 92, (0, 1))
    mel((('tp', 0), ('hn', 0)), 91.4, .37, "D4:1 Eb4:1 Ab4:2 E4:1 F4:1 Bb4:2", 96); fall(93.4, 94.36, 30, 122); drum(94.38, 'boom', 1.5); crash(94.38, 120); stab(94.38, 'D5', 120, .5)
    n('bst', 95, 3.4, [38, 44], 60); n('cet', 95, 3.4, [50, 56], 46); n('chl', 95, 3.4, [38, 44], 56); mel((('tb', 0), ('tu', -1)), 98.05, .12, "D3:.5 Eb3:.5 Ab3:2", 96)
    fall(97.9, 98.38); crash(98.4, 112); drum(98.4, 'boom', 1.); b2 = .4; full(98.4, b2, QUE[0], QUEH[0], 98, 1, lead=(('hn', 0), ('tp', 0)), top=(('vs', 1), ('v2s', 0)), choir=True, g=.8); full(100., b2, "C5:1 Bb4:.5 C5:.5 F4:.5", ('F',), 94, 1, lead=(('hn', 0), ('tp', 0)), choir=True, g=.7)
    pad(101.3, 1.7, 'Cm', 54); n('oo', 101.3, 1.7, [60, 63, 67], 50); troll(102.3, 103.16, 41, 20, 118); fall(102.4, 103.18); mel(('hn',), 102.5, .3, "F4:1 G4:.6 A4:.6", 88)
    for i, c in enumerate(('Gm', 'Eb', 'Cm', 'D', 'Gm')): t = 103.2+i*1.6; d = min(1.6, 110-t); ost(t, d, b, c, 90, ins=('cef', 'vaf', 'v2f', 'vf') if i > 1 else ('cef', 'vaf', 'v2f')); bass(t, d, b, c, 94); taikos(t, d, b, .95, 'X.x.X..xX.xxX.xx'); n('timp', t, .4, near([tri(c)[0]], 38, 50)[0], 100); n('tb', t, .8, near(tri(c)[1], 43, 56)[:3], 84)
    mel((('hn', 0), ('vs', 1)), 103.2, b, "G4:1.5 D5:.5 Bb4:1 A4:1 G4:.5 A4:.5 Bb4:1 Eb5:2 Eb5:1.5 D5:.5 C5:1 G4:1 F#4:1 A4:1 D5:2 G5:1", 100); mel((('fl', 1), ('pic', 1)), 104.8, b/4, ' '.join(f'{x}:1' for x in ('G5', 'A5', 'Bb5', 'C6', 'D6', 'C6', 'Bb5', 'A5')*4), 74); crash(103.2); crash(106.4, 90); crash(107., 104); n('ch', 107., 3., [62, 67, 70, 74], 84); fall(109.2, 109.95)
    # ---- 110-135 unlikely alliance
    drum(110., 'boom', .6); 
    for t, d, c in ((110, 2.6, 'Gm'), (112.6, 2.2, 'Eb'), (114.8, 2.3, 'Bb')): pad(t, d, c, 48, hi=t > 111)
    mel(('hn',), 110.1, .5, "D4:1 G4:1", 66); mel(('ob',), 113.1, .3, "Bb4:1", 58); mel(('vcs',), 114.6, .55, "D3:1 F3:.5 G3:.5 A3:1", 66); n('harp', 116.3, 1., [46, 53, 58, 62], 70); [n('pzc', 116.35+i*.16, .14, p, 78) for i, p in enumerate((46, 53, 58, 62))]; fall(116.4, 116.95, 16, 90)
    for i, c in enumerate(('Dm', 'Bb', 'F', 'C')): t = 117+i*1.6; d = min(1.6, 123.5-t); ost(t, d, b, c, 82+3*i, ins=('cef', 'vaf', 'v2f')); bass(t, d, b, c, 90); taikos(t, d, b, .72+.08*i); snare(t, d, b, 58); r, pc = tri(c); n('ces', t, d, near(pc, 45, 57)[:2], 70)
    mel((('vs', 1), ('hn', 0)), 117., b, "A4:1.5 D5:.5 F5:2 F5:1 E5:.5 D5:.5 D5:2 C5:1.5 F5:.5 A5:1 G5:1 G5:2 E5:1", 98); mel((('tp', 0),), 120.2, b, "A4:1.5 C5:.5 F5:1 E5:1 E5:3", 90); crash(117., 96); crash(120.4, 90); fall(122.9, 123.5); drum(123.55, 'boom', .8)
    for i in range(12): t = 123.7+i*.285; n('pzb', t, .2, (38, 38, 41, 38, 36, 38, 44, 43)[i % 8], 88); n('pzc', t+.142, .15, (50, 53, 56, 53)[i % 4], 56); n('kit', t, .1, 37, 40)
    n('cet', 123.6, 3.4, [38, 45], 36); n('vt', 124.8, 1.2, [81, 87], 34); mel(('cl',), 125.95, .19, "D3:1 F3:1 Ab3:1 D4:2", 66); drum(124.95, 'heart', .7); drum(125.2, 'heart', .6)
    for i, c in enumerate(('Dm', 'Gm', 'A')): t = 127+i*1.6; d = min(1.6, 131-t); ost(t, d, b, c, 62+8*i, ins=('vaf', 'cef')); [n('harp', t+j*b/2, .5, near(tri(c)[1], 50, 80)[j % 8], 62) for j in range(int(d/(b/2)))]; taikos(t, d, b, .38+.14*i, 'X.....x.X...x.x.'); n('v2s', t, d, near(tri(c)[1], 64, 76)[:2], 54)
    mel(('hn',), 127.2, b, "D4:1 D4:.5 E4:.5 F4:1 A4:1 G4:1.5 F4:.5 G4:1.5", 72)
    n('bss', 131, 1.4, [36], 66); n('chl', 131, 1.4, [36, 43], 60); mel(('bn',), 131.05, .28, "C3:1.5 Db3:.5 C3:1", 74); n('bst', 131.8, .6, [36, 42], 80); drum(131.75, 'boom', .8); troll(131.8, 132.4, 36, 20, 112); crash(132.45, 100); stab(132.45, 'Dm', 114, .4); full(132.45, .3825, LEG[0], ('Dm', 'C'), 94, 1, g=.95); mel((('hn', 0), ('tb', -1)), 133.98, .3825, "G4:1.5 F4:.5 E4:.6", 98); ost(133.98, 1., .3825, 'C', 86); taikos(133.98, 1., .3825, .9)
    # ---- 135-165 final battle
    crash(135.); drum(135., 'boom', 1.1); full(135, b, LEG[1], LEGH[1], 102, 4, lead=(('hn', 0), ('tp', 0), ('tb', -1)), top=(('vs', 1), ('v2s', 0)), choir=True, g=1.); fall(140.6, 141.38, 20, 116)
    drum(141.4, 'boom', .7); n('vs', 141.4, .62, [86, 93], 40); n('bst', 141.4, .62, [33], 60); drum(142.42, 'taiko', 1.); 
    [drum(142.62+i*.145, 'taiko', .55+.12*i, .3*(-1)**i) for i in range(4)]; troll(142.6, 143.18, 38, 60, 122); fall(142.6, 143.2, 40, 124); drum(143.65, 'boom', 1.4); crash(143.65, 122); stab(143.65, 'F', 118, 1.); mel(('vf', 'v2f', 'vaf'), 143.25, .05, "D4:1 E4:1 F4:1 G4:1 A4:1 C5:1 D5:1 F5:1", 96)
    for t, d, c in ((143.65, 1.2, 'F'), (144.85, 1.1, 'C'), (145.95, 1.1, 'Bb')): n('ch', t, d, near(tri(c)[1], 60, 77)[:5], 104); n('chl', t, d, near(tri(c)[1], 41, 55)[:2], 98); pad(t, d, c, 90); n('tb', t, d*.95, near(tri(c)[1], 43, 56)[:3], 88); n('tu', t, d*.95, near([tri(c)[0]], 26, 38)[0], 92); drum(t, 'taiko', 1.); drum(t+d/2, 'taiko', .6); drum(t+d*.75, 'tom', .6)
    mel((('hn', 0), ('tp', 0), ('vs', 1)), 143.65, .55, "A4:1.5 C5:.5 F5:1 E5:.7 D5:.5 F5:.5 D5:1", 104)
    n('bst', 147, .75, [38, 39], 90); n('vt', 147, .75, [80, 81, 86], 74); [drum(147.08+i*.22, 'taiko', .7+.12*i) for i in range(3)]; drum(147.72, 'boom', 1.3); crash(147.72, 112); mel((('tb', 0), ('tu', -1), ('hn', 0)), 147.74, .28, "D3:.5 Eb3:.5 Ab3:1.2 G3:.4 Ab3:.4 F#3:1.2", 116); taikos(147.74, 1.26, .315, .9)
    bd_ = .3
    for i, c in enumerate(('Dm', 'Eb', 'Dm', 'E')): t = 149+i*.225 if False else 149+i*.6; d = min(.6, 149.95-t); (ost(t, d, bd_, c, 96, ins=('cef', 'vaf', 'v2f')), taikos(t, d, bd_, .95, 'X.xX.xX.')) if d > 0 else None
    n('vs', 149.95, 1., [93, 98], 60); n('oo', 149.95, 1., [62, 69], 66); drum(149.96, 'boom', 1.); drum(150.45, 'heart', 1.); drum(150.75, 'heart', .8); 
    for i, c in enumerate(('Dm', 'Eb', 'Gm', 'A', 'Dm', 'Eb', 'E')): t = 151+i*.46; ost(t, .46, .23*4/4, c, 92+i, div=4, pat=(1, .5, .7, .5), ins=('cef', 'vaf', 'v2f')); drum(t, 'taiko', 1.); drum(t+.23, 'tom', .7, .3); drum(t+.345, 'tom', .6, -.3); stab(t, c, 100+i*2, .13, hi=i > 2)
    n('vt', 152.6, 1.6, [86, 92, 93], 86); n('ch', 152.6, 1.6, [62, 68, 69, 74], 90); fall(153.4, 154.2, 30, 124); drum(154.22, 'boom', 1.6); crash(154.22, 122); stab(154.22, 'D5', 122, .8)
    n('bss', 155., 6.0, [26+12], 58); n('cet', 155., 3.2, [44, 45], 44); n('vs', 156.9, 1.4, [86], 34); drum(158.2, 'heart', .6); n('ces', 158.2, 3., [45], 48); n('vas', 158.6, 2.5, [57, 62], 40); mel(('vcs',), 158.35, .55, "D3:1 A3:1", 58); n('v2t', 160.1, 1.1, [69, 74, 78], 74); n('vat', 160.1, 1.1, [62, 66], 74); n('hn', 160.2, 1., [50, 57, 62], 84); dyn(('v2t', 'vat', 'hn'), [(160.1, 20), (161.18, 126), (161.4, 112)]); troll(160.4, 161.18, 38, 20, 124); fall(160.3, 161.18, 14, 124)
    crash(161.2, 124); drum(161.2, 'boom', 1.5); full(161.2, .37, VIC[1], VICH[1], 108, 1, lead=(('hn', 0), ('tp', 0), ('tb', -1)), top=(('vs', 1), ('v2s', 0)), choir=True, g=1.1); mel((('hn', 0), ('tp', 0), ('tb', -1), ('vs', 1)), 162.68, .37, "G4:1.5 A4:.5 B4:1 C#5:1", 112); pad(162.68, 1.5, 'Em', 90); ost(162.68, .74, .37, 'Em', 92); ost(163.42, .74, .37, 'A', 92); taikos(162.68, 1.2, .37, 1.); n('ch', 162.68, 1.4, [64, 67, 71, 76], 100)
    n('hn', 164.16, 1.4, [57, 62, 66], 84); pad(164.16, 1.5, 'D', 66); n('ch', 164.16, 1.4, [62, 66, 69], 66); drum(164.16, 'boom', .7); dyn(('hn', 'ch', 'vs', 'v2s', 'vas', 'ces', 'bss'), [(164.2, 110), (165.4, 24)]); dyn(('hn', 'ch', 'vs', 'v2s', 'vas', 'ces', 'bss'), [(166.0, 90), (166.1, 104)])
    # ---- 165-180 victory
    mel(('hn',), 166.15, .62, "D4:.8 F#4:.6 A4:1.6", 74); n('ces', 166.7, 1.4, [50, 57], 46); w = .78
    for i, c in enumerate(('G', 'D', 'Em', 'A')): t = 167.8+i*2*w; pad(t, 2*w, c, 54+4*i); (n('harp', t+j*w/2, 1., near(tri(c)[1], 50, 76)[j*2 % 7], 56) for j in range(4)); [n('harp', t+j*w/2, 1., near(tri(c)[1], 50, 78)[(j*2) % 7], 54) for j in range(4)]
    mel((('vs', 0), ('fl', 0)), 167.8, w, "D5:1.5 G5:.5 F#5:1 D5:1 E5:1 G5:.5 F#5:.5 E5:1.5 C#5:.5", 76); mel((('vcs', 0),), 168.2, w, "B3:1.5 A3:.5 F#3:2 G3:1 B3:1 A3:2", 60)
    t = 174.04; w = .8
    for i, (c, d) in enumerate((('D', 2), ('G', 2))): pad(t+i*2*w, 2*w, c, 74+8*i); n('ch', t+i*2*w, 2*w, near(tri(c)[1], 60, 76)[:4], 66+10*i); n('chl', t+i*2*w, 2*w, near(tri(c)[1], 38, 52)[:2], 70+8*i); n('hn', t+i*2*w, 2*w, near(tri(c)[1], 52, 64)[:2], 68+10*i); n('timp', t+i*2*w, .5, near([tri(c)[0]], 38, 50)[0], 74+14*i); [n('harp', t+(i*2+j/4)*w, .8, near(tri(c)[1], 50, 86)[j % 9], 66) for j in range(8)]
    mel((('vs', 0), ('hn', 0)), t, w, "D5:1 F#5:.5 A5:.5 B5:1 G5:1", 92); fall(176.3, 177.22, 12, 118); troll(176.4, 177.22, 45, 20, 116)
    t = 177.24; drum(t, 'boom', 1.2); crash(t, 116); n('bell', t, 5, 62, 100); n('bell', t+.02, 5, 74, 80); pad(t, 4.6, 'D', 96); n('ch', t, 4.4, [62, 66, 69, 74, 78], 104); n('chl', t, 4.4, [38, 45, 50], 98); n('tb', t, 3., [50, 57, 62], 96); n('tu', t, 3., 38, 98); n('tp', t, 2.6, [66, 69, 74], 90); mel((('hn', 0), ('vs', 1)), t, .5, "A4:1 D5:1 F#5:4", 104); n('timp', t, .6, 38, 112); [n('harp', t+j*.045, 2, p, 84) for j, p in enumerate((50, 57, 62, 66, 69, 74, 78, 81, 86, 90))]; n('glk', t+.5, 2, 90, 60); drum(t+1., 'taiko', .5); dyn(('ch', 'chl', 'tb', 'tu', 'tp', 'hn', 'vs', 'v2s', 'vas', 'ces', 'bss'), [(177.2, 116), (178.4, 104), (180.2, 40), (181.5, 5)])

def midi(stem, path):
    ins = [k for k in INST if INST[k][0] == stem and any(q[0] == k for q in NOTES)]; ev = []; chn = [c for c in range(16) if c != 9]; ch = {}; f = 0
    for k in ins: ch[k] = 9 if INST[k][1] == 128 and 9 not in ch.values() else chn[f]; f += ch[k] != 9
    for k in ins:
        _, bk, pr, pn = INST[k]; c = ch[k]; ev += [(0, 0, mido.Message('control_change', channel=c, control=0, value=min(bk, 127))), (0, 1, mido.Message('program_change', channel=c, program=pr)), (0, 2, mido.Message('control_change', channel=c, control=10, value=pn)), (0, 2, mido.Message('control_change', channel=c, control=11, value=112)), (0, 2, mido.Message('control_change', channel=c, control=7, value=108))]
    for i, t, d, p, v in NOTES:
        if i in ch: ev += [(t, 4, mido.Message('note_on', channel=ch[i], note=p, velocity=v)), (t+max(d, .04), 3, mido.Message('note_off', channel=ch[i], note=p))]
    for i, t, v in CC:
        if i in ch: ev.append((t, 2, mido.Message('pitchwheel', channel=ch[i], pitch=int(np.clip(v[1]/2*8191, -8192, 8191))) if isinstance(v, tuple) else mido.Message('control_change', channel=ch[i], control=11, value=int(np.clip(v, 0, 127)))))
    # expression returns to normal after each curve
    for i in {c[0] for c in CC}:
        if i in ch:
            T = sorted(c[1] for c in CC if c[0] == i and not isinstance(c[2], tuple)); 
            for a, b_ in zip(T, T[1:]+[1e9]):
                if b_-a > .5: ev.append((a+.30, 2, mido.Message('control_change', channel=ch[i], control=11, value=112)))
    ev.sort(key=lambda e: (round(e[0]*1920), e[1])); mf = mido.MidiFile(ticks_per_beat=960); tr = mido.MidiTrack(); mf.tracks.append(tr); tr.append(mido.MetaMessage('set_tempo', tempo=500000)); last = 0
    for t, _, msg in ev: k = int(round(t*1920)); tr.append(msg.copy(time=k-last)); last = k
    tr.append(mido.MetaMessage('end_of_track', time=1920*3)); mf.save(path); return ch

def drums():
    """layered skins: pitch-dropping body, stick noise, room"""
    N = int(SR*LEN); out = np.zeros((N, 2)); r = np.random.default_rng(3); kinds = {}
    def body(f0, f1, dec, L, click, nf, drive=1.6, sub=0.):
        t = np.arange(int(SR*L))/SR; f = f1+(f0-f1)*np.exp(-t*28); x = np.sin(2*np.pi*np.cumsum(f)/SR)*np.exp(-t/dec)+.35*np.sin(2*np.pi*np.cumsum(f*1.59)/SR)*np.exp(-t/(dec*.45))+.18*np.sin(2*np.pi*np.cumsum(f*2.14)/SR)*np.exp(-t/(dec*.3)); z = signal.lfilter(*signal.butter(2, [nf*.5, nf*1.6], 'bp', fs=SR), r.normal(size=len(t)))*np.exp(-t/.018)*click; x = np.tanh((x+z)*drive)/np.tanh(drive); return x+sub*np.sin(2*np.pi*38*t)*np.exp(-t/.5)
    kinds['taiko'] = [body(118+i*5, 62+i*3, .34, 1.4, 1.1, 1700) for i in range(4)]; kinds['tom'] = [body(190+i*12, 112+i*9, .16, .7, .9, 2400) for i in range(4)]; kinds['heart'] = [body(74, 44, .16, .6, .1, 300, 1.2) for _ in range(2)]; kinds['boom'] = [body(92, 34, 1.05, 4., .7, 900, 2.0, .5) for _ in range(2)]
    for t, k, g, p in DR:
        x = kinds[k][r.integers(len(kinds[k]))]*g*r.uniform(.92, 1.06)*{'taiko': .62, 'tom': .40, 'heart': .75, 'boom': .95}[k]; i = int(t*SR); e = min(N, i+len(x)); a = (p+1)*np.pi/4
        if i < N: out[i:e, 0] += x[:e-i]*np.cos(a)*1.3; out[i:e, 1] += x[:e-i]*np.sin(a)*1.3
    return out
if __name__ == '__main__':
    d = sys.argv[1]; os.makedirs(d, exist_ok=True); compose(); stems = ('strings', 'trem', 'brass', 'winds', 'choir', 'perc'); only = sys.argv[2].split(',') if len(sys.argv) > 2 else stems+('deep',)
    if 'deep' in only: sf.write(f'{d}/deep.wav', drums().astype('f4'), SR, subtype='FLOAT')
    for a in range(0, len(stems), 2):
        ps = []
        for s in stems[a:a+2]:
            if s in only: ch = midi(s, f'{d}/{s}.mid'); print(s, ch); ps.append(subprocess.Popen(['fluidsynth', '-ni', '-q', '-o', 'synth.dynamic-sample-loading=1', '-o', 'synth.midi-bank-select=gs', '-o', 'synth.polyphony=512', '-R', '0', '-C', '0', '-g', '.35', '-r', str(SR), '-O', 'float', '-T', 'wav', '-F', f'{d}/{s}.wav', SF, f'{d}/{s}.mid'], stderr=subprocess.DEVNULL))
        for p in ps: p.wait()
