"""Sound-effect synthesis for BUG LIFE. No samples: every sound is built here from
oscillators, noise, resonators and tiny grains. All functions return mono float32 at 48 kHz."""
import numpy as np
from scipy import signal
SR = 48000
sos = lambda kind, f, o=2: signal.butter(o, np.asarray(f, float)/(SR/2), kind, output='sos')
def bp(x, lo, hi, o=2): return signal.sosfilt(sos('bandpass', (lo, hi), o), x)
def lp(x, f, o=2): return signal.sosfilt(sos('lowpass', min(f, SR*.49), o), x)
def hp(x, f, o=2): return signal.sosfilt(sos('highpass', f, o), x)
T = lambda d: np.arange(int(d*SR))/SR
def nz(x, pk=1.): return (x/(np.abs(x).max()+1e-9)*pk).astype('f4')
def slow(r, d, hz):                                 # smooth random curve, unit variance
    k = max(4, int(d*hz)+4); return np.interp(np.linspace(0, k-1, int(d*SR)), np.arange(k), signal.resample(r.normal(size=k), k))
def env(d, a, dec, p=1.):                            # attack, then exponential decay
    t = T(d); return np.minimum(t/max(a, 1e-4), 1)**p*np.exp(-np.maximum(t-a, 0)/dec)
def modes(r, d, fs, decs, amps):                     # struck body: a bank of damped resonances
    t = T(d); return sum(a*np.exp(-t/k)*np.sin(2*np.pi*f*t+r.uniform(0, 6)) for f, k, a in zip(fs, decs, amps))
def grains(r, d, rate, kern, shape=None):            # poisson grains; `rate` per second, may be a curve
    n = int(d*SR); lam = np.broadcast_to(np.asarray(rate, float), (n,)) if np.ndim(rate) < 1 else np.interp(np.linspace(0, 1, n), np.linspace(0, 1, len(rate)), rate); y = np.zeros(n)
    m = r.random(n) < lam/SR; idx = np.nonzero(m)[0]; amp = r.lognormal(0, .7, len(idx)); which = r.integers(0, len(kern), len(idx))
    for j, k in enumerate(kern):
        s = np.zeros(n); s[idx[which == j]] = amp[which == j]*r.choice([-1, 1], (which == j).sum()); y += signal.oaconvolve(s, k)[:n]
    return y

# ------------------------------------------------------------------ bodies
def click(r, f=2200, k=.004): return modes(r, .05, f*r.uniform(.7, 1.4, 4)*[1, 1.6, 2.3, 3.1], k*r.uniform(.6, 1.3, 4), [1, .6, .4, .2])
def chitin(r, big=1.):                                # shell on shell: dry clack over a small thump
    f = r.uniform(480, 900)/big; d = .28; y = modes(r, d, f*np.array([1, 1.53, 2.17, 2.9, 4.1])*r.uniform(.93, 1.07, 5), .020*big*r.uniform(.6, 1.4, 5), [1, .8, .7, .5, .35]); n = bp(r.normal(size=int(d*SR)), 900, 7000)*env(d, .0005, .008); return nz(y*env(d, .0004, .06)+.8*n+.9*modes(r, d, [95/big, 150/big], [.035, .02], [1, .6]))
def crunch(r, big=1.):
    d = .4; return nz(grains(r, d, [900, 500, 120, 20, 0], [bp(r.normal(size=600), 700, 6000)*np.exp(-np.arange(600)/70) for _ in range(3)])*.5+modes(r, d, [70/big, 112/big], [.07, .04], [1.6, 1.]))
def mandible(r):                                      # two great jaws shutting: scrape, then a hard snap
    d = .5; t = T(d); s = bp(r.normal(size=len(t)), 1800, 6500)*np.clip(t/.12, 0, 1)**2*(t < .13)*.35*(1+.8*np.sign(np.sin(2*np.pi*140*t))); y = s.copy(); c = chitin(r, 1.5); i = int(.13*SR); y[i:i+len(c)] += 1.4*c[:len(y)-i]; return nz(y)
