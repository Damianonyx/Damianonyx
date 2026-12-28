"""Every texture in the film is generated here from noise; nothing is photographed.
usage: python texgen.py <out_dir>"""
import sys, os, numpy as np, cv2
from concurrent.futures import ProcessPoolExecutor
from scipy.spatial import cKDTree

def spec(n, beta, seed, stretch=(1, 1), lo=0, hi=1e9):   # tileable 1/f^beta noise, unit variance
    h, w = (n, n) if np.isscalar(n) else n; rng = np.random.default_rng(seed); fy = np.fft.fftfreq(h)[:, None]*h*stretch[0]; fx = np.fft.rfftfreq(w)[None]*w*stretch[1]; f = np.hypot(fx, fy); f[0, 0] = 1
    a = f**(-beta/2)*(f >= lo)*(f <= hi); a[0, 0] = 0; x = np.fft.irfft2(a*np.exp(2j*np.pi*rng.random(a.shape)), s=(h, w)); return ((x-x.mean())/x.std()).astype('f4')
def worley(n, k, seed, stretch=1.0):                    # tileable: returns F1, F2, id  (tile units)
    rng = np.random.default_rng(seed); p = rng.random((k, 2)); y, x = np.mgrid[0:n, 0:n]/n; t = cKDTree(np.c_[p[:, 0], p[:, 1]*stretch], boxsize=[1, stretch]); d, i = t.query(np.c_[y.ravel(), x.ravel()*stretch], k=2, workers=1); s = np.sqrt(k*1.0)
    return (d[:, 0]*s).reshape(n, n).astype('f4'), (d[:, 1]*s).reshape(n, n).astype('f4'), i[:, 0].reshape(n, n)
ss = lambda a, b, x: (lambda t: t*t*(3-2*t))(np.clip((x-a)/(b-a), 0, 1))
def mix(a, b, t): return np.asarray(a, 'f4')*(1-t[..., None])+np.asarray(b, 'f4')*t[..., None]
def srgb(x): x = np.clip(x, 0, 1); return np.where(x < .0031308, x*12.92, 1.055*x**(1/2.4)-.055)
def save(o, name, lin): cv2.imwrite(f'{o}/{name}.png', (srgb(lin)[..., ::-1]*255+.5).astype('u1'))
def saveh(o, name, h): h = (h-h.min())/(h.max()-h.min()); cv2.imwrite(f'{o}/{name}.png', (h*255).astype('u1'))
norm01 = lambda x: (x-x.min())/(x.max()-x.min())

def soil(o):
    n = 2048; a = spec(n, 2.4, 1); b = spec(n, 1.4, 2, lo=20); f1, f2, i = worley(n, 9000, 3); g1, g2, j = worley(n, 900, 4); rng = np.random.default_rng(5)
    grain = ss(.75, .15, f1)*(rng.random(9000)[i] > .35); peb = ss(.42, .22, g1)*(rng.random(900)[j] > .55); h = .30*a+.25*b+.9*grain+1.5*np.sqrt(np.clip(peb, 0, 1)); fib = np.zeros((n, n), 'f4')
    for k in range(420):                               # root hairs and straw
        p = rng.integers(0, n, 2); an = rng.random()*6.28; pts = [p]
        for _ in range(12): an += rng.normal()*.25; pts.append(pts[-1]+np.array([np.cos(an), np.sin(an)])*rng.uniform(5, 16))
        cv2.polylines(fib, [np.int32(pts)], False, float(rng.uniform(.4, 1)), int(rng.integers(1, 4)), cv2.LINE_AA)
    c = mix((.098, .055, .030), (.235, .150, .085), ss(-1.6, 1.8, a+.5*b)); tone = rng.uniform(.6, 1.6, 9000)[i]; c = c*(1+grain[..., None]*(tone[..., None]-1)*.8); pc = mix((.20, .17, .14), (.42, .33, .23), rng.random(900)[j]); c = c*(1-peb[..., None])+pc*peb[..., None]*(.8+.12*b[..., None])
    c = c*(1-fib[..., None]*.8)+np.array((.40, .28, .13), 'f4')*fib[..., None]*.8; c *= (.72+.28*ss(-1.2, .6, h))[..., None]; save(o, 'soil', c); saveh(o, 'soil_h', cv2.GaussianBlur(h+fib*.7, (0, 0), 1.0))
def clay(o):                                            # trowelled saliva-clay: pellets, drips, fine grit
    n = 2048; a = spec(n, 2.4, 111); b = spec(n, 1.4, 112, lo=24); f1, f2, i = worley(n, 5200, 113); g1, g2, j = worley(n, 1300, 114); r = np.random.default_rng(115); pel = np.sqrt(np.clip(1-(f1/.85)**2, 0, 1)); lump = np.sqrt(np.clip(1-(g1/.95)**2, 0, 1)); h = .30*a+.16*b+.55*pel+.75*lump
    c = mix((.100, .055, .030), (.255, .158, .088), ss(-1.4, 2.2, a*.8+.5*b+.9*pel-.4)); c *= (r.uniform(.78, 1.22, 5200)[i]*r.uniform(.85, 1.15, 1300)[j]*(.55+.45*ss(.0, .7, pel*.6+lump*.6)))[..., None]; save(o, 'clay', c); saveh(o, 'clay_h', cv2.GaussianBlur(h, (0, 0), .8))
