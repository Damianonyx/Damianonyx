"""Final sound mix of BUG LIFE, 180.000 s, 48 kHz stereo.

Effects are cued by the animation itself: every shot exports its timed events, its story clock
(slow motion included) and its camera path, so each impact is placed in time, panned and dimmed
by distance. Dialogue sits on top of a ducked bed of music, effects and ambience.

usage: python mix.py <events_dir> <voice_dir> <music_dir> <out_dir> [web]"""
import sys, os, json, glob, numpy as np, soundfile as sf, synth as Y
from scipy import signal
from synth import SR, lp, hp, bp
N = 180*SR; E_, V_, M_, O_ = sys.argv[1:5]; os.makedirs(O_, exist_ok=True); db = lambda x: 10**(x/20)
EV = {f.split('/')[-2]: json.load(open(f)) for f in sorted(glob.glob(f'{E_}/S??/events.json'))}; IDS = sorted(EV); START = {s: EV[s]['start'] for s in IDS}; END = {s: START[n] if n else 180. for s, n in zip(IDS, IDS[1:]+[None])}
r = np.random.default_rng(2024)
# place, [ambience: level at the start, at the end of the shot]  (levels in dB)
A = dict(S01=('wood', dict(forest=(-6, -9), swarmW=(-9, -3))), S02=('wood', dict(forest=(-4, -9), swarmB=(-14, -14), swarmW=(-40, -7))), S03=('hive', dict(hive=(-6, -12), swarmW=(-4, -5))), S04=('hive', dict(hive=(-14, -14), swarmW=(-13, -14))),
 S05=('hive', dict(hive=(-10, -9), swarmW=(-17, -14))), S06=('wood', dict(swarmW=(-5, -8), swarmB=(-7, -9), forest=(-12, -12))), S07=('cave', dict(cave=(-7, -7), march=(-10, -8), work=(-9, -9))), S08=('cave', dict(cave=(-8, -8), work=(-22, -24))),
 S09=('cave', dict(cave=(-7, -7), work=(-26, -30))), S10=('cave', dict(cave=(-8, -8))), S11=('cave', dict(cave=(-8, -8))), S12=('cave', dict(cave=(-10, -10), march=(-13, -10), work=(-12, -12))), S13=('cave', dict(cave=(-11, -11), march=(-10, -7))), S14=('wood', dict(cave=(-14, -30), forest=(-24, -8), march=(-5, -4))),
 S15=('cave', dict(cave=(-7, -7), work=(-6, -6))), S16=('wood', dict(forest=(-7, -8), march=(-24, -18))), S17=('wood', dict(forest=(-10, -12), march=(-5, -9))), S18=('wood', dict(forest=(-14, -14), battle=(-16, -14))), S19=('cave', dict(cave=(-6, -6), battle=(-20, -20))),
 S20=('wood', dict(forest=(-14, -16), run=(-7, -2), battle=(-24, -12))), S21=('wood', dict(run=(-4, -14), battle=(-14, -4))), S22=('wood', dict(battle=(-5, -6), run=(-16, -16))), S23=('wood', dict(battle=(-9, -8), run=(-14, -14))), S24=('wood', dict(battle=(-9, -9))), S25=('wood', dict(battle=(-14, -13), run=(-18, -18))),
 S26=('wood', dict(battle=(-16, -14))), S27=('wood', dict(battle=(-9, -9))), S28=('wood', dict(battle=(-6, -9), run=(-10, -10))), S29=('wood', dict(battle=(-12, -60), storm=(-30, -8))), S30=('wood', dict(storm=(-8, -11), swarmW=(-26, -2))), S31=('wood', dict(storm=(-14, -14), swarmW=(-10, -12), battle=(-24, -12))),
 S32=('wood', dict(storm=(-16, -16), swarmW=(-14, -14), battle=(-22, -20))), S33=('wood', dict(storm=(-16, -16), swarmB=(-12, -4), swarmW=(-16, -20))), S34=('wood', dict(storm=(-16, -16), swarmB=(-14, -13))), S35=('wood', dict(storm=(-18, -18), swarmW=(-8, -8), swarmB=(-8, -8))), S36=('wood', dict(storm=(-18, -18), swarmW=(-9, -10), swarmB=(-10, -11), battle=(-16, -14))),
 S37=('wood', dict(storm=(-14, -14), battle=(-20, -20), swarmW=(-22, -22))), S38=('wood', dict(storm=(-14, -14), battle=(-20, -21), swarmW=(-22, -22))), S39=('wood', dict(storm=(-18, -18), swarmB=(-9, -5), swarmW=(-16, -9))), S40=('root', dict(storm=(-18, -20), swarmB=(-9, -9), swarmW=(-9, -4))), S41=('cave', dict(cave=(-7, -7), march=(-15, -11))),
 S42=('root', dict(storm=(-20, -20), forest=(-16, -16), work=(-16, -16))), S43=('cave', dict(cave=(-8, -8), run=(-18, -7))), S44=('cave', dict(cave=(-10, -10), battle=(-6, -8), run=(-12, -14))), S45=('root', dict(forest=(-16, -22), swarmB=(-12, -14), swarmW=(-22, -3))), S46=('root', dict(swarmW=(-13, -13), storm=(-24, -24))), S47=('root', dict(swarmW=(-6, -9), battle=(-20, -18))),
 S48=('root', dict(swarmW=(-13, -13), storm=(-20, -20))), S49=('root', dict(storm=(-18, -18), swarmW=(-24, -24))), S50=('root', dict(storm=(-18, -18), swarmW=(-24, -24))), S51=('root', dict(storm=(-17, -17), swarmW=(-25, -25))), S52=('root', dict(storm=(-17, -19), swarmW=(-27, -30))), S53=('root', dict(run=(-8, -4), battle=(-20, -14), swarmW=(-12, -18))),
 S54=('wood', dict(forest=(-14, -14), march=(-28, -40))), S55=('wood', dict(forest=(-22, -10))), S56=('wood', dict(forest=(-8, -8), swarmB=(-22, -16))), S57=('wood', dict(forest=(-8, -8), march=(-18, -26))), S58=('wood', dict(forest=(-9, -12), garden=(-20, -12))), S59=('open', dict(garden=(-8, -5))))
