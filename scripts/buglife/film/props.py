"""Things the colonies make and break, plus the sets outside the battlefield."""
import numpy as np
import bl, sets, insects as I, sdf
from sdf import *
from mathx import *
from sets import A3, add, tube, grid, scatter, stone, twig, fallen_leaf, litter, MAT
from acts import *
IM = I.M
def imesh(m, mat): return dict(m, m=np.full(len(m['t']), IM[mat], 'i4'))
def ibl(name, m, mat): return bl.to_mesh(name, imesh(m, mat))

# ------------------------------------------------------------------ props
class Cloth:
    """the Legion's banner: a crimson petal on a thorn staff; the wave travels down the cloth"""
    def __init__(s, base, q=None, L=3.4, H=2.1, n=72, wind=1., speed=1., name='banner', rise=None):
        def wave(ph):
            def f(u, v): a = u**1.2*wind; y = .34*a*np.sin(6.2*u-ph)+.10*a*np.sin(11*u-2*ph+v*2); z = H*(v*(1-.35*u*(1-abs(1)*0))-.06*u*np.sin(3*u-ph)); return -(u*L*(1-.10*wind)), y+.05*np.sin(v*5+ph)*a, z-.10*u*u*H
            m = grid(np.linspace(0, 1, 130), np.linspace(-.5, .5, 78), f); u, v = m['uv'][:, 0], m['uv'][:, 1]-.5; X_ = (u-.42)*L; Y_ = v*H*(1-.35*u); e = np.hypot(X_, Y_); ring = np.abs(e-.80) < .055; mand = (np.abs(np.hypot(X_, np.abs(Y_)-.06)-.40) < .075*np.clip(1.25+X_*1.6, .25, 1)) & (X_ > -.42) & (np.abs(Y_) > .07); star = mand | (np.hypot(X_-.36, Y_) < .15) | ((np.abs(Y_) < .035) & (X_ < .3) & (X_ > -.66)); edge = (np.abs(v) > .46) | (u > .97)
            c = np.where((ring | star)[:, None], A3(.95, .62, .16), np.where(edge[:, None], A3(.10, .015, .012), A3(.62, .012, .010))); m['c'] = (c*(1+.25*np.sin(u*40+v*9)*.3)[:, None]).astype('f4'); return bl.to_mesh(f'{name}_{ph:.3f}', dict(m, m=np.zeros(len(m['t']), 'i4')), [MAT['cloth']()])
        s.n = n; s.ins = bl.Instancer(name, [wave(2*np.pi*i/n) for i in range(n)], 1); T = CLK.T; s.p = np.broadcast_to(np.asarray(base, float), (T, 3)); s.q = np.broadcast_to([1., 0, 0, 0] if q is None else q, (T, 4)); s.v = speed; s.ins.track[:] = False
    def update(s, f): s.ins.put([int(CLK.t[f]*s.v*s.n*.9) % s.n], s.p[f], s.q[f], 1.)
