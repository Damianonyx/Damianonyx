"""The cast. Each species is a kit of rigid exoskeleton parts (how arthropods are really built)
plus a joint layout. +X is forward, +Y left, +Z up; one unit is about one ant length."""
import numpy as np
from sdf import *
from mathx import qy, qz, qx, sstep, fbm2

MATS = ['chitin', 'hair', 'shell', 'leaf', 'wood', 'eye', 'wing', 'soft', 'gold', 'clay', 'glow', 'fur']
M = {n: i for i, n in enumerate(MATS)}
A = lambda *v: np.array(v, 'f4')

def mixc(a, b, t): t = np.clip(t, 0, 1)[:, None]; return np.asarray(a, 'f4')*(1-t) + np.asarray(b, 'f4')*t
def speck(v, f=30, s=0): return fbm2(v[:, 0]*f+v[:, 2]*f*.7+s, v[:, 1]*f+v[:, 2]*f*.4, s, 3)

class Q:                                         # detail level
    def __init__(s, lv): s.lv = lv; s.r = {'hi': 1.0, 'lo': .42, 'xs': .26}[lv]; s.h = {'hi': 1.0, 'lo': .22, 'xs': 0}[lv]
    def res(s, n): return max(14, int(n*s.r))
    def seg(s, n): return max(5, int(n*{'hi': 1, 'lo': .5, 'xs': .3}[s.lv]))
    def n(s, n): return int(n*s.h)

# ---------------------------------------------------------------- limbs
def limb(L, rs, q, col, tipcol=None, hair=(0, 0, 0), hcol=(.5, .3, .1), seed=0, spines=0, zb=1.15):
    n = len(rs); xs = np.linspace(0, L, n); k = q.seg(26); x = np.linspace(0, L, k); r = np.interp(x, xs, rs)
    from scipy.ndimage import gaussian_filter1d
    r = gaussian_filter1d(r, max(.6, k/22), mode='nearest'); cap = max(r[0], .004)
    prof = [(-cap*.95, 1e-4), (-cap*.6, cap*.75)] + list(zip(x, r)) + [(L+r[-1]*.6, r[-1]*.7), (L+r[-1]*.95, 1e-4)]
    m = loft(prof, q.seg(16), zbias=zb); tc = tipcol if tipcol is not None else col
    paint(m, lambda v, nn, ao: mixc(col, tc, sstep(.45*L, L, v[:, 0]))*(1+.25*speck(v, 40, seed))[:, None], M['chitin'])
    ex = []
    if q.lv != 'xs' and spines:
        rng = np.random.default_rng(seed)
        for i in range(spines):
            px = L*(.25+.7*i/spines); rr = np.interp(px, xs, rs); s = 1 if i % 2 else -1
            sp = loft([(0, rr*.35), (rr*1.6, 1e-4)], 5); sp = xform(sp, qmul3(qz(s*.9), qy(.75)), (px, s*rr*.5, -rr*.75)); ex.append(paint(sp, np.asarray(tc)*.6, M['chitin']))
    if ex: m = join(m, *ex)
    if hair[0]: m = hairs(m, q.n(hair[0]), hair[1], hair[2], hcol, seed, lean=(.7, 0, 0))
    return m
def qmul3(a, b):
    from mathx import qmul
    return qmul(a, b)

def tarsus(L, r, q, col, seed=0):
    pr = [(-r*.6, 1e-4), (0, r*.9)]; nb = 5
    for i in range(nb):
        a, b = L*i/nb*.92, L*(i+1)/nb*.92; w = r*(1-.09*i); pr += [(a+.004, w*.6), (a+(b-a)*.75, w), (b-.002, w*.62)]
    pr += [(L*.95, 1e-4)]; m = paint(loft(pr, q.seg(10)), lambda v, n, ao: np.asarray(col)*(1+.2*speck(v, 60, seed))[:, None], M['chitin'])
    if q.lv != 'xs':
        cl = [paint(xform(loft([(0, r*.5), (L*.09, r*.36), (L*.2, 1e-4)], 6, bend=-2.2/L*.25), qz(s*.42), (L*.9, s*r*.25, 0)), np.asarray(col)*.45) for s in (1, -1)]
        m = join(m, *cl)
    return m

def bead_ant(L, r, n, q, col, club=1.0, hair=0):
    pr = [(-r*.3, 1e-4)]
    for i in range(n):
        a, b = L*i/n, L*(i+1)/n; w = r*(1 + (club-1)*(i+1)/n); pr += [(a+.12*(b-a), w*.72), (a+.5*(b-a), w), (b-.08*(b-a), w*.74)]
    pr += [(L+r*.2, 1e-4)]; m = paint(loft(pr, q.seg(10)), col)
    return hairs(m, q.n(hair), r*.9, r*.12, np.asarray(col)*1.8+.05, 5) if hair else m

# ---------------------------------------------------------------- eyes and lids
def eye(r, q): m = sphere(r, q.seg(40), q.seg(28)); m['c'] = np.ones((len(m['v']), 3), 'f4'); m['m'] = np.full(len(m['t']), M['eye'], 'i4'); return m
def lid(r, up, q, col, rim=None):
    s = 1 if up else -1
    f = U(.012, I(.01, shell(ball((0, 0, 0), r*1.075), 0, r*.05), half((0, 0, -s), 0.0)), lambda p: np.hypot(np.hypot(np.minimum(p[:, 0], 0)*0+p[:, 0], p[:, 1])-r*1.085, p[:, 2]) - r*.075)
    f = I(.004, f, half((-1, 0, 0), r*.35)); m = mesh(f, (-r*.5, -r*1.3, -r*1.3), (r*1.3, r*1.3, r*1.3), q.res(46), r*.3)
    rc = np.asarray(rim if rim is not None else np.asarray(col)*.5)
    return paint(m, lambda v, n, ao: mixc(rc, col, sstep(r*.06, r*.2, np.abs(v[:, 2])))*(1+.2*speck(v, 45))[:, None])