LINES = dict(vex1=7.12, aur1=9.85, sco1=19.12, rhe1=22.75, sco2=24.3, rhe2=26.38, tor1=42.02, rhe3=73.0, vex2=95.28, aur2=101.32, aur3=111.0, rhe4=113.4, rhe5=142.0, vex3=155.6, rhe6=158.6, nar1=173.0)

# ------------------------------------------------------------------ rooms
def ir(seed, t60, bright, pre=.01, early=9, spread=.05):
    q = np.random.default_rng(seed); n = int(t60*1.3*SR); t = np.arange(n)/SR; y = q.normal(size=(n, 2))*np.exp(-6.9*t/t60)[:, None]; y = np.stack([lp(hp(y[:, c], 120), bright, 1) for c in (0, 1)], 1); y[:int(.004*SR)] = 0; y /= np.sqrt((y**2).sum())
    for _ in range(early): i = int((pre+q.random()*spread)*SR); y[i] += q.normal(size=2)*.16
    return y
ROOM = dict(wood=ir(1, .9, 3600, .018, 14, .09), hive=ir(2, .8, 2100, .006, 16, .03), cave=ir(3, 1.7, 2400, .009, 18, .05), root=ir(4, 1.25, 3000, .012, 16, .06), open=ir(5, 1.6, 3000, .03, 6, .12), hall=ir(6, 2.4, 4200, .02, 14, .07))
def verb(x, k): return np.stack([signal.oaconvolve(x[:, c], ROOM[k][:, c])[:N] for c in (0, 1)], 1).astype('f4')
send = {k: np.zeros((N, 2), 'f4') for k in ROOM}; FX = np.zeros((N, 2), 'f4'); AMB = np.zeros((N, 2), 'f4'); VOX = np.zeros((N, 2), 'f4')
def put(buf, y, t, g=1.): 
    i = int(round(t*SR)); a = max(0, -i); m = min(len(y)-a, N-max(i, 0)); 
    if m > 0: buf[max(i, 0):max(i, 0)+m] += (y[a:a+m]*g).astype('f4')