def staff(h=6.5): m = tube([(0, 0, 0), (.05, .02, h*.35), (-.04, .03, h*.7), (0, 0, h)], [.13, .11, .09, .07], 12, 40, disp_=lambda t, a: .12*np.sin(a*4+t*30)); m['c'][:] = A3(.24, .12, .06); th = loft([(h-.1, .10), (h+.3, .15), (h+1.2, 1e-3)], 14); th = xform(th, qy(-np.pi/2)); th['c'] = np.broadcast_to(A3(.75, .10, .05), th['v'].shape).copy(); return join(m, th)
def map_table():
    """slab of bark carved with the lie of the land"""
    n = 230; x = np.linspace(-2.1, 2.1, n); y = np.linspace(-1.45, 1.45, int(n*.7)); X_, Y_ = np.meshgrid(x, y, indexing='ij'); h = .035*fbm2(X_*1.2, Y_*6, 4, 4); g = lambda d, w: np.exp(-(d/w)**2); k = np.zeros_like(X_)
    k = np.maximum(k, g(np.abs(np.hypot(X_-1.25, Y_)-.34), .022)); k = np.maximum(k, g(np.abs(np.hypot(X_-1.25, Y_)-.20), .018))                                        # fortress
    k = np.maximum(k, g(np.abs(np.hypot(X_+.25, Y_-1.05)-.24), .022)); k = np.maximum(k, g(np.abs(X_+.36+.05*np.sin(Y_*9)), .018)*(Y_ > .15)*(Y_ < .85)); k = np.maximum(k, g(np.abs(X_+.12+.05*np.sin(Y_*8+1)), .018)*(Y_ > .15)*(Y_ < .85))       # tree and passage
    for i in range(3): yy = -.45+.40*i; k = np.maximum(k, g(np.abs(Y_-yy-.12*np.sin(X_*1.7)), .017)*(X_ > -1.45)*(X_ < .72)); k = np.maximum(k, g(np.abs(np.abs(Y_-yy-.12*np.sin(.72*1.7))-(.72-X_)*.6), .018)*(X_ > .52)*(X_ < .73))
    for i in range(16): a = i*.392; k = np.maximum(k, g(np.hypot(X_+1.6+.20*np.cos(a), Y_+.2+.20*np.sin(a)), .024))
    edge = (np.abs(X_)/2.1)**6+(np.abs(Y_)/1.45)**6+.18*fbm2(X_*2, Y_*2, 8, 3); Z_ = h-.045*k-.35*np.clip(edge-.72, 0, 1); m = grid(x, y, lambda u, v: (u, v, Z_)); m['c'] = (A3(.42, .25, .13)*(1+.35*fbm2(X_*1.4, Y_*9, 6, 4)).ravel()[:, None]*(1-.82*k.ravel()[:, None])).astype('f4'); return m
def catapult_parts():
    w = lambda *a, r=.12: tube(a, [r, r*.9, r*.8], 10, 14, disp_=lambda t, b: .10*np.sin(b*4+t*20)); f = [w((-1.6, s*.75, .16), (0, s*.75, .2), (1.9, s*.75, .16), r=.17) for s in (1, -1)]+[w((x, -.95, .22), (x, 0, .26), (x, .95, .22), r=.13) for x in (-1.3, .2, 1.6)]+[w((-.5, s*.75, .15), (-.05, s*.72, 1.1), (.18, s*.7, 1.9), r=.13) for s in (1, -1)]+[w((1.1, s*.75, .15), (.6, s*.72, 1.1), (.18, s*.7, 1.9), r=.12) for s in (1, -1)]+[w((.18, -.95, 1.9), (.18, 0, 1.92), (.18, .95, 1.9), r=.13)]; b = join(*f); b['c'] = np.broadcast_to(A3(.27, .16, .08), b['v'].shape)*(1+.4*fbm2(b['v'][:, 0]*3, b['v'][:, 1]*3+b['v'][:, 2]*4, 2))[:, None]; b['c'] = b['c'].astype('f4')
    a = join(w((.9, 0, 0), (-.8, 0, .02), (-2.5, 0, .05), r=.12), xform(paint(loft([(-.42, .10), (-.34, .36), (0, .46), (.02, .42), (-.24, .30), (-.3, 1e-3)], 18), (.33, .20, .10)), qy(-np.pi/2), (-2.55, 0, .32)), xform(dict(stone(3, 16), v=stone(3, 16)['v']*.55), qx(0.), (.95, 0, -.20))); a['c'] = np.where(a['c'].mean(1, keepdims=True) > .9, A3(.30, .18, .09), a['c']).astype('f4'); return b, a
def bark_slab(seed=0, h=5.2, w=4.2):
    """a broken plate of bark standing in the ground"""
    f = disp(box((0, 0, h*.42), (.34, w/2, h/2), .22), lambda p: .22*fbm2(p[:, 1]*1.8, p[:, 2]*.5+p[:, 0], seed, 4)+.10*np.sin(p[:, 1]*7+2*fbm2(p[:, 1], p[:, 2]*.6, 3))); jag = lambda p: p[:, 2]-(h*.80+1.1*fbm2(p[:, 1]*1.3, 0*p[:, 1]+seed, 9, 3)+.25*np.sin(p[:, 1]*9)); m = mesh(lambda p: np.maximum(f(p), jag(p)).astype('f4'), (-1.1, -w/2-.7, -.9), (1.1, w/2+.7, h+1.4), 90, .5); m['c'] = (A3(1.35, 1.1, .85)*(.35+.65*m['ao'][:, None])).astype('f4'); return m