def thud(r, f=58, dec=.16, grit=.4):
    d = dec*5; t = T(d); return nz(np.sin(2*np.pi*(f*t+f*.9*.03*(1-np.exp(-t/.03))))*env(d, .002, dec)+grit*lp(r.normal(size=len(t)), 420)*env(d, .001, dec*.35)*3)
def boom(r, f=36, dec=.8): d = dec*4; t = T(d); return nz(np.tanh(1.8*np.sin(2*np.pi*(f*t+f*1.6*.05*(1-np.exp(-t/.05))))*env(d, .003, dec))+.5*lp(r.normal(size=len(t)), 160)*env(d, .004, dec*.6)*4)
def pebbles(r, d, rate): return nz(grains(r, d, rate, [modes(r, .07, f*np.array([1, 1.7, 2.6]), [.012, .007, .004], [1, .6, .4]) for f in r.uniform(700, 2800, 9)]+[thud(r, 120, .02)[:3000] for _ in range(2)]))
def soil(r, d, rate): return nz(grains(r, d, rate, [bp(r.normal(size=900), a, a*4)*np.exp(-np.arange(900)/r.uniform(60, 200)) for a in r.uniform(250, 1500, 6)]))
def rumble(r, d, lo=22, hi=95):
    y = bp(r.normal(size=int(d*SR)), lo, hi)*(1+.45*slow(r, d, 7)); return nz(np.tanh(y/np.std(y)*.7))
def crack(r, big=1.):                                  # fissure running through dry ground
    d = 1.1*big; a = grains(r, d, [2600, 500, 700, 160, 60, 10], [bp(r.normal(size=700), 900, 8000)*np.exp(-np.arange(700)/50), chitin(r)[:3000]*.5]); y = nz(a)*.9; h = thud(r, 62, .22*big, .8); y[:len(h)] += h[:len(y)]*.9; return nz(y)
def collapse(r, d=2.6):
    c = np.array([0, .8, 1, .8, .55, .35, .2, .08, 0]); e = np.interp(np.linspace(0, 1, int(d*SR)), np.linspace(0, 1, 9), c); y = rumble(r, d, 24, 130)*e*1.0+pebbles(r, d, 420*c)*.55+soil(r, d, 1500*c)*.6
    for _ in range(7): b = thud(r, r.uniform(42, 90), r.uniform(.1, .3), .7); i = int(r.uniform(.02, .6)*d*SR); m = min(len(b), len(y)-i); y[i:i+m] += b[:m]*r.uniform(.3, .8)
    return nz(y)
def impact(r, big=1.):                                 # crash into a formation
    y = np.zeros(int(1.8*SR)); a = [(boom(r, 42/big**.3, .35*big), 1.), (crunch(r, 1.3), .8), (pebbles(r, 1.5, [200, 160, 60, 20, 5]), .5)]+[(chitin(r, r.uniform(.8, 1.6)), .6) for _ in range(5)]
    for k, (b, g) in enumerate(a): i = 0 if k < 2 else int(r.uniform(0, .16)*SR); m = min(len(b), len(y)-i); y[i:i+m] += b[:m]*g
    return nz(np.tanh(y*1.1))
def boulder(r, d=1.4): t = T(d); y = rumble(r, d, 45, 260)*np.sin(np.pi*np.clip(t/d, 0, 1))**.7; y = y*(1+.6*np.sin(2*np.pi*np.cumsum(5+2*slow(r, d, 2))/SR)); h = impact(r, .8)*.8; i = int(.12*SR); y[i:i+len(h)] += h[:len(y)-i]; return nz(y)
def whoosh(r, d=.5, lo=300, hi=2400, pk=.5):
    t = T(d); e = np.where(t < pk*d, (t/(pk*d))**2.2, np.exp(-(t-pk*d)/(d*.16))); x = r.normal(size=len(t)); n = 12; y = np.zeros(len(t)); c = np.linspace(0, 1, n); u = lo+(hi-lo)*e
    for f in np.geomspace(lo*.7, hi*1.3, n): y += bp(x, f*.8, f*1.25)*np.exp(-(np.log(u/f)/.45)**2)
    return nz(y*e)