def shot_at(t): return next(s for s in reversed(IDS) if START[s] <= t+1e-6)
def slowed(y, k):                                          # slow motion lowers and stretches a sound
    return y if abs(k-1) < .04 else np.interp(np.arange(0, len(y)-1, k), np.arange(len(y)), y) if y.ndim == 1 else np.stack([slowed(y[:, c], k) for c in (0, 1)], 1)
def cue(sid, t, y, gdb=0., pan=0., dist=0., wet=.22):
    """y at film time t; pan -1..1; dist in cm darkens, dims and wets"""
    g = db(gdb)/(1+max(dist-2, 0)/7.); y = lp(y, 16000/(1+dist/9), 1) if dist > 3 and y.ndim == 1 else y; p = (np.clip(pan, -1, 1)*.8+1)*np.pi/4; z = y[:, None]*np.array([np.cos(p), np.sin(p)])*1.2 if y.ndim == 1 else y; put(FX, z, t, g); put(send[A[sid][0]], z, t, g*(wet+min(dist/60, .35)))

# ------------------------------------------------------------------ ambience: loops under level curves, 90 ms joins
print('places', flush=True); PL = Y.places()
for s in IDS:
    a, b = START[s], END[s]; x0, x1 = .05, .09; n = int((b-a+x0+x1)*SR); w = np.interp(np.arange(n)/SR, [0, x0+x1, b-a, b-a+x0+x1], [0, 1, 1, 0])
    for k, (g0, g1) in A[s][1].items():
        L = PL[k]; o = int((a*1.0) % (len(L)/SR)*SR); y = np.take(L, np.arange(o, o+n), axis=0, mode='wrap')*(db(np.linspace(g0, g1, n))*w)[:, None]
        clock = np.asarray(EV[s]['clock']); 
        if clock[-1] < (b-a)*.82 and k in ('battle', 'swarmW', 'run'):        # slow motion drags the bed down with it
            rt = np.gradient(clock)*30; pos = np.cumsum(np.interp(np.arange(n)/SR, np.arange(len(rt))/30, np.clip(rt, .45, 1.1))); y = np.stack([np.interp((o+pos) % (len(L)-1), np.arange(len(L)), L[:, c]) for c in (0, 1)], 1)*(db(np.linspace(g0, g1, n))*w)[:, None]
        put(AMB, y, a-x0)