def crust(center, R, n=95, seed=0, thick=.75):
    """break a disc of ground into Voronoi plates; returns (mesh list, centres)"""
    from scipy.spatial import Voronoi
    r = np.random.default_rng(seed); a = r.uniform(0, 6.28, n); q = np.sqrt(r.random(n))*R*1.05; p = np.c_[np.cos(a)*q, np.sin(a)*q]
    p = separate(p, R*1.5/np.sqrt(n), 20); ring = np.c_[np.cos(np.linspace(0, 6.28, 40)), np.sin(np.linspace(0, 6.28, 40))]*R*1.25; V = Voronoi(np.r_[p, ring]); M_, C_ = [], []
    for i in range(n):
        g = V.regions[V.point_region[i]]
        if -1 in g or len(g) < 3: continue
        c = V.vertices[g]; o = c.mean(0); c = c[np.argsort(np.arctan2(c[:, 1]-o[1], c[:, 0]-o[0]))]
        if np.linalg.norm(o) > R*1.02 or np.abs(c).max() > R*1.6: continue
        k = 26; s = np.linspace(0, len(c), k, endpoint=False); i0 = s.astype(int); f = (s-i0)[:, None]; e = c[i0]*(1-f)+c[(i0+1) % len(c)]*f; e = (e-o)*.985+o; e += r.normal(0, .035, e.shape); P = [[*o, 0]]; rings = [(.5, 0), (.93, 0), (1., -.05), (.97, -thick*.5), (.72, -thick), (.3, -thick*1.25)]
        for sc, z in rings: P += [[*(o+(x-o)*sc), z+(r.normal(0, .05) if z < -.1 else 0)] for x in e]
        P = np.array(P); T = [(0, 1+j, 1+(j+1) % k) for j in range(k)]
        for b in range(len(rings)-1): T += [t for j in range(k) for t in ((1+b*k+j, 1+(b+1)*k+j, 1+(b+1)*k+(j+1) % k), (1+b*k+j, 1+(b+1)*k+(j+1) % k, 1+b*k+(j+1) % k))]
        P[:, 2] += np.where(P[:, 2] > -.1, .05*fbm2(P[:, 0]*1.2, P[:, 1]*1.2, 3), 0); P[:, :2] -= o; m = finish(P, np.array(T)); m['c'] = np.where(P[:, 2:3] > -.04, A3(.95, .9, .85), A3(.50, .38, .28)).astype('f4'); m['mask'] = np.full(len(P), .15, 'f4'); me = bl.to_mesh(f'plate{i}', dict(m, m=np.zeros(len(T), 'i4')), [MAT['ground']()]); at = me.attributes.new('Mask', 'FLOAT', 'POINT'); at.data.foreach_set('value', m['mask']); M_.append(me); C_.append(o)
    return M_, np.array(C_)+np.asarray(center, float)
def mound(r=1.5, seed=0):
    """spoil heap around a tunnel mouth, open at the top"""
    f = lambda p: smin(np.maximum(np.hypot(np.hypot(p[:, 0], p[:, 1])-r*1.05, p[:, 2]*1.15)-r*.55, -1e3), 9., .1)+.16*fbm2(p[:, 0]*2, p[:, 1]*2+p[:, 2], seed, 4); m = mesh(lambda p: f(p).astype('f4'), (-r*2, -r*2, -.6), (r*2, r*2, r), 60, .5); m['c'] = (A3(1.1, .80, .56)*(.35+.65*m['ao'][:, None])).astype('f4'); d = grid(np.linspace(0, 1, 6), np.linspace(0, 6.2832, 30), lambda u, v: (u*r*.95*np.cos(v), u*r*.95*np.sin(v), .10+0*u)); d['c'][:] = .012; return m, d