# ---------------------------------------------------------------- body plates
def plates(segs, q, col, rimcol, hair=(0, 0, 0), hcol=(.6, .4, .15), dorsal=.12, tip=None, bands=None, fmat='hair', rough_=0.0):
    """abdomen as telescoping tergites. segs = [(x0, x1, r0, rm, r1)], each part's origin at its x0."""
    out = []
    for i, (x0, x1, r0, rm, r1) in enumerate(segs):
        L = x1-x0; u = np.linspace(0, 1, q.seg(20)); last = i == len(segs)-1
        r = np.where(u < .5, r0+(rm-r0)*np.sin(np.pi*u), r1+(rm-r1)*np.sin(np.pi*u)**(.9 if not last else .8))
        pr = [(.03*L, 1e-4)] + [(a*L, b) for a, b in zip(u, r)]
        if not last: pr += [(L*1.015, r[-1]*1.0), (L*1.03, r[-1]*.95), (L*1.0, r[-1]*.86), (L*.92, 1e-4)]
        else: pr += [(L*1.02, r[-1]*.6), (L*1.035, 1e-4)]
        m = loft(pr, q.seg(44), dorsal=dorsal); m = xform(m, qz(np.pi))
        c = col[i] if isinstance(col, list) else col
        def f(v, n, ao, c=c, L=L, i=i):
            t = -v[:, 0]/L; base = np.asarray(c, 'f4')*(1+.3*speck(v, 16, i))[:, None]
            if bands: base = bands(i, t, v, base)
            return mixc(base, rimcol, sstep(.84, .97, t)*(0 if bands else 1))
        paint(m, f)
        if hair[0]: m = hairs(m, q.n(hair[0]), hair[1], hair[2], hcol[i] if isinstance(hcol, list) else hcol, i+3, lean=(-.9, 0, 0), mat=M[fmat])
        out.append(m)
    return out

# ================================================================= ANT
RED, DRED, BLK = A(.36, .028, .014), A(.13, .010, .007), A(.020, .010, .010)
def ant_head_f(big=1.0):
    f = U(.09, ell((.24, 0, .03), (.27, .255, .205)), ell((.10, 0, .07), (.17, .23, .165)), ell((.45, 0, -.05), (.13, .145, .105)))
    f = sym(U(.05, f, ell((.10, .13, .08), (.15, .13, .15)), ell((.40, .135, -.075), (.11, .075, .085))))
    f = U(.025, f, sym(chain([(.45, .045, .165), (.37, .15, .235), (.27, .255, .20)], [.017, .032, .016], .02)))
    f = S(.03, f, sym(ball((.345, .165, .09), .122)))
    f = S(.035, f, ell((.575, 0, -.125), (.12, .095, .045)))
    f = U(.02, f, sym(lambda p: np.hypot(np.linalg.norm((p-A(.47, .058, .085))[:, 1:], axis=1)-.028, p[:, 0]-.485)-.010))
    lines = lambda p: .0032*np.sin(p[:, 1]*130+3*np.sin(p[:, 0]*14))*sstep(.02, .10, np.abs(p[:, 1]))*sstep(.42, .30, p[:, 0])
    return disp(f, lambda p: lines(p) + .010*np.exp(-(p[:, 1]/.007)**2)*sstep(.0, .06, p[:, 2]))
def mandible(L, w, curve, teeth, q, col, tip, thick=.45, toothh=.045):
    n = 9; u = np.linspace(0, 1, n); ang = curve*u; x = np.cumsum(np.cos(ang))*L/n - np.cos(0)*L/n; y = -np.cumsum(np.sin(ang))*L/n
    pts = np.stack([x, y, 0*x-.02*u], 1); rad = w*(1-.86*u**1.6)
    f = chain([tuple(p) for p in pts], rad, .02); fs = [f]
    for i in range(teeth):
        k = .32+.55*i/max(teeth-1, 1); p = np.array([np.interp(k, u, pts[:, j]) for j in range(3)]); a = np.interp(k, u, ang); d = np.array([-np.sin(a), -np.cos(a), 0]); rr = np.interp(k, u, rad)
        fs.append(cone(p+d*rr*.4, p+d*(rr+toothh*(1.1-.5*k)), rr*.42, .003))
    g = U(.012, *fs); h = lambda p: g(p*A(1, 1, 1/thick))*thick
    lo, hi = pts.min(0)-w-toothh, pts.max(0)+w+toothh*.6
    m = mesh(h, lo, hi, q.res(80), .05)
    return paint(m, lambda v, nn, ao: mixc(col, tip, sstep(.3*L, .75*L, np.linalg.norm(v, axis=1)))*(1+.25*speck(v, 35))[:, None])
def jaw(L, w, q, col, palps=True):
    f = I(.02, shell(ell((L*.45, 0, .02), (L*.62, w, .07)), 0, .016), half((0, 0, 1), .0)); f = U(.02, f, ell((L*.5, 0, -.025), (L*.5, w*.8, .022)))
    if palps: f = U(.012, f, sym(chain([(L*.7, w*.55, -.03), (L*1.15, w*.75, -.045), (L*1.4, w*.6, -.02)], [.014, .011, .008])))
    m = mesh(f, (-.06, -w*1.5, -.11), (L*1.6, w*1.5, .06), q.res(56), .05)
    return paint(m, lambda v, n, ao: mixc(col, A(.050, .010, .010), sstep(.15, .7, n[:, 2])*sstep(1.02, .80, np.hypot((v[:, 0]-L*.45)/(L*.62), v[:, 1]/w)))*(1+.2*speck(v, 40))[:, None])
def ant_thorax_f():
    f = U(.10, ell((.16, 0, .035), (.195, .155, .15)), ell((-.04, 0, .0), (.17, .125, .125)), ell((-.20, 0, -.02), (.15, .115, .11)))
    f = U(.05, f, ell((.31, 0, .055), (.09, .07, .07)), sym(ell((.15, .105, -.07), (.065, .05, .06))), sym(ell((-.01, .10, -.07), (.065, .05, .06))), sym(ell((-.17, .095, -.07), (.065, .05, .06))))
    f = U(.03, f, sym(cone((-.25, .055, .07), (-.37, .095, .17), .028, .004)))
    g = lambda p: .013*np.exp(-((p[:, 0]-.045-.25*p[:, 2]**2)/.011)**2) + .010*np.exp(-((p[:, 0]+.115)/.010)**2) + .003*np.sin(p[:, 0]*120)*sstep(.0, .08, -p[:, 0]-.1)
    return disp(f, g)
def beetle(v, n, ao, tone=(.012, .055, .050), gold=(.10, .16, .05)):
    t = .5+.5*n[:, 2]; return mixc(tone, gold, t*.6+.35*speck(v, 9, 2))*(1+.35*speck(v, 60, 4))[:, None]