# ------------------------------------------------------------------ effects from the animation
print('effects', flush=True); G = np.random.default_rng(77); nx = lambda: np.random.default_rng(G.integers(1 << 31))
bank = {k: [f(nx()) for _ in range(n)] for k, f, n in (('hit', lambda q: Y.chitin(q, q.uniform(.8, 1.7)), 26), ('mand', Y.mandible, 9), ('kill', lambda q: Y.crunch(q, q.uniform(.8, 1.4)), 12), ('grind', lambda q: Y.grind(q, q.uniform(.13, .2)), 12), ('dig', Y.dig, 12), ('step', Y.step, 10))}; pick = lambda k: bank[k][G.integers(len(bank[k]))]
def swept(k): return Y.flyby(nx(), {'w': 165, 'b': 225, 'v': 118}[k], G.uniform(9, 16), G.uniform(.5, 1.1), 1.3, G.choice([-1, 1]))
def handle(s, t, k, rate, dur):
    c = lambda y, g=0., pan=0., d=0., dt=0., wet=.22: cue(s, t+dt, slowed(y, rate), g, pan, d, wet); u = G.uniform(-.5, .5)
    if k in ('swarm', 'bees'):
        for i in range(5): c(swept('w' if k == 'swarm' else 'b'), -13, dt=i*dur/5+G.uniform(-.1, .2)-.3)
    elif k == 'shadow': c(Y.boom(nx(), 30, .9), -8); c(Y.whoosh(nx(), 1.7, 90, 500, .7), -11, dt=-.6)
    elif k in ('burst', 'crash', 'smash'): c(Y.impact(nx(), 1.5), -3.5, u*.4); c(Y.collapse(nx(), 1.5), -12)
    elif k == 'fall': c(Y.collapse(nx(), 1.3), -15, u); c(Y.whoosh(nx(), .7, 200, 900), -17, u, dt=-.4)
    elif k == 'hover': c(Y.buzz(nx(), dur, 112 if s in ('S04', 'S32', 'S51') else 210), -27)
    elif k == 'wings': c(Y.buzz(nx(), 1.2, 212)*np.hanning(int(1.2*SR)), -21, u)
    elif k == 'dogfight':
        for i in range(int(dur*2.4)): c(swept(G.choice(['w', 'b'])), -11+G.uniform(-4, 1), dt=G.uniform(-.3, dur-.4))
    elif k == 'pass': c(swept('w'), -5, dt=-.6); c(swept('b'), -8, dt=-.45)
    elif k == 'reveal': c(Y.boom(nx(), 34, .8), -11)
    elif k == 'scurry':
        for i in range(16): c(pick('step'), -19-i*.12, -.5+i*.03, dt=i*.052+G.uniform(-.01, .01))
    elif k == 'thud': c(Y.thud(nx(), 58, .13, .6), -10)
    elif k == 'scratch': [c(Y.grind(nx(), .22)[::1], -21, dt=i*.27) for i in range(4)]
    elif k == 'tap': c(Y.chitin(nx(), 1.3), -14); c(Y.thud(nx(), 110, .04), -16)
    elif k == 'grind': c(pick('grind'), -17, u*1.6)
    elif k == 'step': c(Y.step(nx(), 1.7), -9, u*.3)
    elif k == 'dig': c(pick('dig'), -14, u*1.7)
    elif k == 'wind': c(np.stack([Y.wind(nx(), dur, 200, 1200, 1.2) for _ in (0, 1)], 1), -14)
    elif k == 'crack': c(Y.crack(nx(), 1.1), -5, u*.5); c(Y.boom(nx(), 38, .4), -12)
    elif k == 'rumble': d = max(dur, 1.2); y = Y.rumble(nx(), d)*np.interp(np.arange(int(d*SR))/SR, [0, .5, d-.3, d], [0, 1, .8, 0]); c(y, -7)
    elif k == 'collapse': c(Y.collapse(nx(), 2.6), -4, u*.4); c(Y.boom(nx(), 32, .9), -7)
    elif k == 'debris': c(Y.pebbles(nx(), 1.8, [60, 260, 200, 90, 30, 8]), -11, u); c(Y.collapse(nx(), 1.4), -13)
    elif k == 'hiss': c(Y.hiss(nx(), .9), -20, .3); c(Y.hiss(nx(), .7), -23, -.4, dt=.35)
    elif k == 'boulder': c(Y.boulder(nx()), -8, u*1.4, dt=-.12)
    elif k in ('clash', 'stab'): c(Y.chitin(nx(), 1.7), -6, u*.3); c(Y.mandible(nx()), -11, u*.3, dt=-.1); c(Y.creak(nx(), .35, 90), -21) if k == 'clash' else c(Y.crunch(nx(), .9), -9)
    elif k == 'mandible': c(Y.mandible(nx()), -4, u*.3, dt=-.13)
    elif k == 'catapult': c(Y.creak(nx(), .5, 48), -13, dt=-.5); c(Y.snap(nx()), -9); c(Y.whoosh(nx(), .8, 250, 1700, .3), -10)
    elif k == 'wall': c(Y.collapse(nx(), 2.2), -5, u*.6); c(Y.impact(nx(), 1.7), -8)
    elif k == 'cheer': c(Y.crowd(nx(), 1.9, 46, 100, 290, .22), -8)
    elif k == 'charge': c(Y.crowd(nx(), min(dur, 2.8), 60, 95, 280, .3), -6)
    elif k == 'shields': 
        for i in range(12): c(Y.chitin(nx(), 1.9), -12, G.uniform(-1, 1), G.uniform(0, 5), dt=G.uniform(0, .22))
    elif k == 'burrow': c(Y.collapse(nx(), 1.1), -12, u*1.6); c(Y.hiss(nx(), .5), -24, u, dt=.2)
    elif k == 'dark': c(Y.boom(nx(), 27, 1.6), -5); c(Y.whoosh(nx(), 2.4, 60, 420, .75), -10, dt=-.5)
    elif k == 'dive': c(swept('v' if s == 'S49' else 'w'), -5, dt=-.6); c(Y.whoosh(nx(), .9, 250, 3000, .7), -9, dt=-.45)
    elif k == 'grass': c(Y.whoosh(nx(), .28, 700, 5200), -10, u*1.8, dt=-.12); c(Y.rustle(nx(), .4, 400), -14, u)
    elif k == 'horn': c(Y.horn(nx(), 2.1, 146.83), -15, -.25, 8, wet=.5); c(Y.horn(nx(), 1.9, 110), -18, .3, 12, dt=.12, wet=.5)
    elif k == 'land': c(Y.buzz(nx(), .7, 215)*np.linspace(1, 0, int(.7*SR))**1.5, -18, -.3, dt=-.6); c(Y.step(nx(), 1.3), -13, -.25); c(Y.rustle(nx(), .4), -23)
    elif k == 'sneak': [c(Y.step(nx(), .8), -23, G.uniform(-.6, .6), dt=q) for q in np.arange(.1, dur-.1, .17)]
    elif k == 'rope': c(Y.creak(nx(), .55, G.uniform(45, 80), (300, 640, 1150)), -15, u*1.4); c(Y.rustle(nx(), .3), -22, u)
    elif k == 'now': c(Y.boom(nx(), 40, .7), -7)
    elif k == 'net': c(Y.whoosh(nx(), .9, 200, 1500, .5), -7, u, dt=-.3); c(Y.creak(nx(), .9, 58, (260, 560, 1000)), -11, u, dt=.12); c(Y.snap(nx()), -12, u, dt=.05)
    elif k == 'snap': c(Y.snap(nx()), -3); c(Y.whoosh(nx(), .6, 300, 2200, .2), -9)
    elif k == 'vexroar': c(Y.roar(nx(), 1.25), -6 if s == 'S48' else -8)
    elif k == 'whoosh': c(Y.whoosh(nx(), .42, 300, 2800), -6, u*1.4, dt=-.2)
    elif k == 'sting': c(Y.whoosh(nx(), .2, 900, 6500), -9, dt=-.1); c(Y.chitin(nx(), .7), -10)
    elif k == 'slam': c(Y.impact(nx(), 1.9), -1.5, .2); c(Y.crack(nx(), 1.), -9, .3); c(Y.boom(nx(), 33, .8), -4)
    elif k == 'rustle': c(Y.rustle(nx(), 1.2, 200), -20, .5); c(Y.rustle(nx(), 1.3, 300), -17, -.6, dt=1.1); c(Y.rustle(nx(), 1.1, 420), -14, .2, dt=1.8)
    elif k == 'creak': c(Y.creak(nx(), .8, 40, (260, 520, 900)), -20, .2)
    elif k == 'cloth': c(Y.cloth(nx(), max(dur, 1.8)), -14, .1)
    elif k == 'takeoff': c(Y.buzz(nx(), 1.1, 214)*np.interp(np.linspace(0, 1, int(1.1*SR)), [0, .12, .4, 1], [0, 1, .7, 0]), -14, -.3); c(Y.whoosh(nx(), .5, 200, 1400), -16, -.3)
    elif k in ('light', 'title'): c(Y.shimmer(nx(), 2.6), -21, wet=.8)
