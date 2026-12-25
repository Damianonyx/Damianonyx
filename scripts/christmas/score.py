"""Orchestral arrangement of "Joy to the World" (tune ANTIOCH, Lowell Mason 1836/48, public domain).

2/4 at 120 bpm, so one bar lasts exactly one second and the picture can be cut to the music.
Verse 1 in D (bars 2-20), a tiptoe link, verse 2 in E (bars 22-40), then a coda that ends on 43 s.
Parts are written to MIDI and rendered with FluidSynth and the MIT-licensed MuseScore_General SoundFont.
"""
import os, random, struct, subprocess, tempfile
from concurrent.futures import ThreadPoolExecutor

SF = next(p for p in ('/usr/share/sounds/sf3/MuseScore_General_Full.sf3', '/usr/share/sounds/sf3/MuseScore_General.sf3',
                      '/usr/share/sounds/sf2/FluidR3_GM.sf2') if os.path.exists(p))
SR = 48000
NOTE = dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)
def n(s):  # 'F#4' -> 66
    return NOTE[s[0]] + (1 if '#' in s else -1 if 'b' in s else 0) + 12 * (int(s[-1]) + 1)
def tune(txt):  # one string per bar, "pitch:sixteenths"
    out = []
    for bar in txt.strip().split('|'):
        b = [(None if p.split(':')[0] == 'r' else n(p.split(':')[0]), int(p.split(':')[1])) for p in bar.split()]
        assert sum(d for _, d in b) == 8, bar
        out.append(b)
    return out

SOP = tune("D5:4 C#5:3 B4:1|A4:6 G4:2|F#4:4 E4:4|D4:6 A4:2|B4:6 B4:2|C#5:6 C#5:2|D5:6 D5:2|D5:2 C#5:2 B4:2 A4:2|A4:3 G4:1 F#4:2 D5:2|D5:2 C#5:2 B4:2 A4:2|A4:3 G4:1 F#4:2 F#4:2|F#4:2 F#4:2 F#4:2 F#4:1 G4:1|A4:6 G4:1 F#4:1|E4:2 E4:2 E4:2 E4:1 F#4:1|G4:6 F#4:1 E4:1|D4:2 D5:4 B4:2|A4:3 G4:1 F#4:2 G4:2|F#4:4 E4:4|D4:8")
ALT = tune("A4:4 A4:3 G4:1|F#4:6 E4:2|D4:4 C#4:4|A3:6 D4:2|G4:6 G4:2|A4:6 A4:2|A4:6 A4:2|F#4:2 A4:2 G4:2 F#4:2|F#4:3 E4:1 D4:2 F#4:2|F#4:2 A4:2 G4:2 F#4:2|F#4:3 E4:1 D4:2 D4:2|D4:2 D4:2 D4:2 D4:1 E4:1|F#4:6 E4:1 D4:1|C#4:2 C#4:2 C#4:2 C#4:1 D4:1|E4:6 D4:1 C#4:1|A3:2 F#4:4 G4:2|F#4:3 E4:1 D4:2 E4:2|D4:4 C#4:4|A3:8")
TEN = tune("F#4:4 E4:3 D4:1|D4:6 C#4:2|A3:4 G3:4|F#3:6 F#3:2|D4:6 D4:2|E4:6 E4:2|F#4:6 F#4:2|A3:8|A3:8|A3:8|A3:8|A3:8|A3:8|G3:8|C#4:6 A3:2|F#3:2 A3:4 D4:2|D4:3 C#4:1 A3:2 B3:2|A3:4 G3:4|F#3:8")
BAS = tune("D3:4 A2:3 B2:1|D3:6 A2:2|A2:4 A2:4|D3:6 F#3:2|G3:6 G3:2|A3:6 A2:2|D3:6 D3:2|D3:4 D3:4|D3:4 D3:4|D3:4 D3:4|D3:4 D3:4|D3:4 D3:4|D3:4 D3:4|A2:4 A2:4|A2:4 A2:4|D3:2 F#3:4 G3:2|F#3:3 E3:1 D3:2 G2:2|A2:4 A2:4|D3:8")
# off-beat chords, one per half bar
CH = {'D': ('D4', 'F#4', 'A4'), 'A': ('C#4', 'E4', 'A4'), 'A7': ('C#4', 'E4', 'G4'), 'G': ('D4', 'G4', 'B4'), 'Em': ('E4', 'G4', 'B4')}
HAR = [('D', 'A'), ('D', 'A7'), ('D', 'A7'), ('D', 'D'), ('G', 'G'), ('A', 'A'), ('D', 'D'), ('D', 'G'), ('D', 'D'), ('D', 'G'), ('D', 'D'), ('D', 'D'), ('D', 'D'), ('A7', 'A7'), ('A7', 'A7'), ('D', 'G'), ('D', 'G'), ('D', 'A7'), ('D', 'D')]