def crimson_ant(q, hero=False, worker=False):
    hc, bc = (A(.27, .016, .010), A(.17, .010, .008)) if hero else (RED, A(.25, .018, .010))
    P = {}
    hf = ant_head_f(); H = mesh(hf, (-.12, -.33, -.24), (.66, .33, .32), q.res(150))
    def hcol(v, n, ao):
        c = mixc(hc, DRED, sstep(.38, .5, v[:, 0])*.7 + sstep(-.02, -.14, v[:, 2])*.4); c = mixc(c, A(.02, .003, .004), sstep(.52, .60, v[:, 0])*sstep(-.06, -.12, v[:, 2]))
        return c*(1+.35*speck(v, 22, 1)+.15*speck(v, 90, 3))[:, None]
    P['head'] = hairs(paint(H, hcol), q.n(900), .034, .0022, A(.55, .22, .08), 2)
    P['mandL'] = mandible(.36, .062, 1.25, 5, q, hc*.8, BLK); P['jaw'] = jaw(.17, .085, q, hc*.7)
    P['eye'] = eye(.112, q); P['lidU'] = lid(.112, True, q, hc*.85, DRED); P['lidL'] = lid(.112, False, q, hc*.7, DRED)
    P['scape'] = limb(.33, [.016, .013, .015, .019], q, bc, DRED, (90, .022, .002)); P['fun'] = bead_ant(.135, .0165, 3, q, DRED*1.3, 1.08, 60)
    T = mesh(ant_thorax_f(), (-.44, -.24, -.19), (.44, .24, .24), q.res(130))
    P['thorax'] = hairs(paint(T, lambda v, n, ao: mixc(bc, hc, speck(v, 5)*.5+.5)*(1+.3*speck(v, 24, 2))[:, None]), q.n(800), .036, .0022, A(.5, .2, .08), 3)
    P['petiole'] = paint(mesh(U(.03, cone((.03, 0, 0), (-.17, 0, 0), .038, .04), cone((-.065, 0, .0), (-.085, 0, .115), .05, .012)), (-.24, -.09, -.08), (.1, .09, .16), q.res(48)), bc*.9)
    gs = [(0, .24, .055, .225, .235), (0, .22, .222, .245, .20), (0, .24, .188, .165, .028)]
    P['g1'], P['g2'], P['g3'] = plates(gs, q, A(.055, .008, .008) if not worker else A(.12, .015, .01), A(.30, .09, .02), (520, .05, .0026), A(.6, .35, .12))
    P['coxa'] = limb(.12, [.040, .048, .034], q, bc); P['femur'] = limb(.42, [.030, .043, .036, .027], q, bc, DRED*1.4, (150, .030, .0022), seed=1)
    P['tibia'] = limb(.42, [.027, .031, .030, .024], q, DRED*1.5, DRED, (190, .034, .0022), seed=2, spines=6); P['tarsus'] = tarsus(.25, .019, q, DRED*1.4)
    # armour -----------------------------------------------------------
    th = lambda p: ant_thorax_f()(p)
    if not worker:
        dome = lambda p: smin(ell((.14, 0, .06), (.215, .185, .155))(p), ell((-.05, 0, .035), (.19, .15, .13))(p), .06)
        ridge = lambda p: -.012*np.exp(-(np.abs(p[:, 1])/.012)**2) + .008*np.exp(-((p[:, 0]-.03)/.010)**2) + .004*np.sin(np.abs(p[:, 1])*150)*sstep(.02, .06, np.abs(p[:, 1]))
        cu = I(.012, shell(disp(dome, ridge), .012, .012), half((0, .0, -1), -.015)); m = mesh(cu, (-.30, -.26, -.03), (.42, .26, .30), q.res(120))
        rim = lambda v: sstep(.045, .025, v[:, 2])
        P['cuirass'] = paint(m, (lambda v, n, ao: mixc(beetle(v, n, ao), A(.85, .50, .12), rim(v))) if hero else (lambda v, n, ao: mixc(beetle(v, n, ao, (.03, .018, .010), (.10, .045, .015)), A(.05, .02, .01), rim(v))), M['shell'])
        pd = U(.02, *[I(.01, shell(ell((0, -.0+.035*i, -.055*i), (.125-.012*i, .10, .085)), .0, .010), half((0, -.35, -1), .03+.055*i)) for i in range(3)])
        m = mesh(pd, (-.17, -.14, -.22), (.17, .22, .13), q.res(84)); P['pauldL'] = paint(m, (lambda v, n, ao: mixc(beetle(v, n, ao), A(.8, .46, .11), sstep(.6, .9, np.abs(v[:, 0])/.125))) if hero else (lambda v, n, ao: beetle(v, n, ao, (.035, .02, .010), (.11, .05, .016))), M['shell'])
        # helmet: seed husk with sunflower stripes, cut open for eyes and feelers
        hs = U(.09, ell((.24, 0, .03), (.27, .255, .205)), ell((.10, 0, .07), (.17, .23, .165))); hs = sym(U(.05, hs, ell((.10, .13, .08), (.15, .13, .15))))
        he = I(.012, shell(hs, .020, .011), half((.75, 0, -1), .02)); he = S(.012, he, sym(ball((.38, .185, .085), .150)), ell((.50, 0, .10), (.12, .10, .12)))
        he = U(.02, he, sym(cone((.02, .20, .20), (-.10, .33, .33), .032, .004)) if not hero else sym(cone((.05, .17, .24), (-.16, .27, .40), .036, .004)))
        he = U(.015, he, chain([(.36, 0, .235), (.2, 0, .285), (.0, 0, .27), (-.09, 0, .18)], [.012, .024, .024, .014]))
        m = mesh(he, (-.22, -.40, -.24), (.50, .40, .46), q.res(140))
        def helm(v, n, ao):
            st = sstep(.1, .5, np.sin(v[:, 1]*62+1.2*np.sin(v[:, 0]*9))); c = mixc(A(.045, .028, .018), A(.42, .32, .20), st*sstep(.0, .1, v[:, 2]+.05))
            return c*(1+.3*speck(v, 40))[:, None]
        P['helm'] = paint(m, (lambda v, n, ao: mixc(beetle(v, n, ao), A(.85, .5, .12), sstep(.028, .012, np.abs(v[:, 1]))+sstep(.30, .38, v[:, 2]))) if hero else helm, M['shell'])
        if hero:                                 # crest of dyed seed silk, and a red leaf cape
            base = paint(loft([(-.02, 1e-4), (0, .02), (.05, .016), (.09, 1e-4)], 8), A(.3, .15, .04), M['gold'])
            rng = np.random.default_rng(4); n = 900; s = rng.random((n, 1)); p0 = np.concatenate([.30-.42*s, rng.normal(0, .012, (n, 1)), .275-.16*(s-.35)**2-.10*sstep(.6, 1, s)], 1); d = np.concatenate([-.55-.9*s+rng.normal(0, .12, (n, 1)), rng.normal(0, .13, (n, 1)), 1.0-.55*s+rng.normal(0, .1, (n, 1))], 1); d /= np.linalg.norm(d, axis=1)[:, None]
            L = .21*rng.uniform(.7, 1.15, (n, 1)); w = np.cross(d, [0, 1, 0]); w = w/np.linalg.norm(w, axis=1)[:, None]*.0045; mid = p0+d*L*.55; tip = mid+(d+A(-.5, 0, -.15))*L*.5
            V = np.stack([p0-w, p0+w, mid-w*1.2, mid+w*1.2, tip], 1).reshape(-1, 3); k = np.arange(n)[:, None]*5; TT = np.concatenate([k+[0, 1, 3], k+[0, 3, 2], k+[2, 3, 4]])
            nn = np.repeat(np.concatenate([np.zeros((n, 1)), np.sign(rng.normal(size=(n, 1)))*.8, np.full((n, 1), .6)], 1), 5, 0); cc = (np.array([.4, .4, .8, .8, 1.2])[None, :, None]*(A(.60, .018, .015)*rng.uniform(.7, 1.3, (n, 1)))[:, None]).reshape(-1, 3)
            P['crest'] = dict(v=V.astype('f4'), n=nn.astype('f4'), t=TT.astype('i4'), ao=np.ones(5*n, 'f4'), c=cc.astype('f4'), m=np.full(len(TT), M['hair'], 'i4'))
            P['cape'] = cape(q)
    P['spear'] = spear(q); P['shield'] = shield(q)
    return P