def flower(x, y, z0, h, R, tilt=(0., 0.), petals=17, seed=0, col=(.95, .92, .86)):
    r = np.random.default_rng(seed); st = tube([(x-.6, y, z0-1), (x-.3, y+.3, z0+h*.5), (x, y, z0+h)], [.34, .28, .25], 12, 26); st['c'][:] = A3(.20, .30, .07); q = ypr(tilt[0], tilt[1]); P = []
    for i in range(petals):
        a = 6.2832*i/petals+r.normal(0, .05); L = R*r.uniform(.9, 1.08); c = r.uniform(-.12, .22); m = grid(np.linspace(0, 1, 16), np.linspace(-1, 1, 7), lambda u, v: ((.22+.78*u)*L, v*L*.17*np.sin(np.pi*np.clip(u*.92+.07, 0, 1))**.55, L*(c*u*u-.10*u)+.05*L*v*v+.012*L*np.cos(v*9))); m['c'] = (A3(*col)*(1-.35*(1-sstep(0, .35, m['uv'][:, 0:1])))).astype('f4'); P.append(xform(m, qz(a)))
    p = xform(join(*P), q, (x, y, z0+h)); n = 420; k = np.arange(n); rr = np.sqrt((k+.5)/n)*R*.27; a = k*2.39996; f = [sdf.sphere(.055*R/3.2, 8, 6)]; C_ = np.c_[rr*np.cos(a), rr*np.sin(a), .12*R*(1-(rr/(R*.27))**2)]; d = scatter(f, np.zeros(n, int), C_, np.tile([1., 0, 0, 0], (n, 1)), np.r_[r.uniform(.8, 1.3, n)], np.where((rr > R*.17)[:, None], A3(1.0, .52, .03), A3(.80, .62, .06))*r.uniform(.7, 1.1, (n, 1))) if False else None
    b = paint(sphere(1., 24, 16), (1, 1, 1)); b['v'] = (b['v']*[R*.27, R*.27, R*.10]).astype('f4'); ds = scatter([paint(sphere(R*.021, 7, 5), (1, 1, 1))], np.zeros(n, int), C_, np.tile([1., 0, 0, 0], (n, 1)), np.ones(n), np.where((rr > R*.16)[:, None], A3(1.0, .50, .03), A3(.75, .55, .05))*r.uniform(.6, 1.1, (n, 1))); b['c'][:] = A3(.55, .33, .03); return st, p, xform(join(b, ds), q, (x, y, z0+h))

# ------------------------------------------------------------------ the forest between the colonies
def fo_ground(x, y): x = np.asarray(x, float); y = np.asarray(y, float); return 2.2*fbm2(x*.02, y*.02, 21, 3)*sstep(6, 40, np.abs(y))+.35*fbm2(x*.12, y*.12, 22, 3)+5*sstep(40, 130, np.abs(y))
HIVE_TREE = np.array([236., 4.])
@sets.cached
def hive_tree(res=170):
    x, y = 0., 0.; f = U(9., cone((0, 0, -12), (3, 0, 170), 46, 33), *[cone((np.cos(a)*30, np.sin(a)*30, 16), (np.cos(a)*76, np.sin(a)*76, -8), 13, 5) for a in (.6, 1.7, 2.6, 3.7, 4.6, 5.6)]); hol = ell((-34, 0, 44), (26, 11, 20)); lip = ell((-41, 0, 44), (9, 15, 24))
    def h(p): d = f(p); d = smin(d, lip(p), 4.); d = d+1.5*fbm2(np.arctan2(p[:, 1], p[:, 0])*5, p[:, 2]*.02, 5, 4)+.6*np.sin(np.arctan2(p[:, 1], p[:, 0])*24+p[:, 2]*.03); return (-smin(-d, hol(p), 2.5)).astype('f4')
    m = mesh(h, (-84, -84, -6), (60, 84, 150), res, 5.); ins = hol(m['v']) < 2.2; m['c'] = np.where(ins[:, None], A3(2.2, 1.25, .42), A3(1.25, 1.1, .92)*(.25+.75*m['ao'][:, None])).astype('f4'); return m