def crack(o):                                           # drought-cracked mud
    n = 2048; w = 26*spec(n, 2.6, 11, lo=2); w2 = 26*spec(n, 2.6, 12, lo=2); f1, f2, i = worley(n, 70, 13); y, x = np.mgrid[0:n, 0:n].astype('f4'); mp = lambda z: cv2.remap(z, (x+w) % n, (y+w2) % n, cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP)
    e = mp(f2-f1); g1, g2, j = worley(n, 600, 14); e2 = mp(g2-g1); a = spec(n, 2.2, 15); b = spec(n, 1.2, 16, lo=30); big = ss(.0, .075, e); small = ss(.0, .05, e2)*.35+.65; curl = ss(.30, .06, e)*.35
    h = big*1.2+curl*big+small*.25+.05*a+.06*b; c = mix((.23, .145, .082), (.40, .275, .165), ss(-1.8, 1.8, a+.35*b)); c *= (.16+.84*big*small)[..., None]*(1+.25*curl*big)[..., None]; save(o, 'crack', c); saveh(o, 'crack_h', h)
def bark(o):
    n = 2048; w = 40*spec(n, 2.8, 21, (1, 1), lo=1); r1 = spec(n, 2.0, 22, (.22, 1.6), lo=3); r2 = spec(n, 1.8, 23, (.30, 1.5), lo=12); f1, f2, i = worley(n, 260, 24, 3.6); y, x = np.mgrid[0:n, 0:n].astype('f4'); mp = lambda z: cv2.remap(z, (x+w) % n, y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP)
    pl = mp(ss(.02, .32, f2-f1)); rid = 1-np.abs(mp(r1))*.7; fi = mp(r2); b = spec(n, 1.3, 25, lo=30); h = pl*1.1+rid*.45+fi*.12+b*.05; hn = ss(.2, 1.9, h)
    c = mix((.045, .026, .016), (.255, .170, .110), hn); moss = ss(.5, 1.6, spec(n, 2.4, 26)+.4*hn); c = mix(c, np.array((.10, .125, .035)), moss*.45); c *= (1+.16*b)[..., None]; save(o, 'bark', c); saveh(o, 'bark_h', h)
def leaf(o):
    H, W = 1024, 1024; u, v = np.meshgrid(np.linspace(0, 1, W), np.linspace(-1, 1, H)); a = spec((H, W), 2.2, 31); b = spec((H, W), 1.2, 32, lo=20); av = np.abs(v); mid = np.exp(-(v/(.022*(1.3-u)))**2); s = (u*9-av*3.1+.12*a) ; d = np.abs((s % 1)-.5); side = ss(.07, .01, d*(1+av*.4))*ss(1.0, .75, av); f1, f2, i = worley(1024, 2600, 33); cell = ss(.12, .0, f2-f1)
    vein = np.clip(mid+.75*side+.22*cell, 0, 1); base = mix((.13, .20, .035), (.24, .30, .06), ss(-1.5, 1.5, a)); c = mix(base, (.42, .42, .16), vein*.7); brown = ss(.4, 1.7, a+1.1*av+.3*b); save(o, 'leaf_green', mix(c, np.array((.27, .15, .05)), brown*.65))
    dry = mix((.21, .095, .032), (.44, .235, .085), ss(-1.6, 1.6, a+.3*b)); dry = mix(dry, np.array((.55, .37, .18)), vein*.55); spot = ss(1.2, 2.0, spec((H, W), 1.9, 34, lo=5)); dry = dry*(1-.7*spot[..., None]); save(o, 'leaf_dry', dry); saveh(o, 'leaf_h', cv2.GaussianBlur(vein+.10*a, (0, 0), 1.2))
def grass(o):
    H, W = 1024, 256; u = np.linspace(-1, 1, W)[None]; a = spec((H, W), 2.0, 41, (.25, 1)); b = spec((H, W), 1.0, 42, (.03, 1), lo=2); y = np.linspace(1, 0, H)[:, None]; st = .5+.5*np.cos(u*np.pi*11); mid = np.exp(-(u/.07)**2)
    g = mix((.085, .150, .022), (.20, .27, .05), ss(-1.5, 1.5, a+.7*b)); dry = mix((.40, .275, .10), (.58, .43, .19), ss(-1.5, 1.5, a+.8*b)); t = ss(.35, 1.15, y+.22*a); c = mix(g, dry, 0*t)*(1-t[..., None])+dry*t[..., None]; c *= (.80+.20*st+.25*mid)[..., None]; save(o, 'grass', c)
    d2 = dry*(.78+.22*st+.2*mid)[..., None]; d2 = mix(d2, np.array((.20, .10, .035)), ss(1.0, 2.0, a)*.7); save(o, 'grass_dry', d2)