def cape(q, L=.92, W=.42, col=(.34, .020, .014)):
    nu, nv = q.seg(40), q.seg(30); u, v = np.meshgrid(np.linspace(0, 1, nu), np.linspace(-1, 1, nv), indexing='ij')
    lob = (1-.35*np.abs(np.sin(u*np.pi*3.2))**3*u)*np.where(u < .82, .62+.75*u, (1.235)*np.sqrt(np.clip(1-((u-.82)/.18)**2, 0, 1))); y = v*W*.5*lob
    x = -u*L*.98 - .02; z = .07*np.sin(u*np.pi*.8) - L*.20*u**2.2 + .045*np.cos(v*8+u*2.5)*u - .16*(np.abs(v)**2)*(1-u*.4)
    V = np.stack([x, y, z], -1).reshape(-1, 3); i = (np.arange(nu-1)[:, None]*nv+np.arange(nv-1)[None]).ravel(); t = np.concatenate([np.stack([i, i+nv, i+nv+1], 1), np.stack([i, i+nv+1, i+1], 1)])
    m = finish(V, t); uu, vv = u.ravel(), v.ravel(); vein = np.exp(-(vv/.035)**2) + .7*np.exp(-(((np.abs(vv)*1.1-uu*4.2) % 1-.5)/.10)**2)*sstep(.03, .15, np.abs(vv))
    c = A(*col)[None]*(1+.5*speck(V, 10))[:, None]*(1-.45*vein)[:, None] + A(.20, .05, .015)[None]*vein[:, None]*.5; m['c'] = c.astype('f4'); m['m'] = np.full(len(t), M['leaf'], 'i4'); return m
def spear(q, L=1.75, col=(.10, .055, .028)):
    x = np.linspace(-.75, L-1.05, q.seg(26)); r = .0165+.0022*np.sin(x*23)+.0018*np.sin(x*51); sh = loft([(x[0]-.02, 1e-4)]+list(zip(x, r))+[(x[-1]+.02, 1e-4)], q.seg(12))
    paint(sh, lambda v, n, ao: np.asarray(col)*(1+.6*speck(v*A(.25, 1, 1), 60))[:, None], M['wood'])
    a = L-1.08; tip = loft([(a-.05, .012), (a, .040), (a+.10, .036), (a+.28, .017), (a+.42, 1e-4)], q.seg(14), bend=.03); paint(tip, lambda v, n, ao: mixc(A(.30, .045, .02), A(.75, .52, .30), sstep(a+.15, a+.4, v[:, 0])), M['shell'])
    ln = [paint(xform(loft([(-.008, .020), (0, .027), (.008, .020)], q.seg(12)), qz(.12*(-1)**i), (a-.03-.018*i, 0, 0)), A(.45, .33, .17), M['wood']) for i in range(5 if q.lv != 'xs' else 1)]
    return join(sh, tip, *ln)
def shield(q, col=(.15, .085, .045)):
    f = lambda p: np.maximum(ell((-.42, 0, 0), (.50, .47, .62))(p), -ell((-.47, 0, 0), (.50, .46, .60))(p)); g = lambda p: f(p) + .006*np.sin(p[:, 1]*70+4*np.sin(p[:, 2]*7))+.004*np.sin(p[:, 1]*31+p[:, 2]*9)
    b = U(.02, g, ell((.075, 0, 0), (.05, .085, .085))); m = mesh(b, (-.14, -.47, -.60), (.16, .47, .60), q.res(110))
    def c(v, n, ao):
        r = np.hypot(v[:, 1]/.36, v[:, 2]/.47); bk = np.asarray(col)*(1+.8*speck(v*A(1, 2.2, .5), 22))[:, None]; em = (sstep(.03, .0, np.abs(((v[:, 2]-.75*np.abs(v[:, 1])+.30) % .20)-.10)-.030)*(r < .72)*(np.abs(v[:, 1]) > .012)+sstep(.03, 0, np.abs(r-.80)-.05))*(v[:, 0] > -.06)
        return mixc(bk, A(.42, .015, .012), np.clip(em, 0, 1)*(.75+.3*speck(v, 30)))
    return paint(m, c, M['wood'])