def rustle(r, d=.8, dens=260): e = np.sin(np.pi*np.linspace(0, 1, 9))**.7; return nz(grains(r, d, dens*e*3, [bp(r.normal(size=int(n)), a, 11000)*np.hanning(int(n)) for a, n in zip(r.uniform(1800, 4200, 6), r.uniform(300, 1700, 6))]))
def cloth(r, d=2.6):
    y = np.zeros(int(d*SR)); x = 0.
    while x < d-.4: w = r.uniform(.10, .24); b = bp(r.normal(size=int(w*SR)), 110, 1500, 1)*np.hanning(int(w*SR))**1.6; i = int(x*SR); y[i:i+len(b)] += b*r.uniform(.5, 1.); x += r.uniform(.16, .34)
    return nz(y+.18*bp(r.normal(size=len(y)), 300, 3000)*(1+.6*slow(r, d, 4)))
def creak(r, d=.7, f=60, body=(420, 780, 1350)):          # stick-slip pulses through a wooden body
    p = np.cumsum(f*(1+.35*slow(r, d, 5)))/SR; x = np.diff(np.floor(p), prepend=0)*r.uniform(.6, 1.2, len(p)); y = sum(signal.sosfilt(sos('bandpass', (b*.93, b*1.07), 1), x)*g for b, g in zip(body, (1, .8, .55))); return nz(y*np.hanning(len(y))**.5)
def snap(r): y = np.zeros(int(.5*SR)); a = crack(r, .4); y[:len(a)] += a[:len(y)]; w = click(r, 1400, .02); y[:len(w)] += w; return nz(y)
def grind(r, d=.16):                                    # one stroke of thorn on stone
    t = T(d); return nz(bp(r.normal(size=len(t)), 2600, 9000)*np.sin(np.pi*t/d)**1.5*(1+.5*np.sin(2*np.pi*r.uniform(80, 130)*t))+.25*bp(r.normal(size=len(t)), 5200, 5900, 2)*np.sin(np.pi*t/d)*2)
def dig(r): d = .24; y = nz(bp(r.normal(size=int(d*SR)), 280, 3200, 1)*env(d, .01, .05)); y += soil(r, d, [500, 900, 300, 60])*.7; h = thud(r, 95, .035); y[:len(h)] += h[:len(y)]*.6; return nz(y)
def step(r, w=1.): d = .16; y = thud(r, 88/w, .026*w)*1.; y = np.pad(y, (0, max(0, int(d*SR)-len(y))))[:int(d*SR)]; y += nz(bp(r.normal(size=len(y)), 1500, 7000)*env(d, .0006, .007))*.45; return nz(y)

# ------------------------------------------------------------------ voices without words
_tab = {k: (lambda p, n=k: sum(np.sin(2*np.pi*p*h+ph)*a for h, a, ph in n))(np.arange(4097)/4096) for k in (tuple((h, 1/h**e, .7*h*h) for h in range(1, m)) for e, m in ((.8, 22), (1.25, 14)))}; WAVE = list(_tab.values())
def osc(f, w=0, p0=0.): p = p0+np.cumsum(f)/SR; q = (p % 1)*4096; i = q.astype(int); a = WAVE[w]; return a[i]+(a[i+1]-a[i])*(q-i)
def buzz(r, d, f0, jit=.02, bright=1., pitch=None):       # one pair of wings
    f = f0*(1+jit*slow(r, d, 9)+jit*.5*slow(r, d, 40)); f = f if pitch is None else f*pitch; y = osc(f, 0, r.random()); return nz(hp(lp(y, 2600*bright, 1), 90)*(1+.25*slow(r, d, 14))+.12*bp(r.normal(size=len(y)), 1500, 6000)*(1+.7*np.sin(2*np.pi*np.cumsum(f)/SR)))