rnd = random.Random(1719)

class Part:
    """One MIDI channel. Times are in seconds (= bars)."""
    def __init__(self, prog, pan=64, vol=100, early=0.0, drums=False):
        self.prog, self.pan, self.vol, self.early, self.drums, self.ev = prog, pan, vol, early, drums, []
    def note(self, t, d, p, v, loose=.006):
        t = max(0, t - self.early + rnd.uniform(-loose, loose)); v = max(1, min(127, int(v + rnd.uniform(-4, 4))))
        self.ev += [(t, 1, 0x90, p, v), (t + max(.03, d), 0, 0x80, p, 0)]
    def swell(self, t0, t1, a, b):
        k = max(2, int((t1 - t0) / .04)); self.ev += [(t0 + (t1 - t0) * i / k, 0, 0xB0, 11, int(a + (b - a) * i / k)) for i in range(k + 1)]
    def line(self, tn, bar, m0, m1, key=0, octv=0, vel=84, art=.96, hard=.30):
        for m in range(m0, m1 + 1):
            pos = 0
            for p, d in tn[m - 1]:
                if p is not None:
                    acc = 12 if pos == 0 else 5 if pos == 4 else -2; dur = d / 8 * art if art > .6 else min(d / 8 * .85, hard * .5)
                    self.note(bar + m - 1 + pos / 8, dur, p + key + 12 * octv, vel + acc)
                pos += d

def smf(parts):
    tr = []; ch = 0
    for p in parts:
        c = 9 if p.drums else ch
        if not p.drums:
            ch += 1; ch += ch == 9
        ev = [(0, 0, 0xC0, p.prog, None), (0, 0, 0xB0, 7, p.vol), (0, 0, 0xB0, 10, p.pan), (0, 0, 0xB0, 91, 0), (0, 0, 0xB0, 93, 0), (0, 0, 0xB0, 11, 110)] + sorted(p.ev, key=lambda e: (e[0], e[1]))
        out, last = b'', 0
        for t, _, st, a, b in ev:
            k = round(t * 960); dt = max(0, k - last); last = max(last, k); v = [dt & 127]; dt >>= 7
            while dt: v.insert(0, dt & 127 | 128); dt >>= 7
            out += bytes(v) + bytes([st | c, a] + ([] if b is None else [b]))
        out += b'\x00\xff\x2f\x00'; tr.append(b'MTrk' + struct.pack('>I', len(out)) + out)
    tempo = b'\x00\xff\x51\x03' + (500000).to_bytes(3, 'big') + b'\x00\xff\x2f\x00'
    return b'MThd' + struct.pack('>IHHH', 6, 1, len(tr) + 1, 480) + b'MTrk' + struct.pack('>I', len(tempo)) + tempo + b''.join(tr)