# ================================================================= TERMITE
AMB, CREAM, TDK = A(.48, .155, .030), A(.62, .43, .24), A(.030, .012, .008)
def termite(q, hero=False, worker=False):
    P = {}; hc = A(.36, .095, .020) if hero else (AMB if not worker else A(.60, .36, .15))
    f = U(.10, ell((.22, 0, .02), (.30, .235, .205)), ell((.40, 0, .0), (.22, .205, .17))); f = U(.05, f, sym(ell((.50, .13, -.04), (.10, .075, .09))), ell((.56, 0, .03), (.09, .10, .06)))
    f = U(.03, f, sym(chain([(.55, .05, .12), (.45, .15, .185), (.33, .225, .16)], [.018, .036, .018], .02)))
    f = S(.03, f, sym(ball((.44, .160, .075), .098))); f = S(.035, f, ell((.64, 0, -.10), (.11, .10, .045)))
    if hero:
        f = U(.03, f, sym(cone((.18, .14, .17), (.02, .25, .33), .045, .007)), sym(cone((.02, .20, .06), (-.13, .33, .12), .04, .006)), cone((.25, 0, .20), (.10, 0, .37), .05, .008))
        f = S(.012, f, chain([(.50, -.02, .19), (.36, -.12, .24), (.24, -.21, .19)], [.006, .016, .006]))
    cr = lambda p: .007*np.exp(-((p[:, 1]-.03*np.sin(p[:, 0]*22))/.007)**2)*sstep(.05, .1, p[:, 2]) + .0025*np.sin(p[:, 0]*60+5*np.sin(p[:, 1]*18))
    H = mesh(disp(f, cr), (-.22, -.40, -.26), (.76, .40, .44), q.res(150))
    P['head'] = hairs(paint(H, lambda v, n, ao: mixc(mixc(hc, hc*.35, sstep(.42, .62, v[:, 0])), A(.62, .40, .20), (sstep(.22, .34, v[:, 2])*.6 if hero else 0)+0*v[:, 0])*(1+.35*speck(v, 16, 1)+.2*speck(v, 70, 5))[:, None]), q.n(600), .036, .0022, A(.7, .4, .15), 2)
    P['mandL'] = mandible(.60 if hero else (.56 if not worker else .20), .078 if not worker else .05, .95, 3, q, A(.10, .025, .012), TDK, .55, .075)
    P['jaw'] = jaw(.20, .10, q, hc*.7); er = .090; P['eye'] = eye(er, q); P['lidU'] = lid(er, True, q, hc*.75, hc*.3); P['lidL'] = lid(er, False, q, hc*.65, hc*.3)
    P['scape'] = bead_ant(.16, .018, 5, q, hc*1.1); P['fun'] = bead_ant(.15, .0175, 6, q, A(.55, .27, .09), 1.0, 40)
    f = U(.07, ell((.16, 0, .03), (.17, .175, .145)), ell((-.03, 0, .01), (.17, .185, .14)), ell((-.21, 0, 0), (.15, .175, .135))); f = U(.05, f, ell((.29, 0, .04), (.10, .085, .08)), sym(ell((.13, .13, -.07), (.07, .055, .06))), sym(ell((-.03, .13, -.07), (.07, .055, .06))), sym(ell((-.19, .125, -.07), (.07, .055, .06))))
    g = lambda p: .016*np.exp(-((p[:, 0]-.07)/.012)**2)+.016*np.exp(-((p[:, 0]+.12)/.012)**2); tc = A(.50, .24, .08)
    P['thorax'] = hairs(paint(mesh(disp(f, g), (-.42, -.26, -.20), (.44, .26, .23), q.res(110)), lambda v, n, ao: mixc(CREAM, tc, sstep(-.02, .08, v[:, 2]))*(1+.3*speck(v, 18, 2))[:, None]), q.n(500), .036, .0022, A(.8, .55, .25), 3)
    gs = [(0, .30, .15, .245, .245), (0, .28, .238, .262, .235), (0, .34, .225, .20, .05)]
    P['g1'], P['g2'], P['g3'] = plates(gs, q, CREAM, A(.45, .20, .06), (420, .045, .0026), A(.8, .6, .3), bands=lambda i, t, v, b: mixc(b, A(.42, .17, .05), sstep(.35, .0, np.abs(((t*3) % 1)-.55))*sstep(-.02, .06, v[:, 2])))
    P['coxa'] = limb(.12, [.046, .055, .038], q, tc); P['femur'] = limb(.33, [.036, .056, .046, .032], q, tc, tc*.8, (130, .028, .0022), seed=1)
    P['tibia'] = limb(.34, [.032, .035, .034, .028], q, tc*.85, tc*.5, (170, .032, .0022), seed=2, spines=6); P['tarsus'] = tarsus(.19, .021, q, tc*.6)
    if not worker:                               # fired-clay war plates studded with quartz
        dome = U(.05, ell((.10, 0, .05), (.25, .235, .165)), ell((-.14, 0, .03), (.22, .225, .155)))
        cu = I(.012, shell(disp(dome, rough(.010, 34, 3)), .010, .018), half((0, 0, -1), -.03)); sp = [cone((.12-.16*i, 0, .19), (.06-.18*i, 0, .33-.02*i), .040, .006) for i in range(3)]+[sym(cone((.10-.17*i, .16, .13), (.05-.19*i, .28, .21), .034, .005)) for i in range(2)]
        clay = lambda v, n, ao: mixc(A(.26, .125, .060), A(.44, .27, .15), speck(v, 7)*.6+.5)*(1+.5*speck(v, 45, 2))[:, None]
        P['cuirass'] = paint(mesh(U(.025, cu, *(sp if hero else sp[:3])), (-.42, -.34, -.02), (.42, .34, .38), q.res(116)), clay, M['clay'])
        pd = U(.02, I(.01, shell(ell((0, 0, 0), (.15, .13, .11)), .0, .016), half((0, -.3, -1), .03)), cone((0, .05, .08), (-.02, .18, .20), .035, .005)); P['pauldL'] = paint(mesh(disp(pd, rough(.007, 40, 5)), (-.2, -.18, -.14), (.2, .24, .24), q.res(70)), clay, M['clay'])
    return P