def swarm(r, d, f0, n=26, spread=.13, bright=1., width=1.):   # stereo cloud of wings
    L = np.zeros((int(d*SR), 2)); t = T(d)
    for i in range(n):
        near = r.random()**2.5; f = f0*np.exp(r.normal(0, spread))*(1+.025*slow(r, d, 3)); g = np.exp(.8*slow(r, d, .8))*(.35+near); pan = np.clip(r.uniform(-1, 1)*width+.35*slow(r, d, .5), -1, 1)*np.pi/4+np.pi/4; y = osc(f, 0, r.random())*g*(1+.3*slow(r, d, 16)); L += y[:, None]*np.stack([np.cos(pan), np.sin(pan)], 1)
    L = np.stack([hp(lp(L[:, c], 1900*bright, 1), 80) for c in (0, 1)], 1); return (L/np.std(L)*.12).astype('f4')
def flyby(r, f0=170, v=14., near=.7, d=1.1, side=1, bright=1.3):   # doppler pass, stereo
    t = T(d)-d*.5; x = v*t; R = np.hypot(x, near); vr = v*x/R; f = f0*34/(34+vr); g = near/R; y = buzz(r, d, f0, .02, bright, f/f0)*g**1.1; y += whoosh(r, d, 300, 2600)*.35*g; p = np.clip(side*x/(R+1), -1, 1)*np.pi/4+np.pi/4; w = np.hanning(len(t))**.25; return (y[:, None]*np.stack([np.cos(p), np.sin(p)], 1)*w[:, None]).astype('f4')
VOW = {'a': (720, 1180, 2600), 'o': (500, 850, 2400), 'e': (480, 1850, 2550), 'r': (560, 1050, 1700)}
def throat(r, d, f, v='a', rasp=.35, e=None):
    t = T(d); f = np.interp(t, np.linspace(0, d, len(f)), f)*(1+.02*slow(r, d, 8)+.012*np.sin(2*np.pi*6*t)); x = osc(f, 1, r.random())+rasp*r.normal(size=len(t))*(1+np.sin(2*np.pi*np.cumsum(f)/SR)); x = x*(1+rasp*np.sign(np.sin(np.pi*np.cumsum(f)/SR))*.6)
    y = sum(signal.sosfilt(sos('bandpass', (b*.86, b*1.16), 1), x)*g for b, g in zip(VOW[v], (1, .7, .35))); y = y+.12*lp(x, 420, 1); return nz(y*(np.sin(np.pi*np.linspace(0, 1, len(t))**.55)**.6 if e is None else np.interp(t, np.linspace(0, d, len(e)), e)))
def crowd(r, d, n=34, lo=110, hi=300, rise=.25, hold=.6):     # hundreds of throats: a battle cry, stereo
    L = np.zeros((int(d*SR)+SR, 2))
    for i in range(n):
        dd = d*r.uniform(.6, 1.); f0 = np.exp(r.uniform(np.log(lo), np.log(hi))); y = throat(r, dd, f0*np.array([.82, 1+rise*r.uniform(.4, 1), 1.02+rise*.6, .95, .74]), r.choice(['a', 'a', 'e', 'o']), r.uniform(.3, .8)); i0 = int(r.uniform(0, max(d-dd, .02)+.10)*SR); p = r.uniform(0, np.pi/2); g = r.uniform(.3, 1)
        m = min(len(y), len(L)-i0); L[i0:i0+m] += y[:m, None]*g*[np.cos(p), np.sin(p)]
    L = np.stack([lp(hp(L[:, c], 130), 5200) for c in (0, 1)], 1); return (L/np.abs(L).max()).astype('f4')