counts = {}
for s in IDS:
    D = EV[s]; clock = np.asarray(D['clock']); ft = np.arange(len(clock))/30; cam = np.asarray(D['cam']); rate = np.clip(np.gradient(clock)*30, .2, 1.5)
    many = sum(1 for e in D['ev'] if not isinstance(e[1], str)); quiet = {}
    for e in D['ev']:
        if e[0] > clock[-1]+.15: continue
        tl = float(np.interp(e[0], clock, ft)); t = START[s]+tl; rt = float(np.interp(e[0], clock, rate)); rt = rt**.6 if rt < .9 else 1.
        if isinstance(e[1], str): handle(s, t, e[1], rt, END[s]-t); counts[e[1]] = counts.get(e[1], 0)+1; continue
        i = min(int(tl*15), len(cam)-1); p = np.array([e[1], e[2], e[3] if len(e) > 4 else cam[i][2]-.6]); d = p-cam[i][:3]; dist = float(np.linalg.norm(d)); pan = float(np.dot(d, cam[i][3:])/max(dist, 1)); slot = int(tl/.03); quiet[slot] = quiet.get(slot, 0)+1
        if dist > 26 or quiet[slot] > 2: continue
        k = e[-1]; g = -8.5-3*np.log10(max(many, 10)/10); y = pick('kill') if k == 'kill' else pick('mand') if G.random() < .16 else pick('hit'); cue(s, t, slowed(y, rt*G.uniform(.88, 1.14)), g+(3 if k == 'kill' else 0)+G.uniform(-3, 1.5), pan, dist); counts[k] = counts.get(k, 0)+1