def forest(flowers=False, seed=4):
    rng = np.random.default_rng(seed); gm = sets.ground_mesh(fo_ground, (-120, -130), (330, 130), 1.6, amp=0); add('ground', gm, 'ground'); far = sets.ground_mesh(lambda x, y: fo_ground(x, y)-3-8*sstep(150, 400, np.hypot(x-100, y)), (-600, -600), (800, 600), 14., amp=0); add('far', far, 'ground')
    T = [(-20, 34, 9), (22, -30, 9), (58, 28, 8), (88, -34, 11), (118, 42, 10), (142, -30, 8), (170, 62, 13), (180, -66, 14), (-40, -58, 14), (40, 84, 14), (10, -96, 16), (130, -110, 18), (140, 120, 18), (70, 130, 18), (-60, 70, 16), (270, 130, 20), (280, -130, 20), (350, 60, 20), (350, -70, 20)]
    if flowers: T = [q for q in T if not (q[1] < 0 and q[0] < 130)]
    ms = [tube([(x-2, y, -8), (x, y, 40), (x+rng.normal(0, 5), y+rng.normal(0, 5), 150), (x, y, 360)], [R*1.7, R*1.05, R*.92, R*.8], 40, 60, disp_=lambda t, a, k=i: .10*np.sin(a*5+t*5+k)+.05*np.sin(a*13-t*9+k)) for i, (x, y, R) in enumerate(T)]; m = join(*ms); m['c'][:] = A3(1.2, 1.05, .9); add('trunks', m, 'bigbark'); h = hive_tree(); add('hivetree', xform(h, qz(0.), (*HIVE_TREE, 0)), 'bigbark')
    tr = lambda x, y, p: np.all([np.hypot(x-a, y-b) > R*1.5 for a, b, R in T], 0) & (np.hypot(x-HIVE_TREE[0], y-HIVE_TREE[1]) > 62); keep = (lambda x, y, p: tr(x, y, p) & (np.abs(y) > 11+5*np.sin(x*.07))) if not flowers else tr
    litter(rng, lambda r, n: np.c_[r.uniform(-70, 215, n), r.normal(0, 26, n)], 2400, 260, 500, 40, fo_ground, keep, 7, 24, 'fo_', dry=.55, leafL=(8, 18), boulder=26, crumbs=0)
    fern(rng, [(x, y) for x, y in zip(rng.uniform(-50, 205, 36), rng.choice([-1, 1], 36)*rng.uniform(12, 46, 36)) if tr(np.array([x]), np.array([y]), 0)[0]]); mu = [(rng.uniform(-40, 200), rng.choice([-1, 1])*rng.uniform(9, 30), i) for i in range(16)]; add('shrooms', join(*[xform(sets.mushroom(8+3*(i % 3), 3.6+.9*(i % 2), i), ypr(i, .08*(i % 3-1)), (x, y, fo_ground(x, y))) for x, y, i in mu]), 'cap'); return fo_ground
def fern(rng, at):
    n = 26; fr = []
    for s in range(3):
        L = 1.; sp = np.stack([np.linspace(0, 1, n), 0*np.linspace(0, 1, n), .85*np.linspace(0, 1, n)-.95*np.linspace(0, 1, n)**2.3], 1); ms = [tube(sp, [.016, .010, .003], 6, 30)]; ms[0]['c'][:] = A3(.18, .20, .05); ms[0]['uv'] = np.full((len(ms[0]['v']), 2), .5, 'f4')
        for k in range(3, n-1):
            u = k/n; l = .34*np.sin(np.pi*min(u*1.05+.08, 1))**.8
            for sd in (1, -1): b = grid(np.linspace(0, 1, 6), np.array([-1, 0, 1.]), lambda a, v: (.25*l*a+.0*v+v*.020*np.sin(np.pi*np.clip(a, .06, .97))**.6, sd*l*a, -.25*l*a*a)); b['v'] = (b['v']+sp[k]).astype('f4'); b['c'][:] = A3(.55, .75, .22)*(.8+.4*u); ms.append(b)
        fr.append(join(*ms))
    P, Q_, S_, I_ = [], [], [], []
    for x, y in at:
        for a in np.linspace(0, 6.28, 9)[:-1]+rng.uniform(0, 1): P.append((x, y, fo_ground(x, y)-.2)); Q_.append(ypr(a+rng.normal(0, .15), rng.uniform(-.1, .25))); S_.append(rng.uniform(13, 24)); I_.append(rng.integers(0, 3))
    m = scatter(fr, I_, P, np.array(Q_), S_, rng.uniform(.6, 1.1, (len(P), 1))*np.ones(3)); add('ferns', m, 'petal')