# ================================================================= WASP
YEL, WBK = A(.80, .43, .018), A(.014, .011, .011)
def wasp(q, hero=False):
    P = {}; hb = A(.010, .008, .012) if hero else WBK; ye = A(.86, .36, .012) if hero else YEL
    f = U(.08, ell((.14, 0, .04), (.16, .235, .20)), ell((.22, 0, -.10), (.12, .13, .14))); f = U(.03, f, ell((.29, 0, -.09), (.05, .085, .085)), sym(ell((.21, .115, -.17), (.075, .05, .055))))
    f = U(.02, f, sym(chain([(.31, .045, .13), (.25, .15, .215), (.12, .24, .20)], [.014, .028, .012], .02)))
    if hero: f = U(.025, f, sym(cone((.16, .075, .20), (.03, .13, .47), .036, .004)), cone((.18, 0, .22), (.05, 0, .55), .040, .004), sym(cone((.10, .16, .18), (-.06, .29, .36), .032, .004)), sym(cone((.06, .20, .02), (-.10, .33, .10), .03, .004)))
    f = S(.025, f, sym(ball((.195, .160, .065), .134))); f = S(.03, f, ell((.33, 0, -.20), (.09, .075, .035)))
    H = mesh(f, (-.18, -.38, -.30), (.42, .38, .60), q.res(140))
    def hcol(v, n, ao):
        y = sstep(.02, .06, v[:, 0]-.18)*(sstep(-.0, -.04, v[:, 2]) + sstep(.05, .03, np.abs(v[:, 1]))*sstep(.18, .10, v[:, 2])); mark = sstep(.022, .010, np.hypot(v[:, 1], (v[:, 2]+.085)*.7))
        c = mixc(hb, ye, np.clip(y, 0, 1)-mark); 
        if hero: c = mixc(c, A(.35, .10, .015), sstep(.30, .50, v[:, 2])*.8)
        return c*(1+.3*speck(v, 25, 1))[:, None]
    P['head'] = hairs(paint(H, hcol), q.n(700), .032, .0022, A(.35, .25, .10), 2)
    P['mandL'] = mandible(.26 if not hero else .30, .050, 1.35, 3, q, ye*.9, WBK, .6, .04); P['jaw'] = jaw(.13, .065, q, ye*.6)
    P['eye'] = eye(.124, q); P['lidU'] = lid(.124, True, q, hb*1.6, ye*.6 if not hero else A(.2, .02, .01)); P['lidL'] = lid(.124, False, q, ye*.5, hb)
    P['scape'] = limb(.20, [.016, .014, .017], q, ye*.8, hb); P['fun'] = bead_ant(.155, .0165, 4, q, hb*1.5, 1.06, 30)
    f = U(.08, ell((.13, 0, .04), (.20, .185, .185)), ell((-.10, 0, .02), (.19, .165, .165))); f = U(.05, f, ell((.31, 0, .05), (.07, .055, .055)), sym(ell((.15, .10, -.11), (.06, .05, .06))), sym(ell((.0, .10, -.11), (.06, .05, .06))), sym(ell((-.14, .09, -.10), (.06, .05, .06))), sym(ell((.08, .15, .12), (.05, .03, .035))))
    g = lambda p: .012*np.exp(-((p[:, 0]-.02)/.011)**2)+.010*np.exp(-((np.abs(p[:, 1])-.075)/.008)**2)*sstep(.1, .15, p[:, 2])
    def tcol(v, n, ao):
        y = sstep(.03, .015, np.abs(v[:, 0]-.255+.3*np.abs(v[:, 1])))*(v[:, 2] > .02)+sstep(.045, .03, np.hypot(np.abs(v[:, 1])-.10, (v[:, 0]+.13)*.8))*(v[:, 2] > .06)+sstep(.045, .03, np.hypot(np.abs(v[:, 1])-.17, v[:, 0]-.08))
        return mixc(hb, ye, np.clip(y, 0, 1))*(1+.3*speck(v, 22))[:, None]
    P['thorax'] = hairs(paint(mesh(disp(f, g), (-.34, -.25, -.20), (.42, .25, .27), q.res(110)), tcol), q.n(2600), .055, .0028, A(.42, .28, .10), 3)
    P['petiole'] = paint(loft([(.03, 1e-4), (.02, .025), (-.06, .017), (-.15, .022), (-.20, .05), (-.215, 1e-4)][::-1], q.seg(14)), hb*2)
    def bands(i, t, v, b):
        s = np.clip(sstep(.52, .60, t+.05*np.cos(np.arctan2(v[:, 1], v[:, 2])*3)), 0, 1); return mixc(np.broadcast_to(hb, b.shape), np.broadcast_to(ye, b.shape), s)*(1+.25*speck(v, 20, i))[:, None]
    gs = [(0, .17, .045, .165, .185), (0, .17, .178, .215, .205), (0, .17, .198, .20, .165), (0, .26, .155, .10, .016)]
    P['g1'], P['g2'], P['g3'], P['g4'] = plates(gs, q, hb, ye, (420, .038, .0024), A(.5, .35, .1), bands=bands, dorsal=.05)
    P['sting'] = paint(xform(loft([(-.02, .020), (.05, .017), (.16, .008), (.27, 1e-4)], q.seg(10), bend=-.5), qz(np.pi)), A(.16, .05, .02), M['shell'])
    P['coxa'] = limb(.11, [.036, .043, .030], q, hb*2, ye*.6); P['femur'] = limb(.36, [.026, .037, .031, .023], q, hb*2, ye*.8, (110, .026, .002), seed=1)
    P['tibia'] = limb(.40, [.023, .026, .025, .019], q, ye*.85, ye*.6, (140, .028, .002), seed=2, spines=4); P['tarsus'] = tarsus(.28, .016, q, ye*.55)
    P['wingF'] = wing(1.18, .33, q, 'wasp'); P['wingH'] = wing(.78, .25, q, 'wasp')
    if hero:
        dome = U(.05, ell((.12, 0, .055), (.225, .21, .205)), ell((-.10, 0, .03), (.21, .19, .18))); rg = lambda p: .012*np.sin(p[:, 0]*46)*sstep(.0, .1, p[:, 2])
        cu = S(.01, I(.012, shell(disp(dome, rg), .010, .013), half((0, 0, -1), -.06)), sym(ell((.02, .19, .15), (.14, .08, .05)))); sp = [cone((.24-.13*i, 0, .235-.02*i), (.14-.17*i, 0, .40-.03*i), .034, .004) for i in range(3)]
        P['cuirass'] = paint(mesh(U(.02, cu, *sp), (-.36, -.27, .0), (.40, .27, .46), q.res(120)), lambda v, n, ao: mixc(A(.020, .014, .022), A(.13, .045, .02), sstep(.24, .40, v[:, 2])+.3*speck(v, 20)), M['shell'])
        pd = U(.015, *[cone((.0-.05*i, .02, .0), (-.10-.09*i, .20-.02*i, .13-.05*i), .038, .004) for i in range(3)]); P['pauldL'] = paint(mesh(pd, (-.36, -.06, -.12), (.08, .26, .20), q.res(60)), A(.03, .018, .02), M['shell'])
    return P