def roar(r, d=1.3): t = T(d); y = throat(r, d, [92, 150, 170, 128, 74], 'r', .9, [0, 1, 1, .8, .35, 0])+.7*throat(r, d, [184, 300, 335, 262, 150], 'e', 1., [0, .6, 1, .7, .2, 0])+.35*buzz(r, d, 128)*np.sin(np.pi*t/d); return nz(np.tanh(1.7*y))
def horn(r, d=1.8, f=146.8, up=1.4983):                      # curled seed-pod war horn: a fifth, rising
    t = T(d); g = f*np.where(t < d*.36, 1, up)*(1+.004*np.sin(2*np.pi*5.2*t)*np.clip(t-.4, 0, 1)); g = signal.sosfiltfilt(sos('lowpass', 14, 1), g); y = osc(g, 1)+.6*osc(g*1.003, 1, .3); e = np.clip(t/.06, 0, 1)*np.clip((d-t)/.30, 0, 1); return nz(lp(y, 1700, 2)*e*(1-.35*np.exp(-((t-d*.36)/.03)**2))+.05*bp(r.normal(size=len(t)), 500, 2500)*e)
def hiss(r, d=.9): t = T(d); return nz(bp(r.normal(size=len(t)), 2600, 9500, 1)*np.interp(t, [0, .06, d*.6, d], [0, 1, .5, 0])*(1+.5*np.sin(2*np.pi*46*t)))
def shimmer(r, d=2.4, root=293.66): t = T(d); y = sum(np.sin(2*np.pi*root*m*t*(1+r.normal(0, .0008))+r.uniform(0, 6))*np.sin(np.pi*np.clip((t-r.uniform(0, .5))/(d-.5), 0, 1))**1.5/m**.5 for m in (2, 3, 4, 5, 6, 8, 9, 12)); return nz(y)

# ------------------------------------------------------------------ places (20 s stereo loops)
def st(f, r, *a): return np.stack([f(np.random.default_rng(r.integers(1 << 30)), *a) for _ in (0, 1)], 1)
def wind(r, d, lo=140, hi=900, gust=1.):
    x = r.normal(size=int(d*SR)); m = slow(r, d, .5)*gust; y = sum(bp(x, f*.8, f*1.25, 1)*np.exp(-(np.log(f/(np.sqrt(lo*hi)*np.exp(.5*m)))/.7)**2) for f in np.geomspace(lo, hi, 7)); return (y*np.exp(.45*m)/np.std(y)*.1).astype('f4')
def chirp(r, kind):
    if kind == 0: d = r.uniform(.07, .13); t = T(d); f = np.interp(t, [0, d*.4, d], [3300, 4600, 3500])*r.uniform(.85, 1.15); return np.sin(2*np.pi*np.cumsum(f)/SR)*np.hanning(len(t))
    if kind == 1: d = .30; t = T(d); f = np.interp(t, [0, d], [2900, 2100])*(1+.05*np.sin(2*np.pi*28*t)); return np.sin(2*np.pi*np.cumsum(f)/SR)*np.hanning(len(t))
    d = .5; t = T(d); return np.sin(2*np.pi*np.cumsum(np.interp(t, [0, .2, .5], [740, 860, 700]))/SR)*np.hanning(len(t))*.8
def birds(r, d, rate):
    y = np.zeros((int(d*SR)+SR*2, 2)); x = r.uniform(0, 1)
    while x < d:
        k = int(r.integers(0, 3)); g = r.uniform(.15, 1.); p = r.uniform(0, np.pi/2); u = x
        for _ in range(int(r.integers(2, 6))): c = chirp(r, k)*g; i = int(u*SR); m = min(len(c), len(y)-i); y[i:i+m] += c[:m, None]*[np.cos(p), np.sin(p)]; u += r.uniform(.11, .2)*(1+k)
        x += r.exponential(1/rate)+.4
    return y[:int(d*SR)]*.1