# ------------------------------------------------------------------ the garden, seen from human height
def garden():
    """the whole war fits under one ordinary tree. centre of the tree is the same trunk as on the battlefield"""
    rng = np.random.default_rng(9); C_ = np.array([-2., 97.]); m = sets.ground_mesh(lambda x, y: -.9+3.0*fbm2(x*.004, y*.004, 3)*sstep(120, 400, np.hypot(x, y)), (-1500, -1500), (1500, 1900), 26., amp=0); m['c'][:] = A3(.50, .72, .24); add('lawn', m, 'moss')
    B = [sets.blade(1., .10, .25, .5, i*1.3, 5) for i in range(5)]; n = 60000; a = rng.uniform(0, 6.283, n); R = 60+1050*np.sqrt(rng.random(n)); p = np.c_[C_[0]+R*np.cos(a), C_[1]+R*np.sin(a)]; k = np.hypot(p[:, 0]-2, p[:, 1]) > 105; p = p[k]; n = len(p); h = rng.uniform(7, 15, n)*(1+np.hypot(p[:, 0], p[:, 1])/900); add('lawnblades', scatter(B, rng.integers(0, 5, n), np.c_[p, np.full(n, -1.5)], qz(rng.uniform(0, 6.28, n)), np.c_[h, h*2.2, h], rng.uniform(.7, 1.25, (n, 1))*A3(.9, 1.0, .7)), 'grass')
    lim = []; tips = []
    for i in range(9):
        a = i*2.4; z = 200+22*i; L = rng.uniform(150, 235); e = np.array([np.cos(a), np.sin(a), 0]); q = [np.array([0, 98, z])+e*L*u+np.array([0, 0, L*(.55*u-.12*u*u)])+rng.normal(0, 6, 3)*u for u in (0, .33, .66, 1)]; lim.append(tube(q, [9.5-.4*i, 6.5, 4., 1.8], 12, 26, disp_=lambda t, b: .08*np.sin(b*5+t*9))); tips += [q[1]*.4+q[2]*.6, q[2], q[2]*.5+q[3]*.5, q[3]]
        for j in range(3): o = q[1+j//2]*(1-.4*(j % 2))+q[2]*.4*(j % 2); d = norm(e+rng.normal(0, .8, 3)+[0, 0, .3]); b = [o, o+d*45+[0, 0, 8], o+d*90+[0, 0, 10]]; lim.append(tube(b, [3.4, 2.2, .8], 8, 14)); tips += [b[1], b[2]]
    j = join(*lim); j['c'][:] = A3(1.3, 1.15, .95); add('limbs', j, 'bigbark'); tips = np.array(tips+[(0, 95, 470), (20, 110, 440), (-30, 90, 430)]); n = 24000; w = rng.integers(0, len(tips), n); u = norm(rng.normal(size=(n, 3)))*(rng.random(n)**.4*rng.uniform(42, 78, n))[:, None]*[1.1, 1.1, .75]; P = tips[w]+u; V = [fallen_leaf(i % 2, 1., .35, 40+i, 8, 5) for i in range(4)]; add('crown', scatter(V, rng.integers(0, 4, n), P, qmul(qz(rng.uniform(0, 6.28, n)), ypr(0, rng.normal(-.3, .5, n), rng.normal(0, .5, n))), rng.uniform(12, 22, n), (.55+.6*sstep(-60, 60, u[:, 2]))[:, None]*rng.uniform(.75, 1.2, (n, 1))*np.ones(3)), 'leafgreen')
    # fence, house, beds, bench, watering can: plain human things
    pk = prism([(-7.4, 0), (7.4, 0), (7.4, 158), (0, 174), (-7.4, 158)], -1.4, 1.4); pk['c'] = np.broadcast_to(A3(.62, .47, .33), pk['v'].shape).astype('f4'); xs = np.arange(-1000, 1001, 17.5); n = len(xs); P = np.c_[xs, np.full(n, 640.), np.zeros(n)]; side = np.c_[np.full(n, -820.), xs*.9+150, np.zeros(n)]; side = side[side[:, 1] < 640]
    rl = [dict(v=np.array([(sx*1010, 643+sy*2, z+sz*5) for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)], 'f4'), t=np.array([(0, 1, 3), (0, 3, 2), (4, 6, 7), (4, 7, 5), (0, 4, 5), (0, 5, 1), (2, 3, 7), (2, 7, 6), (0, 2, 6), (0, 6, 4), (1, 5, 7), (1, 7, 3)])) for z in (45, 135)]; rl = [flatbox(r) for r in rl]; add('fence', join(scatter([pk], np.zeros(n, int), P, qz(np.zeros(n)), np.ones(n), rng.uniform(.75, 1.15, (n, 1))*np.ones(3)), scatter([pk], np.zeros(len(side), int), side, qz(np.full(len(side), np.pi/2)), np.ones(len(side)), rng.uniform(.75, 1.15, (len(side), 1))*np.ones(3)), *[dict(r, c=np.broadcast_to(A3(.5, .37, .26), r['v'].shape).astype('f4')) for r in rl]), 'plain')
    H = []; bx = lambda c, s, col: H.append(dict(flatbox(boxm(c, s)), c=np.broadcast_to(A3(*col), (24, 3)).astype('f4'))); bx((520, 1010, 190), (430, 160, 200), (.78, .70, .58))
    for x in (250, 420, 640, 800): bx((x, 846, 230), (52, 5, 66), (.9, .88, .84)); bx((x, 842, 230), (45, 5, 59), (.10, .14, .18)); bx((x, 838, 230), (2.5, 5, 59), (.9, .88, .84)); bx((x, 838, 232), (45, 5, 2.5), (.9, .88, .84)); bx((x, 834, 158), (58, 12, 5), (.85, .82, .76))
    bx((530, 844, 105), (42, 6, 108), (.22, .34, .30)); roof = dict(v=np.array([(60, 820, 380), (980, 820, 380), (60, 1010, 590), (980, 1010, 590), (60, 1200, 380), (980, 1200, 380)], 'f4'), t=np.array([(0, 1, 3), (0, 3, 2), (2, 3, 5), (2, 5, 4), (0, 2, 4), (1, 5, 3)])); r2 = flatbox(roof); H.append(dict(r2, c=np.broadcast_to(A3(.42, .16, .09), r2['v'].shape).astype('f4'))); bx((760, 1010, 610), (32, 32, 90), (.45, .22, .15)); add('house', join(*H), 'plain')
    V = [fallen_leaf(i % 3, 1., .5, 80+i, 9, 6) for i in range(4)]; n = 9000; c = np.array([(x, y) for x in np.arange(-780, 780, 75) for y in (590,)]+[(-770, y) for y in np.arange(-100, 560, 75)]+[(x, 800) for x in np.arange(120, 480, 60)]+[(x, 800) for x in np.arange(600, 980, 60)], float); w = rng.integers(0, len(c), n); hh = rng.uniform(38, 82, len(c)); d = norm(rng.normal(size=(n, 3)))*rng.random(n)[:, None]**.35*np.c_[np.full((n, 2), 42), hh[w]]; P = np.c_[c[w], hh[w]*.75]+d; P[:, 2] = np.maximum(P[:, 2], 2); add('shrubs', scatter(V, rng.integers(0, 4, n), P, norm(rng.normal(size=(n, 4))), rng.uniform(13, 26, n), rng.uniform(.5, 1.15, (n, 1))*np.ones(3)), 'leafgreen')
    n = 1500; w = rng.integers(0, len(c), n); d = norm(rng.normal(size=(n, 3))+[0, -.6, .5])*np.c_[np.full((n, 2), 45), hh[w]*1.05]; P = np.c_[c[w], hh[w]*.75]+d; k = P[:, 2] > 12; cols = A3(1.0, .30, .35), A3(1., .85, .25), A3(.95, .9, .95), A3(.65, .35, .95); T = np.array([cols[i % 4] for i in w]); b = paint(sphere(1., 7, 5), (1, 1, 1)); add('blooms', scatter([b], np.zeros(k.sum(), int), P[k], norm(rng.normal(size=(k.sum(), 4))), rng.uniform(3.5, 7, k.sum()), T[k]*rng.uniform(.7, 1.1, (k.sum(), 1))), 'petal')