def wing(L, W, q, kind):
    """membrane along +Y (left wing); leading edge towards +X. uv drives the vein texture."""
    nu, nv = q.seg(26), q.seg(14); u, w = np.meshgrid(np.linspace(0, 1, nu), np.linspace(0, 1, nv), indexing='ij')
    lead = .16*W*np.sin(u*np.pi*.9)+.10*W*u; chord = W*(np.sin(np.clip(u*.93+.05, 0, 1)*np.pi)**.62*(.55+.62*u)*np.where(u > .8, np.sqrt(np.clip(1-((u-.8)/.215)**2, 0, 1)), 1)+.05)
    x = lead - w*chord; y = u*L; z = .025*np.sin(w*np.pi*3)*(1-u)*.5+.03*np.sin(u*3)*w*.4
    V = np.stack([x, y, z], -1).reshape(-1, 3); i = (np.arange(nu-1)[:, None]*nv+np.arange(nv-1)[None]).ravel(); t = np.concatenate([np.stack([i, i+nv+1, i+nv], 1), np.stack([i, i+1, i+nv+1], 1)])
    m = finish(V, t); m['uv'] = np.stack([u.ravel(), 1-w.ravel()], 1).astype('f4'); c = A(.95, .55, .20) if kind == 'wasp' else A(.92, .86, .70); m['c'] = np.broadcast_to(c, V.shape).astype('f4').copy(); m['m'] = np.full(len(t), M['wing'], 'i4'); return m

# ================================================================= BEE
GLD, BBR = A(.78, .37, .045), A(.060, .024, .010)
def bee(q, hero=False, worker=False):
    P = {}; dk = A(.050, .018, .010); furc = A(.95, .58, .13) if not hero else A(1.0, .72, .28)
    f = U(.08, ell((.14, 0, .03), (.17, .225, .20)), ell((.21, 0, -.09), (.12, .125, .13))); f = U(.03, f, ell((.29, 0, -.10), (.045, .075, .07)), sym(ell((.21, .10, -.16), (.065, .045, .05)))); f = U(.02, f, sym(chain([(.30, .05, .14), (.24, .15, .21), (.13, .23, .19)], [.010, .020, .010], .02)))
    f = S(.025, f, sym(ball((.190, .152, .055), .140))); f = S(.03, f, ell((.32, 0, -.185), (.08, .07, .032)))
    H = mesh(f, (-.12, -.33, -.28), (.40, .33, .29), q.res(130)); face = lambda c, n: sstep(.20, .10, c[:, 0])+.35*sstep(.05, .14, c[:, 2])
    P['head'] = hairs(paint(H, lambda v, n, ao: mixc(dk*1.3, A(.50, .25, .06) if not hero else A(.62, .34, .10), sstep(.0, -.06, v[:, 2])*sstep(.2, .26, v[:, 0]))*(1+.3*speck(v, 25, 1))[:, None]), q.n(7000), .060, .0040, furc, 2, lean=(-.5, 0, .1), where=face, mat=M['fur'])
    P['mandL'] = mandible(.19, .040, 1.2, 1, q, A(.35, .15, .04), dk, .6, .02); P['jaw'] = jaw(.12, .06, q, A(.30, .13, .04)); er = .130
    P['eye'] = eye(er, q); P['lidU'] = lid(er, True, q, A(.52, .27, .07), dk*2); P['lidL'] = lid(er, False, q, A(.42, .20, .05), dk*2)
    P['scape'] = limb(.18, [.014, .012, .015], q, dk*2); P['fun'] = bead_ant(.115, .0155, 3, q, dk*2.2, 1.05, 30)
    f = U(.08, ell((.09, 0, .04), (.20, .20, .195)), ell((-.11, 0, .02), (.17, .175, .165))); f = U(.05, f, ell((.28, 0, .03), (.08, .06, .06)), sym(ell((.13, .10, -.11), (.055, .05, .06))), sym(ell((-.01, .10, -.11), (.055, .05, .06))), sym(ell((-.14, .09, -.10), (.055, .05, .06))))
    T = paint(mesh(f, (-.33, -.27, -.22), (.40, .27, .29), q.res(84)), dk*2.2 if not q.lv == 'xs' else furc*.7)
    P['thorax'] = hairs(T, q.n(20000 if not hero else 26000), .105 if not hero else .115, .0050, lambda p: mixc(furc, A(.70, .36, .07), speck(p, 6)*.5+.4), 3, lean=(-.35, 0, .05), mat=M['fur'], bend=.6)
    P['petiole'] = paint(loft([(.03, 1e-4), (.02, .03), (-.03, .03), (-.05, .05), (-.06, 1e-4)][::-1], q.seg(12)), dk)
    def bands(i, t, v, b): return mixc(np.broadcast_to(A(.66, .30, .035), b.shape), np.broadcast_to(dk, b.shape), sstep(.50, .66, t))*(1+.25*speck(v, 20, i))[:, None]
    k = 1.25 if hero else 1.0
    gs = [(0, .15*k, .06, .19, .205), (0, .16*k, .20, .235, .22), (0, .16*k, .212, .215, .175), (0, .22*k, .165, .11, .02)]
    P['g1'], P['g2'], P['g3'], P['g4'] = plates(gs, q, dk, GLD, (3600, .055, .0040), [furc*.95, furc*.85, furc*.75, A(.35, .17, .04)], bands=bands, dorsal=.06, fmat='fur')
    P['sting'] = paint(xform(loft([(-.02, .014), (.05, .010), (.13, 1e-4)], q.seg(8)), qz(np.pi)), dk*2, M['shell'])
    P['coxa'] = limb(.10, [.036, .043, .030], q, dk*2); P['femur'] = limb(.30, [.028, .040, .034, .026], q, dk*2, A(.30, .13, .04), (520, .042, .0034), furc*.7, seed=1)
    P['tibia'] = limb(.31, [.026, .036, .042, .028], q, A(.26, .11, .035), dk*2, (520, .042, .0034), furc*.8, seed=2); P['tarsus'] = tarsus(.21, .019, q, dk*2.4)
    P['wingF'] = wing(.98, .34, q, 'bee'); P['wingH'] = wing(.66, .25, q, 'bee')
    P['pollen'] = paint(mesh(disp(ell((0, 0, 0), (.09, .06, .06)), rough(.008, 60)), (-.12, -.1, -.1), (.12, .1, .1), q.res(30)), A(.95, .55, .06), M['soft'])
    gold = lambda v, n, ao: A(.95, .58, .16)*(1+.2*speck(v, 30))[:, None]
    if not worker:                               # wax-gold cuirass collar
        hexr = lambda p: .006*np.cos(p[:, 1]*70)*np.cos(p[:, 2]*70+p[:, 1]*40)
        co = I(.012, shell(disp(ell((.10, 0, .02), (.235, .225, .215)), hexr), .0, .014), half((-1, 0, .15), -.115)); co = S(.02, co, ell((.36, 0, .05), (.12, .11, .115)))
        P['cuirass'] = paint(mesh(co, (.08, -.27, -.24), (.38, .27, .27), q.res(80)), gold, M['gold'])
    if hero:                                     # honeycomb crown
        ps = []
        for i in range(-3, 4):
            a = i*.36; c = A(.10+.10*np.cos(a)-.02, .20*np.sin(a), .20-.012*i*i); h = .20-.030*abs(i); ps += [cone(c, c+A(-.05-.02*np.cos(a), .04*np.sin(a), h), .024, .006), ball(c+A(-.055-.02*np.cos(a), .043*np.sin(a), h), .020 if i else .030)]
        band = lambda p: np.hypot(np.hypot((p[:, 0]-.09)*.95, p[:, 1])-.195, (p[:, 2]-.195+.35*(p[:, 1]**2))*.45)-.016
        P['crown'] = paint(mesh(U(.018, band, *ps), (-.18, -.30, .08), (.36, .30, .50), q.res(130)), gold, M['gold'])
    return P