def crickets(r, d):
    y = np.zeros((int(d*SR), 2)); t = T(d)
    for i in range(9): f = r.uniform(3900, 5400); gate = (np.sin(2*np.pi*r.uniform(26, 34)*t+r.uniform(0, 6)) > .1)*(np.sin(2*np.pi*r.uniform(.8, 1.9)*t+r.uniform(0, 6)) > -.1); p = r.uniform(0, np.pi/2); y += (np.sin(2*np.pi*f*t)*lp(gate.astype(float), 160, 1))[:, None]*[np.cos(p), np.sin(p)]*r.uniform(.2, 1)
    return y*.012
def feet(r, d, rate, unison=0., hz=2.2, w=1.):           # an army walking: thousands of six-legged ticks, a common pulse under them
    n = int(d*SR); t = T(d); pulse = np.exp(-((t*hz) % 1)/.16)*unison+(1-unison)*.6; lam = np.interp(np.linspace(0, 1, 4000), np.linspace(0, 1, n), pulse)*rate; K = [step(r, w*r.uniform(.6, 1.2))*r.uniform(.3, 1) for _ in range(6)]+[click(r, r.uniform(1300, 3600), .003)*.35 for _ in range(6)]; y = grains(r, d, lam, K)
    if unison:
        for k in range(int(d*hz)): h = thud(r, 66, .07, .7)*unison*np.sqrt(rate)*.5*r.uniform(.85, 1.1); i = int(k/hz*SR); m = min(len(h), n-i); y[i:i+m] += h[:m]
    return (y/np.std(y)*.1).astype('f4')
def melee(r, d):                                           # a battle heard from inside it
    n = int(d*SR); y = np.zeros((n, 2)); K = [chitin(r, r.uniform(.8, 1.7)) for _ in range(9)]+[crunch(r) for _ in range(3)]+[mandible(r) for _ in range(3)]
    for _ in range(int(d*24)): k = K[r.integers(len(K))]; i = r.integers(0, n-len(k)); g = r.random()**2; p = r.uniform(0, np.pi/2); y[i:i+len(k)] += lp(k, 900+5000*g, 1)[:, None]*(.1+g)*[np.cos(p), np.sin(p)]
    for _ in range(int(d*1.3)): c = crowd(r, r.uniform(.7, 1.5), 7, 120, 330, r.uniform(-.1, .4)); i = r.integers(0, max(1, n-len(c))); m = min(len(c), n-i); y[i:i+m] += c[:m]*r.uniform(.15, .5)
    return (y/np.std(y)*.1).astype('f4')
def loop(y, x=.6):                                          # seamless: crossfade the tail into the head
    k = int(x*SR); w = np.linspace(0, 1, k)[:, None]**.5; z = y[:-k].copy(); z[:k] = y[:k]*w+y[-k:]*w[::-1]; return z.astype('f4')
def places(seed=5, d=14.6):
    R = lambda k: np.random.default_rng(seed*100+k); c = lambda y: loop(np.asarray(y)); r = R
    return dict(forest=c(st(wind, r(1), d, 180, 1100, .7)*.5+crickets(r(2), d)+birds(r(3), d, .22)*.35), storm=c(st(wind, r(4), d, 90, 700, 1.4)), garden=c(st(wind, r(5), d, 300, 1500, .6)*.35+birds(r(6), d, 1.5)*.8+crickets(r(7), d)*.25),
        cave=c(np.stack([lp(r(8+i).normal(size=int(d*SR)), 170, 2)*1.6 for i in (0, 1)], 1)*.6+st(wind, r(10), d, 70, 260, .8)*.5), hive=c(swarm(r(11), d, 118, 30, .10, .42)+swarm(r(12), d, 236, 16, .06, .5)*.4), swarmW=c(swarm(r(13), d, 172, 40, .17, 1.35)), swarmB=c(swarm(r(14), d, 226, 34, .10, .85)),
        march=c(st(feet, r(15), d, 420, .8, 2.2, 1.)), run=c(st(feet, r(16), d, 900, .15, 3.4, 1.1)), work=c(st(feet, r(17), d, 160, 0., 2., .7)*.7+np.stack([soil(r(18+i), d, 220) for i in (0, 1)], 1)*.35), battle=c(melee(r(20), d)))