def compose():
    S = dict(v1=Part(48, 34, 104, .035), v1b=Part(48, 26, 88, .035), v2=Part(48, 50, 96, .035), va=Part(48, 76, 92, .035), vc=Part(48, 90, 100, .03), cb=Part(43, 98, 104, .02), trem=Part(44, 50, 84, .02), pizz=Part(45, 60, 112), pizzl=Part(45, 88, 118))
    W = dict(fl=Part(73, 54, 96, .012), pic=Part(72, 48, 72, .01), ob=Part(68, 60, 88, .01), cl=Part(71, 72, 92, .01), bn=Part(70, 80, 104, .01))
    B = dict(tp=Part(56, 74, 96, .01), tp2=Part(56, 82, 84, .01), hn=Part(60, 40, 104, .02), hn2=Part(60, 34, 96, .02), tb=Part(57, 88, 96, .012), tu=Part(58, 92, 100, .012))
    C = dict(s=Part(52, 44, 100, .05), a=Part(52, 56, 92, .05), t=Part(52, 74, 92, .05), b=Part(52, 86, 96, .05))
    K = dict(cel=Part(8, 40, 100), glk=Part(9, 46, 92), xyl=Part(13, 78, 96), harp=Part(46, 30, 112), tub=Part(14, 84, 96), timp=Part(47, 66, 118), kit=Part(48, 64, 112, drums=True))
    harp, timp, kit, glk, cel, tub = K['harp'], K['timp'], K['kit'], K['glk'], K['cel'], K['tub']
    def gliss(t0, t1, lo, hi, scale, v0=50, v1=84):
        ps = [p for p in range(lo, hi + 1) if p % 12 in scale]
        for i, p in enumerate(ps): harp.note(t0 + (t1 - t0) * i / len(ps), .5, p, v0 + (v1 - v0) * i / len(ps), .002)
    def roll(t0, t1, p, a, b, part=timp, rate=15):
        k = int((t1 - t0) * rate)
        for i in range(k): part.note(t0 + (t1 - t0) * i / k, .12, p, a + (b - a) * i / k, .004)
    def crash(t, v=96, d=2.0): kit.note(t, d, 49, v); kit.note(t + .004, d, 57, v * .7)
    Dmaj, Emaj = {2, 4, 6, 7, 9, 11, 1}, {4, 6, 8, 9, 11, 1, 3}

    # Intro 0-2: a shimmer, celesta hints at the tune, a swell into the downbeat
    for p in ('D5', 'A5', 'F#6'): S['trem'].note(0, 2.0, n(p), 58)
    S['trem'].swell(0, 2, 40, 118); S['trem'].ev.append((2.05, 0, 0xB0, 11, 110))
    for i, p in enumerate(('D6', 'C#6', 'B5', 'A5', 'G5', 'F#5', 'E5')): cel.note(.02 + i * .25, .6, n(p), 74 + i * 3); glk.note(.02 + i * .25, .5, n(p), 52 + i * 3)
    B['hn'].note(.5, 1.4, n('A3'), 60); B['hn2'].note(1.0, .95, n('D4'), 66); gliss(1.3, 1.98, n('A3'), n('D7'), Dmaj); roll(1.0, 1.97, n('A2'), 34, 92); kit.note(1.55, .5, 57, 40)

    def verse(b, k):
        """k = transposition; the texture depends on the verse."""
        two = k > 0; ln = lambda P, T, a, z, o=0, v=84, art=.97, **q: P.line(T, b, a, z, k, o, v, art, **q)
        if not two:
            ln(S['v1'], SOP, 1, 7, 0, 100); ln(S['v1b'], SOP, 1, 7, 1, 80); ln(S['v2'], ALT, 1, 7, 0, 86); ln(S['va'], TEN, 1, 7, 0, 84); ln(S['vc'], BAS, 1, 7, 0, 92); ln(S['cb'], BAS, 1, 7, -1, 88)
            ln(B['hn'], SOP, 1, 4, 0, 90); ln(B['hn2'], TEN, 1, 7, 0, 74); ln(B['hn'], ALT, 5, 7, 0, 78); ln(B['tp'], SOP, 5, 7, 0, 82, .8); ln(B['tb'], TEN, 5, 7, 0, 72); ln(B['tu'], BAS, 1, 7, -1, 70)
            ln(glk, SOP, 1, 4, 1, 66); crash(b, 92); timp.note(b, .6, n('D2') + 12 * 0 + 12, 104)
            for m, p in ((3, 'A2'), (4, 'D3'), (6, 'A2'), (7, 'D3')): timp.note(b + m - 1, .4, n(p), 86)
            for m in (2, 5, 6): timp.note(b + m - .25, .2, n('A2'), 60)
            # sleigh theme: woodwinds over a light pizzicato trot
            ln(W['fl'], SOP, 8, 15, 1, 88); ln(W['ob'], SOP, 8, 11, 0, 82); ln(W['cl'], ALT, 8, 15, 0, 82); ln(W['bn'], BAS, 8, 15, 0, 66, .5, hard=.4); ln(cel, SOP, 8, 11, 1, 74); ln(glk, SOP, 10, 15, 1, 62)
            trot(b, 8, 15, k, 78); gliss(b + 8.5, b + 9.0, n('D5'), n('D7'), Dmaj, 40, 62)
            S['v2'].swell(b + 11, b + 15, 70, 118); ln(S['v1'], SOP, 12, 15, 0, 88); ln(S['v2'], ALT, 12, 15, 0, 80); ln(S['va'], TEN, 12, 15, 0, 66); echo(b, k, 74); S['v2'].ev.append((b + 15.02, 0, 0xB0, 11, 112))
            roll(b + 14.0, b + 14.97, n('A2'), 40, 100); kit.note(b + 14.3, .7, 57, 48)
            tutti(b, k, 16, 19, 100)
        else:
            # The thief: bassoon, pizzicato and xylophone on tiptoe
            ln(W['bn'], SOP, 1, 4, -2, 100, .5); ln(S['pizzl'], SOP, 1, 4, -2, 104, .5); ln(K['xyl'], SOP, 1, 3, 0, 62, .4); trot(b, 1, 3, k, 70, tuba=True); ln(W['cl'], ALT, 2, 3, -1, 66, .5)
            stab(b + 3, k)  # 25 s: caught!
            for i, q in enumerate((0, 1, 2, 3, 4, 5)): K['xyl'].note(b + 3.25 + i * .0625, .08, n('B5') - q, 84); W['pic'].note(b + 3.25 + i * .0625, .06, n('B6') - q, 70)
            # snowballs: spiccato strings, trumpets and snare
            ln(S['v1'], SOP, 5, 7, 0, 98, .55, hard=.42); ln(S['v1b'], SOP, 5, 7, 1, 78, .55, hard=.4); ln(B['tp'], SOP, 5, 7, 0, 84, .5, hard=.34); ln(K['xyl'], SOP, 5, 7, 1, 70, .4); ln(W['fl'], SOP, 5, 7, 1, 80, .6); trot(b, 4, 7, k, 88, tuba=True); ln(B['tb'], TEN, 5, 7, 0, 74, .5)
            for m in range(4, 8):
                for i in range(8): kit.note(b + m - 1 + i / 8, .06, 38, (52, 24, 34, 24, 46, 24, 38, 42)[i] + (m - 4) * 4)
                if m > 4: timp.note(b + m - 1, .3, n('E2') + (12 if m != 6 else 7), 82)
            for i in range(4): W['pic'].note(b + 5.75 + i * .0625, .06, n('E6') + (0, 2, 4, 5)[i], 74); W['pic'].note(b + 6.75 + i * .0625, .06, n('B6') - (0, 2, 3, 5)[i], 74)
            # forgiveness: warm strings, oboe, harp and a first breath of choir
            ln(W['ob'], SOP, 8, 11, 0, 88); ln(W['fl'], SOP, 8, 11, 1, 74); ln(S['v1'], SOP, 8, 11, 0, 84); ln(S['v2'], ALT, 8, 11, 0, 80); ln(S['va'], TEN, 8, 11, 0, 78); ln(S['vc'], BAS, 8, 11, 0, 82); ln(S['cb'], BAS, 8, 11, -1, 74); ln(B['hn'], ALT, 8, 11, 0, 66); ln(C['s'], SOP, 9, 11, 0, 74); ln(C['a'], ALT, 9, 11, 0, 70); ln(cel, SOP, 8, 11, 1, 66)
            for m in range(8, 12):
                c = [n(q) + k for q in CH['D']]
                for i, p in enumerate((c[0] - 12, c[2] - 12, c[0], c[1], c[2], c[1], c[0], c[2] - 12)): harp.note(b + m - 1 + i / 8, .4, p, 72)
            roll(b + 10.4, b + 10.97, n('B2'), 40, 92); gliss(b + 10.4, b + 10.97, n('E4'), n('E7'), Emaj); kit.note(b + 10.5, .5, 57, 46)
            # the round dance: everybody, with the lower voices answering
            crash(b + 11, 98); ln(S['v1'], SOP, 12, 15, 0, 100); ln(S['v1b'], SOP, 12, 15, 1, 88); ln(S['v2'], ALT, 12, 15, 0, 90); ln(S['va'], TEN, 12, 15, 0, 86); ln(W['fl'], SOP, 12, 15, 1, 88); ln(W['pic'], SOP, 12, 15, 1, 64); ln(W['ob'], ALT, 12, 15, 0, 78); ln(glk, SOP, 12, 15, 1, 78); trot(b, 12, 15, k, 92, tuba=True); echo(b, k, 94); ln(C['s'], SOP, 12, 15, 0, 88); ln(C['a'], ALT, 12, 15, 0, 82)
            for m in range(12, 16):
                timp.note(b + m - 1, .3, n('E3') if m < 14 else n('B2'), 88); timp.note(b + m - .5, .3, n('B2') if m < 14 else n('F#2'), 72)
                for i in (2, 6): kit.note(b + m - 1 + i / 8, .08, 38, 44)
                for i in range(4): kit.note(b + m - 1 + i / 4, .1, 54, 62 if i % 2 else 44)
            roll(b + 14.1, b + 14.97, n('B2'), 50, 112); kit.note(b + 14.2, .8, 57, 62)
            tutti(b, k, 16, 19, 110)

    def trot(b, a, z, k, v, tuba=False):
        for m in range(a, z + 1):
            for h in (0, 1):
                lo = {'D': 'D3', 'A': 'A2', 'A7': 'A2', 'G': 'G2', 'Em': 'E3'}[HAR[m - 1][h]]; p = n(lo) + k; t = b + m - 1 + h / 2
                S['pizzl'].note(t, .22, p, v + 10); S['cb'].note(t, .13, p - 12, v - 6)
                if tuba: B['tu'].note(t, .16, p - 12, v - 2)
                for q in CH[HAR[m - 1][h]]: S['pizz'].note(t + .25, .2, n(q) + k, v - 6)
    def echo(b, k, v):  # "and heaven and nature sing" answered by the lower voices half a bar later
        for m, ps in ((12, 'D3 D3 D3 D3'), (14, 'A2 A2 A2 A2')):
            r = [n(q) + k for q in ps.split()]; u = 7 if m == 12 else 5
            for i in range(4):
                t = b + m - 1 + .5 + i / 8 * 1.0
                for P, o in ((B['tb'], 0), (B['hn2'], 12), (C['t'], 12), (C['b'], 0)): P.note(t, .11, r[i] + o, v)
                B['hn'].note(t, .11, r[i] + 12 + u - (0 if m == 12 else 1), v - 4)
            for P, o in ((B['tb'], 0), (B['hn2'], 12), (C['t'], 12), (C['b'], 0)): P.note(b + m, .72, r[0] + o, v + 6)
            B['hn'].note(b + m, .72, r[0] + 12 + u - (0 if m == 12 else 1), v)
    def stab(t, k):
        for P, ps in ((B['tp'], 'B4'), (B['tp2'], 'G#4'), (B['hn'], 'E4'), (B['tb'], 'B3'), (B['tu'], 'E2'), (S['v1'], 'E5'), (S['v2'], 'G#4'), (S['vc'], 'E3'), (S['cb'], 'E2')): P.note(t - .02, .20, n(ps), 122, .002)
        kit.note(t - .01, .22, 49, 104, .001); timp.note(t - .01, .3, n('E3'), 116); kit.note(t - .01, .1, 38, 96, .001)
    def tutti(b, k, a, z, v):
        ln = lambda P, T, o=0, dv=0, art=.98: P.line(T, b, a, z, k, o, v + dv, art)
        for P, T, o, dv in ((S['v1'], SOP, 0, 2), (S['v1b'], SOP, 1, -4), (S['v2'], ALT, 0, -6), (S['va'], TEN, 0, -8), (S['vc'], BAS, 0, 0), (S['cb'], BAS, -1, -2), (B['tp'], SOP, 0, -4), (B['tp2'], ALT, 0, -14), (B['hn'], SOP, 0, -10), (B['hn2'], TEN, 0, -14), (B['tb'], TEN, 0, -14), (B['tu'], BAS, -1, -8), (C['s'], SOP, 0, -4), (C['a'], ALT, 0, -10), (C['t'], TEN, 0, -10), (C['b'], BAS, 0, -8), (W['fl'], SOP, 1, -10), (W['pic'], SOP, 1, -30), (W['ob'], ALT, 0, -18), (W['cl'], TEN, 0, -18), (W['bn'], BAS, 0, -16), (glk, SOP, 1, -26)): ln(P, T, o, dv)
        crash(b + a - 1 + .25, 100 if k else 90); root = n('D3') + k; dom = n('A2') + k
        for t, p, q in ((0, root, 100), (.25, root, 96), (1, root, 84), (2, dom, 90), (2.25, dom, 64), (2.5, dom, 92), (2.75, dom, 74), (3, root, 112)): timp.note(b + a - 1 + t, .3, p, q)
        crash(b + z - 1, 104 if k else 88)
        if k:
            for t, p in ((.25, 'E5'), (1, 'B4'), (2, 'G#4'), (2.5, 'F#4'), (3, 'E4')): tub.note(b + a - 1 + t, 1.6, n(p), 96)

    verse(2, 0)
    # Link 20.5-22: on tiptoe from D towards E
    for i, p in enumerate(('B2', 'C3', 'C#3', 'D3', 'D#3', 'F#3')): W['bn'].note(20.5 + i * .25, .13, n(p), 88 + i * 2); S['pizzl'].note(20.5 + i * .25, .2, n(p), 96); S['pizz'].note(20.625 + i * .25, .1, n(('F#4', 'G4', 'G#4', 'A4', 'A4', 'A4')[i]), 62)
    K['xyl'].note(21.5, .1, n('D#5'), 58); K['xyl'].note(21.75, .1, n('A5'), 62)
    verse(22, 2)
    # Coda: the scale peals down in the brass while the strings climb, then a last E major that rings
    for i, p in enumerate(('E5', 'D#5', 'C#5', 'B4', 'A4', 'G#4', 'F#4', 'E4')):
        t = 41 + i * .25; q = n(p); ln8 = .26
        for P, o, v in ((B['tp'], 0, 106), (B['tp2'], -12, 92), (B['hn'], 0, 98), (C['s'], 0, 100), (C['t'], -12, 88), (glk, 12, 84), (tub, 0, 92 if i % 2 == 0 else 0), (W['fl'], 12, 80)):
            if v: P.note(t, ln8 if P is not tub else 1.2, q + o, v)
        up = n(('E4', 'F#4', 'G#4', 'A4', 'B4', 'C#5', 'D#5', 'E5')[i]); S['v1'].note(t, ln8, up + 12, 100); S['v2'].note(t, ln8, up, 92)
    for t, b_, c in ((41, 'E3', 'E4 G#4 B4'), (41.5, 'C#3', 'E4 G#4 C#5'), (42, 'A2', 'E4 A4 C#5'), (42.5, 'B2', 'D#4 F#4 A4')):
        for P, o in ((S['vc'], 0), (S['cb'], -12), (B['tu'], -12), (B['tb'], 0), (C['b'], 0)): P.note(t, .5, n(b_) + o, 100)
        for q in c.split(): S['va'].note(t, .5, n(q) - 12, 88); B['hn2'].note(t, .5, n(q) - 12, 74)
    crash(41, 100); timp.note(41, .4, n('E3'), 108); roll(42.0, 42.97, n('B2'), 56, 118); kit.note(42.2, .8, 57, 66); gliss(42.4, 42.98, n('E4'), n('E7'), Emaj, 60, 100)
    crash(43, 118, 2.4); timp.note(43, 1.2, n('E3'), 124); timp.note(43, 1.2, n('E2'), 110)
    for P, ps, v in ((S['v1'], 'E6 B5', 112), (S['v1b'], 'G#6', 88), (S['v2'], 'G#5 E5', 104), (S['va'], 'B4 G#4', 98), (S['vc'], 'E3 B3', 104), (S['cb'], 'E2', 104), (B['tp'], 'B4 E5', 108), (B['tp2'], 'G#4', 98), (B['hn'], 'E4 B4', 100), (B['hn2'], 'G#3', 92), (B['tb'], 'E3 B3', 98), (B['tu'], 'E2', 100), (C['s'], 'E5 G#5', 108), (C['a'], 'B4', 100), (C['t'], 'G#4 E4', 98), (C['b'], 'E3', 98), (W['fl'], 'B6', 78), (W['ob'], 'G#5', 72), (tub, 'E4 E5 B4', 100), (glk, 'E6 E7', 84)):
        for q in ps.split(): P.note(43, 1.15, n(q), v)
    for g in (S, B, C, W):
        for P in g.values(): P.swell(43.55, 44.25, 110, 58)
    roll(43.05, 44.0, n('E3'), 96, 50); roll(43.1, 43.9, n('B2'), 60, 30)
    for i, p in enumerate(('B6', 'G#6', 'E6', 'B5', 'E7')): cel.note(43.25 + i * .22, 1.2, n(p), 78 - i * 5)
    return dict(strings=list(S.values()), winds=list(W.values()), brass=list(B.values()), choir=list(C.values()), perc=list(K.values()))

def render(out):
    os.makedirs(out, exist_ok=True); buses = compose()
    def go(item):
        name, parts = item; mid, wav = os.path.join(out, name + '.mid'), os.path.join(out, name + '.wav'); open(mid, 'wb').write(smf(parts))
        subprocess.run(['fluidsynth', '-ni', '-q', '-R', '0', '-C', '0', '-g', '.5', '-r', str(SR), '-O', 'float', '-T', 'wav', '-F', wav, SF, mid], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); return wav
    with ThreadPoolExecutor(3) as ex: return dict(zip(buses, ex.map(go, buses.items())))

if __name__ == '__main__':
    import sys; print(render(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp()))