def larva(q):
    pr = []; n = 9
    for i in range(n): x = i/n*.62; w = .13*np.sin((i+.7)/(n+.6)*np.pi)**.6; pr += [(x+.004, w*.86), (x+.034, w), (x+.064, w*.86)]
    m = loft([(-.015, 1e-4)]+pr+[(.655, 1e-4)], q.seg(28), bend=.35); return {'larva': paint(m, lambda v, nn, ao: mixc(A(.86, .72, .50), A(.55, .28, .10), sstep(.60, .66, v[:, 0])), M['soft'])}

# ---------------------------------------------------------------- joint layouts used by rig.py
RIG = {
 'ant': dict(neck=(.345, 0, .065), pet=(-.315, 0, -.02), petL=.155, gst=[.0, .225, .205], hips=[(.15, .115, -.10), (-.01, .115, -.10), (-.17, .11, -.10)],
   seg=(.12, .42, .42, .25), eye=(.345, .165, .09), eyeyaw=.33, eyepitch=.02, lidopen=(.62, .55), mand=(.49, .115, -.095), mandrest=.30, jaw=(.44, 0, -.15), ant=(.485, .058, .088), antL=(.33, .135, .135, .135), stand=.60, reach=(.62, .60, .66), wing=None, helm=1),
 'termite': dict(neck=(.33, 0, .05), pet=(-.30, 0, 0), petL=.0, gst=[.0, .285, .265], hips=[(.13, .15, -.10), (-.03, .15, -.10), (-.19, .145, -.10)],
   seg=(.12, .33, .34, .19), eye=(.44, .160, .075), eyeyaw=.36, eyepitch=.02, lidopen=(.55, .50), mand=(.57, .115, -.06), mandrest=.34, jaw=(.50, 0, -.13), ant=(.575, .085, .055), antL=(.16, .15, .15, .15), stand=.50, reach=(.55, .54, .58), wing=None, helm=0),
 'wasp': dict(neck=(.335, 0, .055), pet=(-.27, 0, .0), petL=.20, gst=[.0, .165, .165, .165], hips=[(.15, .10, -.14), (.0, .105, -.14), (-.14, .095, -.13)],
   seg=(.11, .36, .40, .28), eye=(.195, .160, .065), eyeyaw=.40, eyepitch=.02, lidopen=(.60, .60), mand=(.275, .072, -.165), mandrest=.25, jaw=(.235, 0, -.225), ant=(.305, .045, .085), antL=(.20, .155, .155, .155), stand=.62, reach=(.60, .62, .68), wing=((.06, .13, .165), (-.05, .12, .145)), helm=0),
 'bee': dict(neck=(.30, 0, .04), pet=(-.26, 0, .0), petL=.05, gst=[.0, .145, .155, .155], hips=[(.13, .10, -.14), (-.01, .105, -.14), (-.14, .095, -.13)],
   seg=(.10, .30, .31, .21), eye=(.190, .152, .055), eyeyaw=.40, eyepitch=.02, lidopen=(.62, .62), mand=(.270, .066, -.160), mandrest=.25, jaw=(.235, 0, -.215), ant=(.300, .045, .080), antL=(.18, .115, .115, .115), stand=.50, reach=(.50, .52, .56), wing=((.05, .13, .165), (-.05, .12, .145)), helm=0),
}
KITS = {                                         # name: (species, builder)
 'rhex': ('ant', lambda q: crimson_ant(q, hero=True)), 'soldier': ('ant', lambda q: crimson_ant(q)), 'antwork': ('ant', lambda q: crimson_ant(q, worker=True)),
 'torr': ('termite', lambda q: termite(q, hero=True)), 'termite': ('termite', lambda q: termite(q)), 'termwork': ('termite', lambda q: termite(q, worker=True)),
 'vex': ('wasp', lambda q: wasp(q, hero=True)), 'wasp': ('wasp', lambda q: wasp(q)),
 'aurelia': ('bee', lambda q: bee(q, hero=True)), 'bee': ('bee', lambda q: bee(q)), 'beework': ('bee', lambda q: bee(q, worker=True)),
}
SCALE = {'rhex': 1.12, 'torr': 1.38, 'termite': 1.08, 'termwork': .8, 'vex': 1.40, 'wasp': 1.22, 'aurelia': 1.30, 'bee': 1.05, 'beework': .95, 'antwork': .85, 'soldier': 1.0}

def build(name, lv='hi'):
    q = Q(lv); sp, fn = KITS[name]; P = fn(q)
    for k in list(P):
        if k in ('mandL', 'pauldL'): P[k[:-1]+'R'] = mirror(P[k])
        if k in ('wingF', 'wingH'):
            r = mirror(P[k]); r['uv'] = P[k]['uv']; P[k+'R'] = r; P[k+'L'] = P.pop(k)
    return P