for t, g in ((165.02, -9),): put(FX, np.repeat(Y.boom(nx(), 30, 1.1)[:, None], 2, 1), t, db(g))   # the last blow, then stillness
print('cues', sum(counts.values()), flush=True)

# ------------------------------------------------------------------ dialogue
def comp(x, th=-24, ratio=3., att=.004, rel=.12):
    e = np.sqrt(signal.sosfiltfilt(Y.sos('lowpass', 18, 1), x**2).clip(1e-10)); g = np.minimum(0, (th-20*np.log10(e))*(1-1/ratio)); return x*db(g)
LV = dict(vex1=1.0, rhe3=1.5, rhe5=2.0, vex3=.5, nar1=2.5, sco1=.5)
for k, t in LINES.items():
    x, sr = sf.read(f'{V_}/{k}.wav'); x = x if x.ndim == 1 else x.mean(1); assert sr == SR; x = hp(x, 75); x = x+.30*bp(x, 2300, 5200, 1); x = comp(x/np.sqrt((x[np.abs(x) > .02]**2).mean())*.12); a = np.abs(x) > .02; x = x/np.sqrt((x[a]**2).mean())*db(-15.5+LV.get(k, 0)); x = np.tanh(x*1.15)/1.15; s = shot_at(t); z = np.repeat(x[:, None], 2, 1)*.96; pan = dict(aur3=-.10, rhe4=.10, sco1=-.08, sco2=.0, vex3=-.08, rhe6=.08).get(k, 0); z = z*[1-pan, 1+pan]
    put(VOX, z, t); room = 'hall' if k == 'nar1' else A[s][0]; put(send[room], z, t, .34 if room in ('hall', 'cave') else .22)
    if k in ('rhe3', 'rhe5'): put(send['open'], z, t, .5)