def wing(o):
    H, W = 512, 1024; u, v = np.meshgrid(np.linspace(0, 1, W), np.linspace(0, 1, H)); rng = np.random.default_rng(51); p = rng.random((95, 2))*[1.05, 1]; p[:, 1] = 1-(1-p[:, 1])**1.2; t = cKDTree(p*[2.0, 1]); d, i = t.query(np.c_[u.ravel()*2.0, v.ravel()], k=2); e = (d[:, 1]-d[:, 0]).reshape(H, W); im = ss(.018, .004, e)*.62
    L = np.zeros((H, W), 'f4')
    for v0, v1, v2, w in ((.03, .02, .16, 9), (.09, .08, .30, 6), (.17, .22, .52, 5), (.24, .42, .78, 5), (.32, .62, .97, 4)):
        q = np.linspace(0, 1, 60); y = (1-q)**2*v0+2*q*(1-q)*v1+q*q*v2; cv2.polylines(L, [np.int32(np.c_[q*W, y*H])], False, 1.0, w, cv2.LINE_AA)
    im = np.maximum(im, L); im = np.maximum(im, ss(.03, .0, v)); im = cv2.GaussianBlur(im, (0, 0), 1.1); film = .20+.06*spec((H, W), 2, 52); im = np.clip(np.maximum(im, film), 0, 1); im = np.maximum(im, .55*np.exp(-((u-.72)/.05)**2-((v-.05)/.07)**2)); cv2.imwrite(f'{o}/wing.png', (im[::-1]*255).astype('u1'))
def wax(o):
    n = 1024; a = spec(n, 2.4, 61); b = spec(n, 1.6, 62, lo=12); save(o, 'wax', mix((.46, .205, .028), (.86, .50, .115), ss(-1.8, 1.8, a+.5*b))); saveh(o, 'wax_h', a*.5+b*.5)
def moss(o):
    n = 1024; f1, f2, i = worley(n, 7000, 71); a = spec(n, 2.2, 72); t = np.random.default_rng(73).uniform(.6, 1.4, 7000)[i]; save(o, 'moss', mix((.045, .070, .012), (.17, .21, .045), ss(-1.4, 1.6, a))*(t*ss(1.0, .1, f1)+.25)[..., None]); saveh(o, 'moss_h', 1-f1)
def sky(o):                                             # HDR surround: canopy with bright gaps, warm haze on the horizon
    H, W = 512, 1024; el = np.linspace(np.pi/2, -np.pi/2, H)[:, None]; az = np.linspace(-np.pi, np.pi, W)[None]
    for name, seed, top, gap, hor, gnd, k in (('day', 81, (.10, .15, .05), (2.6, 2.7, 2.4), (1.15, .92, .60), (.12, .075, .04), 1.0), ('storm', 82, (.028, .030, .034), (.42, .46, .56), (.42, .30, .22), (.05, .035, .025), .55), ('dusk', 83, (.055, .040, .032), (2.2, 1.25, .60), (1.9, .85, .30), (.09, .05, .03), .8), ('gold', 84, (.16, .15, .05), (3.8, 3.1, 1.9), (2.4, 1.6, .80), (.15, .09, .045), 1.1)):
        a = spec((H, W), 1.9, seed, (1, 1)); b = spec((H, W), 1.1, seed+9, lo=25); g = ss(.55, 1.1, a*.7+b*.45+.35*np.sin(el)); up = ss(.02, .55, el); c = mix(np.broadcast_to(np.asarray(hor, 'f4'), (H, W, 3)), np.asarray(top, 'f4')*(1+.4*b[..., None]), up*np.ones((H, W), 'f4')); c = mix(c, np.asarray(gap, 'f4'), g*(.25+.75*up)); tr = ss(.9, 1.5, spec((1, W), 1.0, seed+5, lo=6)); c = c*(1-.65*tr[..., None]*ss(.7, .1, np.abs(el))[..., None]); c = mix(c, np.asarray(gnd, 'f4'), ss(.03, -.10, el)*np.ones((H, W), 'f4'))
        cv2.imwrite(f'{o}/sky_{name}.hdr', cv2.GaussianBlur(np.maximum(c, 0), (0, 0), 1.2)[..., ::-1].astype('f4'))
def smoke(o):                                           # billowing puffs used by the soft-particle pass
    n = 256; y, x = np.mgrid[-1:1:n*1j, -1:1:n*1j]; r = np.hypot(x, y); A = []
    for s in range(8): a = spec(n, 2.6, 90+s, lo=2); b = spec(n, 1.8, 190+s, lo=6); d = ss(1.0, .15, r*(1+.22*a)+.10*b); A.append((np.clip(d*(.75+.22*a+.12*b), 0, 1)*255).astype('u1'))
    np.save(f'{o}/smoke.npy', np.stack(A))
if __name__ == '__main__':
    o = sys.argv[1]; os.makedirs(o, exist_ok=True); os.environ['OPENCV_IO_ENABLE_OPENEXR'] = '1'
    with ProcessPoolExecutor(4) as ex: [f.result() for f in [ex.submit(g, o) for g in (soil, clay, crack, bark, leaf, grass, wing, wax, moss, sky, smoke)]]
    print(sorted(os.listdir(o)))