def prism(poly, y0, y1):
    """flat-shaded extrusion of a convex x-z outline"""
    p = np.array(poly, float); n = len(p); V, T, Nn = [], [], []
    for y, sg in ((y0, -1.), (y1, 1.)): o = len(V); V += [(x, y, z) for x, z in p]; T += [(o, o+i, o+i+1) if sg < 0 else (o, o+i+1, o+i) for i in range(1, n-1)]; Nn += [(0, sg, 0)]*n
    for i in range(n): a, b = p[i], p[(i+1) % n]; o = len(V); V += [(a[0], y0, a[1]), (b[0], y0, b[1]), (b[0], y1, b[1]), (a[0], y1, a[1])]; T += [(o, o+1, o+2), (o, o+2, o+3)]; d = b-a; Nn += [tuple(np.array([d[1], 0, -d[0]])/max(np.hypot(*d), 1e-9))]*4
    v = np.array(V, 'f4'); return dict(v=v, t=np.array(T), n=np.array(Nn, 'f4'), ao=np.ones(len(v), 'f4'))
def boxm(c, s): c, s = np.asarray(c, float), np.asarray(s, float); return dict(v=np.array([c+s*[a, b, d] for a in (-1, 1) for b in (-1, 1) for d in (-1, 1)], 'f4'), t=np.array([(0, 1, 3), (0, 3, 2), (4, 6, 7), (4, 7, 5), (0, 4, 5), (0, 5, 1), (2, 3, 7), (2, 7, 6), (0, 2, 6), (0, 6, 4), (1, 5, 7), (1, 7, 3)]))
def flatbox(b):
    v = b['v'][b['t']].reshape(-1, 3); 
    if len(b['t']) == 12:
        P, T, Nn = [], [], []
        for i in range(0, 12, 2):
            q = np.array(list(dict.fromkeys(b['t'][i].tolist()+b['t'][i+1].tolist()))); o = len(P); ix = {k: o+j for j, k in enumerate(q)}; P += [b['v'][k] for k in q]; T += [[ix[k] for k in b['t'][i]], [ix[k] for k in b['t'][i+1]]]; a, c, d = b['v'][b['t'][i]]; nn = norm(np.cross(c-a, d-a)); cen = b['v'].mean(0); nn = nn if np.dot(nn, a-cen) > 0 else -nn; Nn += [nn]*4
        o = dict(v=np.array(P, 'f4'), t=np.array(T), n=np.array(Nn, 'f4'))
    else: t = np.arange(len(v)).reshape(-1, 3); a, c, d = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]; nn = norm(np.cross(c-a, d-a)); cen = b['v'].mean(0); nn = np.where(np.sum(nn*(a-cen), 1)[:, None] > 0, nn, -nn); o = dict(v=v, t=t, n=np.repeat(nn, 3, 0).astype('f4'))
    o['ao'] = np.ones(len(o['v']), 'f4'); return o

# ------------------------------------------------------------------ Torr's platform
PLAT = np.array([25.5, -3.2, 10.3])
def dais(): m = sdf.mesh(sdf.disp(sdf.ell((0, 0, -.75), (2.3, 2.2, .85)), lambda p: .10*fbm2(p[:, 0]*2, p[:, 1]*2, 4)), (-3.6, -3.6, -2), (3.6, 3.6, .6), 60, .6); m['v'][:, 2] = np.minimum(m['v'][:, 2], 0.); m['n'] = finish(m['v'], m['t'])['n']; m['c'] = (A3(1.25, .88, .60)*(.4+.6*m['ao'][:, None])).astype('f4'); add('dais', xform(m, qz(0.), PLAT), 'mud'); return lambda x, y: PLAT[2]+0*np.asarray(x, float)