# ------------------------------------------------------------------ music
print('music', flush=True); MG = dict(strings=9.5, trem=10., brass=6.5, winds=12., choir=9., perc=12., deep=-14.5); MUS = np.zeros((N, 2), 'f4')
for k, g in MG.items(): y, _ = sf.read(f'{M_}/{k}.wav', dtype='f4'); y = y[:N]; MUS[:len(y)] += y*db(g)
MUS = MUS+.20*verb(MUS, 'hall')
# ------------------------------------------------------------------ levels, ducking, master
def follow(x, att, rel):
    e = np.abs(x).max(1); h = 480; e = e[:len(e)//h*h].reshape(-1, h).max(1); o = np.zeros(len(e)); v = 0.; ka, kr = np.exp(-.01/att), np.exp(-.01/rel)
    for i, q in enumerate(e): v = q+(v-q)*(ka if q > v else kr); o[i] = v
    return np.interp(np.arange(len(x)), np.arange(len(e))*h+h/2, o)
talk = np.zeros(N)
for k, t in LINES.items(): n = sf.info(f'{V_}/{k}.wav').frames; i = int(t*SR); talk[max(0, i-int(.10*SR)):i+n+int(.10*SR)] = 1
talk = np.convolve(np.pad(talk[::48], 80, mode='edge'), np.hanning(161)/np.hanning(161).sum(), 'valid'); talk = np.interp(np.arange(N), np.arange(len(talk))*48, talk)
for k in send: FX += verb(send[k], k)*(.9 if k != 'hall' else 1.)
T_ = np.arange(N)/SR; hush = np.interp(T_, [164.85, 165.35, 166.4, 168.0], [1, db(-17), db(-13), 1])     # after the last horn: silence
bedm = db(np.interp(T_, [0, 141.6, 141.9, 142.9, 143.2, 180], [0, 0, -9, -9, 0, 0]))              # hold our breath before "NOW!"
hit = follow(FX, .004, .16); MUS *= (1/(1+.55*np.clip(hit-.30, 0, 1)))[:, None]; nar = np.interp(T_, [172.4, 173., 176.5, 177.1], [0, -3.5, -3.5, 0]); MUS *= (db(-9.5*talk+nar)*bedm)[:, None]; AMB *= (db(-9.0*talk)*hush*bedm)[:, None]; FX *= (db(-6.5*talk))[:, None]
fade = np.interp(T_, [0, .25, 178.6, 179.95, 180], [0, 1, 1, 0, 0])[:, None]; stems = dict(dialogue=VOX, music=MUS*db(-1.5), effects=FX*db(1.), ambience=AMB*db(2.5))
def limit(x, ceil=db(-1.5), look=.004, rel=.09):
    h = 48; os2 = np.abs(x).max(1); p = os2[:len(x)//h*h].reshape(-1, h).max(1); g = np.minimum(1, ceil/np.maximum(p, 1e-9)); k = int(look*SR/h)+1; g = np.min(np.stack([np.roll(g, -i) for i in range(-1, k+1)]), 0); o = np.ones(len(g)); v = 1.; kr = np.exp(-h/SR/rel)
    for i, q in enumerate(g): v = q if q < v else q+(v-q)*kr; o[i] = v
    return x*np.interp(np.arange(len(x)), np.arange(len(o))*h+h/2, o)[:, None]
gain = float(os.environ.get('MIX_GAIN', -2.6)); mix = sum(stems.values())*fade*db(gain); mix = np.stack([hp(mix[:, c], 26) for c in (0, 1)], 1); mix = limit(np.tanh(mix*.8)/.8); assert len(mix) == N and np.isfinite(mix).all()
sf.write(f'{O_}/mix.wav', mix, SR, 'PCM_24'); [sf.write(f'{O_}/stem_{k}.wav', (v*fade).astype('f4'), SR, 'FLOAT') for k, v in stems.items()]
# ------------------------------------------------------------------ report: is every word clear?
bed = sum(v for k, v in stems.items() if k != 'dialogue'); band = lambda x: bp(x.mean(1), 300, 4500)
for k, t in LINES.items(): i = int(t*SR); n = sf.info(f'{V_}/{k}.wav').frames; a, b = band(VOX[i:i+n]), band(bed[i:i+n]); print(f'{k}: dialogue {10*np.log10((a**2).mean()):.1f} dB, bed {10*np.log10((b**2).mean()):.1f} dB, margin {10*np.log10((a**2).mean()/(b**2).mean()):.1f} dB')
for k, v in stems.items(): print(k, [round(10*np.log10((v[i*10*SR:(i+1)*10*SR]**2).mean()+1e-9)) for i in range(18)])
