"""The world, at insect scale (1 unit = 1 cm). Geography of the battlefield never changes:
  west (-X)  ant lines and tall grass        east (+X)  termite fortress, front wall at x = 22
  north (+Y) the garden tree; two of its roots make the narrow passage (x = -8, y = 26..62)
Every builder returns numpy meshes; statics are merged so Cycles keeps their BVHs between frames."""
import os, hashlib, inspect, numpy as np, bpy, cv2
import bl
from sdf import *
from mathx import *
CACHE = os.environ.get('BL_CACHE', '/tmp/blcache'); os.makedirs(CACHE, exist_ok=True)

def cached(fn):
    def w(*a, **k):
        key = hashlib.md5((inspect.getsource(fn)+repr(a)+repr(sorted(k.items()))).encode()).hexdigest()[:12]; f = f'{CACHE}/{fn.__name__}_{key}.npz'
        if os.path.exists(f): return dict(np.load(f))
        m = fn(*a, **k); np.savez(f+'.tmp.npz', **m); os.replace(f+'.tmp.npz', f); return m
    return w

# ---------------------------------------------------------------- materials
def emat(name, tex=None, htex=None, scale=.1, box=False, uv=False, rough=.85, spec=.3, bump=.6, bdist=.08, trans=0., tcol=(1.6, 1.3, .6, 1), detail=0., tex2=None, htex2=None, scale2=.1, coat=0., emit=0., det_scale=9.):
    if name in bl._mats: return bl._mats[name]
    m, n = bl.new_mat(name); a = n.attr('Col'); col = a.outputs['Color']; tc = n.new('ShaderNodeTexCoord'); ob = tc.outputs['UV'] if uv else tc.outputs['Object']
    def mp(s): x = n.new('ShaderNodeMapping'); x.inputs['Scale'].default_value = (s, s, s); n.link(ob, x.inputs[0]); return x.outputs[0]
    h = None; c = col; flat = tex2 is not None     # flat: ground, mapped from above, uses baked slopes instead of a bump node
    if tex: t = n.img(tex, ob if uv else mp(scale), box=box, ext='EXTEND' if uv else 'REPEAT').outputs[0]; c = n.mix(t, col, 1., 'MULTIPLY')
    if htex and not flat: h = n.img(htex, ob if uv else mp(scale), True, box=box, ext='EXTEND' if uv else 'REPEAT').outputs[0]
    if tex2:                                       # Mask attribute blends a second ground
        k = n.attr('Mask').outputs['Fac']; t2 = n.img(tex2, mp(scale2)).outputs[0]; c = n.mix(n.mix(t, t2, k), col, 1., 'MULTIPLY'); nr = []
        for hx, sc in ((htex, scale), (htex2, scale2)): f_, amp = bl.slopemap(hx); sp = n.img(f_, mp(sc), True).outputs[0]; v = n.new('ShaderNodeVectorMath', operation='MULTIPLY_ADD'); n.link(sp, v.inputs[0]); g_ = -2*amp*sc*bdist*bump; v.inputs[1].default_value = (g_, g_, 0); v.inputs[2].default_value = (-g_/2, -g_/2, 0); nr.append(v.outputs[0])
        mx = n.new('ShaderNodeMix', data_type='VECTOR'); n.set(mx.inputs[0], k); n.link(nr[0], mx.inputs[4]); n.link(nr[1], mx.inputs[5]); ad = n.new('ShaderNodeVectorMath', operation='ADD'); n.link(mx.outputs[1], ad.inputs[0]); n.link(n.new('ShaderNodeNewGeometry').outputs['Normal'], ad.inputs[1]); nz = n.new('ShaderNodeVectorMath', operation='NORMALIZE'); n.link(ad.outputs[0], nz.inputs[0]); flat = nz.outputs[0]
    if detail:
        d = n.noise(ob, det_scale, 2., .6); c = n.mix(c, n.mix((1-detail, 1-detail, 1-detail, 1), (1+detail, 1+detail, 1+detail, 1), d), 1., 'MULTIPLY')
        if h is None and not flat: h = d
    k = dict(color=c, rough=rough, spec=spec)
    if flat: k['normal'] = flat
    elif h is not None: k['normal'] = n.bump(h, bump, bdist)
    if coat: k.update(coat=coat, coat_rough=.08)
    if emit: k.update(emit=c, emit_s=emit)
    sh = bl.principled(n, **k)
    if trans:
        t = n.new('ShaderNodeBsdfTranslucent'); n.set(t.inputs[0], n.mix(c, tcol, 1., 'MULTIPLY')); mx = n.new('ShaderNodeMixShader'); mx.inputs[0].default_value = trans; n.link(sh.outputs[0], mx.inputs[1]); n.link(t.outputs[0], mx.inputs[2]); sh = mx
    if emit > 1: n.link(sh.outputs[0], n.out.inputs[0])
    else: q = np.array(bl.avgcol(tex)) if tex else np.ones(3); bl.finish(n, sh, n.mix(col, (*(q if not tex2 else (q+bl.avgcol(tex2))/2), 1), 1., 'MULTIPLY'), trans)
    bl._mats[name] = m; return m
MAT = {
 'ground': lambda: emat('ground', 'soil.png', 'soil_h.png', .11, rough=.93, spec=.15, bump=.75, bdist=.10, tex2='crack.png', htex2='crack_h.png', scale2=.052, detail=.30, det_scale=5.),
 'bark': lambda: emat('bark', 'bark.png', 'bark_h.png', .085, box=True, rough=.9, spec=.2, bump=1., bdist=.28, detail=.22, det_scale=2.),
 'bigbark': lambda: emat('bigbark', 'bark.png', 'bark_h.png', .012, box=True, rough=.95, spec=.1, bump=1., bdist=1.5),
 'mud': lambda: emat('mud', 'clay.png', 'clay_h.png', .13, box=True, rough=.93, spec=.15, bump=.8, bdist=.10, detail=.35, det_scale=2.4),
 'cave': lambda: emat('cave', 'clay.png', 'clay_h.png', .17, box=True, rough=.88, spec=.25, bump=.9, bdist=.09, detail=.35, det_scale=4.),
 'rock': lambda: emat('rock', None, None, rough=.78, spec=.35, bump=.45, bdist=.05, detail=.45, det_scale=3.2),
 'grass': lambda: emat('grass', 'grass.png', None, uv=True, rough=.55, spec=.35, trans=.42, tcol=(1.5, 1.5, .55, 1)),
 'grassdry': lambda: emat('grassdry', 'grass_dry.png', None, uv=True, rough=.65, spec=.25, trans=.38, tcol=(1.45, 1.15, .6, 1)),
 'leafdry': lambda: emat('leafdry', 'leaf_dry.png', 'leaf_h.png', uv=True, rough=.62, spec=.3, bump=.7, bdist=.12, trans=.30, tcol=(1.7, 1.05, .45, 1)),
 'leafgreen': lambda: emat('leafgreen', 'leaf_green.png', 'leaf_h.png', uv=True, rough=.48, spec=.4, bump=.6, bdist=.10, trans=.42, tcol=(1.6, 1.7, .5, 1)),
 'wax': lambda: emat('wax', 'wax.png', 'wax_h.png', .16, box=True, rough=.42, spec=.45, bump=.25, bdist=.05, trans=.35, tcol=(1.5, .95, .35, 1), emit=.05),
 'honey': lambda: emat('honey', None, None, rough=.06, spec=.7, coat=1., trans=.55, tcol=(1.9, 1.1, .35, 1), emit=.22),
 'moss': lambda: emat('moss', 'moss.png', 'moss_h.png', .5, box=True, rough=.9, spec=.1, bump=1., bdist=.10),
 'petal': lambda: emat('petal', None, None, rough=.6, spec=.25, trans=.45, tcol=(1.3, 1.2, 1., 1), detail=.10, det_scale=1.5),
 'cap': lambda: emat('cap', None, None, rough=.38, spec=.45, coat=.3, detail=.25, det_scale=1.2, bump=.2),
 'plain': lambda: emat('plain', None, None, rough=.75, spec=.25, detail=.3, det_scale=6., bump=.4, bdist=.03),
 'lamp': lambda: emat('lamp', None, None, rough=.3, emit=3.2),
 'cloth': lambda: emat('cloth', None, None, rough=.8, spec=.15, trans=.35, tcol=(1.4, 1., .9, 1), detail=.25, det_scale=7., bump=.3, bdist=.02),
}
def add(name, m, mat, col=None):
    me = bl.to_mesh(name, dict(m, m=np.zeros(len(m['t']), 'i4')), [MAT[mat]()])
    if 'mask' in m: a = me.attributes.new('Mask', 'FLOAT', 'POINT'); a.data.foreach_set('value', m['mask'].astype('f4'))
    return bl.obj(name, me, col)

# ---------------------------------------------------------------- helpers
def grid(u, v, f):
    """parametric sheet: f(U, V) -> (x, y, z); uv kept"""
    U_, V_ = np.meshgrid(u, v, indexing='ij'); P = np.stack(np.broadcast_arrays(*f(U_, V_)), -1).reshape(-1, 3); nv = len(v); i = (np.arange(len(u)-1)[:, None]*nv+np.arange(nv-1)[None]).ravel(); t = np.concatenate([np.stack([i, i+nv, i+nv+1], 1), np.stack([i, i+nv+1, i+1], 1)])
    m = finish(P, t); m['uv'] = np.stack([(U_.ravel()-u[0])/(u[-1]-u[0]), (V_.ravel()-v[0])/(v[-1]-v[0])], 1).astype('f4'); m['c'] = np.ones((len(P), 3), 'f4'); return m
def scatter(ms, idx, pos, q, s, tint=None):
    """merge many transformed copies: ms list of meshes, idx which one"""
    vs, ns, ts, cs, us = [], [], [], [], []; k = 0; pos = np.asarray(pos, 'f4'); s = np.asarray(s, 'f4'); s = s if s.ndim > 1 else np.repeat(s[:, None], 3, 1); R = qmat(q).astype('f4')
    for j, m in enumerate(ms):
        w = np.where(np.asarray(idx) == j)[0]
        if not len(w): continue
        v = np.einsum('nij,vnj->nvi', R[w], m['v'][:, None]*s[w][None]); v += pos[w][:, None]; nn = np.einsum('nij,vj->nvi', R[w], m['n']); c = np.repeat(m['c'][None], len(w), 0)
        if tint is not None: c = c*np.asarray(tint, 'f4')[w][:, None]
        vs.append(v.reshape(-1, 3)); ns.append(nn.reshape(-1, 3)); cs.append(c.reshape(-1, 3)); ts.append((m['t'][None]+(np.arange(len(w))*len(m['v']))[:, None, None]).reshape(-1, 3)+k); k += len(w)*len(m['v'])
        if 'uv' in m: us.append(np.tile(m['uv'], (len(w), 1)))
    o = dict(v=np.concatenate(vs), n=np.concatenate(ns), t=np.concatenate(ts), c=np.concatenate(cs)); o['ao'] = np.ones(len(o['v']), 'f4')
    if us and len(us) == len(vs): o['uv'] = np.concatenate(us)
    return o
def tube(pts, rad, segs=12, n=None, twist=0., uvs=True, disp_=None):
    p = np.asarray(pts, float); m = n or len(p)*4; t = np.linspace(0, 1, m); c = spline(t, p); r = np.interp(t, np.linspace(0, 1, len(rad)), rad); d = norm(np.gradient(c, axis=0)); u = norm(np.cross(d, [.13, .31, .94])); w = np.cross(d, u); a = np.linspace(0, 2*np.pi, segs, endpoint=False)
    rr = r[:, None]*(1 if disp_ is None else 1+disp_(t[:, None], a[None])); V = c[:, None]+(np.cos(a+twist*t[:, None])*rr)[..., None]*u[:, None]+(np.sin(a+twist*t[:, None])*rr)[..., None]*w[:, None]
    i = (np.arange(m-1)[:, None]*segs+np.arange(segs)[None]).ravel(); j = (np.arange(m-1)[:, None]*segs+(np.arange(segs)[None]+1) % segs).ravel(); T = np.concatenate([np.stack([i, j, j+segs], 1), np.stack([i, j+segs, i+segs], 1)]); o = finish(V.reshape(-1, 3), T)
    if np.sum((o['n']*(o['v']-np.repeat(c, segs, 0)))) < 0: o['t'] = o['t'][:, ::-1]; o['n'] = -o['n']
    o['c'] = np.ones((len(o['v']), 3), 'f4'); return o
_tx = {}
def texh(name, x, y, scale):                      # sample a height texture for real displacement
    if name not in _tx: _tx[name] = cv2.imread(f'{bl.TEX}/{name}', 0).astype('f4')/255
    im = _tx[name]; n = im.shape[0]; u = (np.asarray(x)*scale % 1)*n-.5; v = ((1-np.asarray(y)*scale) % 1)*n-.5; i = np.floor(u).astype(int); j = np.floor(v).astype(int); f = u-i; g = v-j; w = lambda a, b: im[(j+b) % n, (i+a) % n]
    return (w(0, 0)*(1-f)+w(1, 0)*f)*(1-g)+(w(0, 1)*(1-f)+w(1, 1)*f)*g

# ---------------------------------------------------------------- plants, stones, litter
def blade(h=1., w=.035, bend=.35, twist=.5, seed=0, n=12):
    def f(u, v):
        wd = w*np.clip(1.15-u**2.6*1.15, .0, 1)*(.55+.45*np.minimum(1, u*6)); a = twist*u+seed; ox = bend*u**2.1; z = h*(u-.16*bend*u**3); return ox+v*wd*np.sin(a)*.5-.25*wd*np.abs(v)*0, v*wd*np.cos(a), z+.35*wd*v*v
    m = grid(np.linspace(0, 1, n), np.array([-1, 0, 1.]), f); m['uv'] = m['uv'][:, ::-1].copy(); m['c'] = np.repeat((.55+.45*sstep(0, .25, m['uv'][:, 1]))[:, None], 3, 1).astype('f4'); return m
BLADES = lambda: [blade(1., .030+.012*(i % 3), .12+.11*i, .3+.4*(i % 4), i*1.7) for i in range(8)]+[blade(1., .026, .9, .8, 2.), blade(.85, .03, 1.15, .4, 4.)]
def fallen_leaf(kind=0, L=10., curl=1., seed=0, nu=46, nv=28):
    r = np.random.default_rng(seed); ph = r.uniform(0, 6, 4)
    def f(u, v):
        if kind == 0: w = np.sin(np.pi*np.clip(u*1.02, 0, 1)**.85)**.8*(1+.05*np.sin(u*70))*.30
        elif kind == 1: w = np.sin(np.pi*np.clip(u, 0, 1)**.8)**.7*(.72+.32*np.abs(np.cos(u*np.pi*3.4+.3)))*.36
        else: w = np.sin(np.pi*np.clip(u, 0, 1)**.6)**.65*.42
        y = v*w*L; c = curl*(.55*(v*w*L)**2/L*1.3+.10*L*np.sin(u*2.6+ph[0])*u+.035*L*np.sin(u*9+v*3+ph[1])*np.abs(v)+.02*L*np.sin(v*7+ph[2]))+.012*L*np.abs(v)*np.cos(u*56-np.abs(v)*18); return u*L-L/2, y*(1-.12*curl*np.abs(v)), c
    return grid(np.linspace(0, 1, nu), np.linspace(-1, 1, nv), f)
def stone(seed=0, res=30):
    r = np.random.default_rng(seed); s = r.uniform(.7, 1.25, 3)*[1, 1, .72]; pl = [half(norm(r.normal(size=3)), r.uniform(.62, .95)) for _ in range(6)]
    def f(p):
        d = ell((0, 0, 0), s)(p)
        for h in pl: d = -smin(-d, -h(p), .18)
        return d
    m = mesh(disp(f, rough(.035, 7, seed)), (-1.5,)*3, (1.5,)*3, res, .4); return paint(m, lambda v, n, ao: np.broadcast_to(A3(.27, .225, .175), v.shape)*(1+.6*fbm2(v[:, 0]*3+seed, v[:, 1]*3+v[:, 2]*2, seed))[:, None])
A3 = lambda *v: np.array(v, 'f4')
def boulder_(i):
    m = stone(20+i, 60); v = m['v']; n = fbm2(v[:, 0]*2.1+v[:, 2], v[:, 1]*2.1-v[:, 2]*1.3, 31+i, 5); m['v'] = (v+m['n']*(.09*n+.03*fbm2(v[:, 0]*9+v[:, 2]*5, v[:, 1]*9, 7, 2))[:, None]).astype('f4'); m['n'] = finish(m['v'], m['t'])['n']
    ms = sstep(.05, .6, m['n'][:, 2]+.6*n)[:, None]*sstep(-.1, .3, fbm2(v[:, 0]*1.3, v[:, 1]*1.3, 5))[:, None]; m['c'] = (A3(.17, .145, .115)*(1+.9*n[:, None])*(1-ms*.8)+A3(.07, .095, .025)*ms*.8).astype('f4'); return m
def twig(L=20, r=.45, seed=0):
    g = np.random.default_rng(seed); n = 7; p = np.stack([np.linspace(-L/2, L/2, n), np.cumsum(g.normal(0, .05*L, n)), np.abs(np.cumsum(g.normal(0, .015*L, n)))], 1); m = tube(p, r*np.array([1, .95, .85, .8, .6, .35]), 14, 60, disp_=lambda t, a: .10*np.sin(a*5+t*30)+.07*np.sin(t*90)); ms = [m]
    for k in range(3): q = p[1+k*2]; d = norm(g.normal(size=3)*[1, 1, .15]+[.6, 0, .12]); ms.append(tube([q, q+d*L*.07, q+d*L*.14], [r*.55, r*.4, r*.08], 9, 16))
    for x in ms: x['c'] = (A3(.24, .16, .10)[None]*(1+.5*fbm2(x['v'][:, 0]*1.2, x['v'][:, 1]*4+x['v'][:, 2]*3, seed))[:, None]).astype('f4')
    return join(*ms)
def mushroom(h=6, r=2.6, seed=0):
    prof = [(h*.98, 1e-3), (h*.975, r*.3), (h*.92, r*.7), (h*.80, r*.97), (h*.72, r*1.0), (h*.70, r*.93), (h*.76, r*.6), (h*.79, r*.16)]; x = np.linspace(0, 1, 60); k = np.linspace(0, 1, len(prof)); pr = np.c_[np.interp(x, k, [p[0] for p in prof]), np.interp(x, k, [p[1] for p in prof])]
    from scipy.ndimage import gaussian_filter1d as g1; pr = g1(pr, 1.6, axis=0, mode='nearest'); pr[0, 1] = 1e-3; cap = loft(pr[::-1], 48); cap = xform(cap, qy(-np.pi/2)); under = cap['n'][:, 2] < -.05; a = np.arctan2(cap['v'][:, 1], cap['v'][:, 0]); rr = np.hypot(cap['v'][:, 0], cap['v'][:, 1])/r
    cap['c'] = np.where(under[:, None], A3(.62, .48, .32)*(.55+.45*np.sin(a*64)[:, None]**2), A3(.42, .10, .035)*(1-.45*rr[:, None])+A3(.45, .25, .10)*rr[:, None]**3).astype('f4'); st = tube([(0, 0, -.5), (.1*r, 0, h*.35), (0, .05*r, h*.8)], [r*.26, r*.17, r*.15], 20, 20); st['c'] = np.broadcast_to(A3(.66, .54, .38), st['v'].shape).copy(); return join(cap, st)

def nugget():
    """20-sided grain for the smallest crumbs"""
    g = (1+5**.5)/2; v = np.array([(-1, g, 0), (1, g, 0), (-1, -g, 0), (1, -g, 0), (0, -1, g), (0, 1, g), (0, -1, -g), (0, 1, -g), (g, 0, -1), (g, 0, 1), (-g, 0, -1), (-g, 0, 1)], float); t = np.array([(0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11), (1, 5, 9), (5, 11, 4), (11, 10, 2), (10, 7, 6), (7, 1, 8), (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8), (3, 8, 9), (4, 9, 5), (2, 4, 11), (6, 2, 10), (8, 6, 7), (9, 8, 1)])
    v = norm(v)*np.random.default_rng(5).uniform(.6, 1.1, 12)[:, None]*[1.05, .9, .7]; m = finish(v, t); m['c'] = np.full((12, 3), 1., 'f4')*A3(.27, .225, .175); m['ao'] = np.ones(12, 'f4'); return m
def litter(rng, region, n_blade, n_leaf, n_peb, n_twig, ground, keep=None, hmin=10, hmax=24, tag='', dry=.45, leafL=(6, 13), boulder=6, crumbs=2500):
    """region(n) -> xy samples; keep(x, y) masks space the action needs"""
    def pick(n, pad=0):
        p = region(rng, int(n*2.2)+10); 
        if keep is not None: p = p[keep(p[:, 0], p[:, 1], pad)]
        return p[:n]
    p = pick(n_blade, 1.0); n = len(p); 
    if n:
        B = BLADES(); h = rng.uniform(hmin, hmax, n)*(.75+.35*fbm2(p[:, 0]*.07, p[:, 1]*.07, 3)); q = qmul(qz(rng.uniform(0, 6.28, n)), qx(rng.normal(0, .07, n))); z = ground(p[:, 0], p[:, 1])-.2; P = np.c_[p, z]; k = rng.integers(0, len(B), n); S_ = np.stack([h, h*rng.uniform(.8, 1.5, n), h], 1); d = rng.random(n) < dry+.25*fbm2(p[:, 0]*.05, p[:, 1]*.05, 9); t = rng.uniform(.7, 1.2, (n, 1))*np.ones(3)
        for nm, w in (('grass', ~d), ('grassdry', d)):
            if w.any(): add(tag+nm, scatter(B, k[w], P[w], q[w], S_[w], t[w]), nm)
    p = pick(n_leaf, 3.); n = len(p)
    if n:
        V = [fallen_leaf(i % 3, 1., .5+.35*i, i) for i in range(6)]; L = rng.uniform(*leafL, n); q = qmul(qz(rng.uniform(0, 6.28, n)), ypr(0, rng.normal(0, .16, n), rng.normal(0, .22, n))); add(tag+'leaves', scatter(V, rng.integers(0, 6, n), np.c_[p, ground(p[:, 0], p[:, 1])+.05*L], q, L, rng.uniform(.65, 1.25, (n, 1))*np.array([1, 1, 1])*np.stack([np.ones(n), rng.uniform(.7, 1.05, n), rng.uniform(.6, 1.1, n)], 1)), 'leafdry')
    p = pick(n_peb, .5); n = len(p); st = [stone(i, q) for q in (15, 10, 7) for i in range(5)]     # smaller stones get fewer triangles
    if n: s = .10+.55*rng.random(n)**4; P = np.c_[p, ground(p[:, 0], p[:, 1])-.15*s]; add(tag+'pebbles', scatter(st, rng.integers(0, 5, n)+5*(s < .36)+5*(s < .17), P, norm(rng.normal(size=(n, 4))*[1, .3, .3, 1]), s, rng.uniform(.5, 1.35, (n, 1))*np.stack([np.ones(n), rng.uniform(.9, 1, n), rng.uniform(.78, 1, n)], 1)), 'rock')
    p = pick(crumbs, 0); n = len(p)
    if n: s = rng.uniform(.03, .11, n); add(tag+'crumbs', scatter([stone(9, 6), nugget()], (s < .085).astype(int), np.c_[p, ground(p[:, 0], p[:, 1])], norm(rng.normal(size=(n, 4))), s, rng.uniform(.35, .9, (n, 1))*A3(.75, .6, .45)), 'plain')
    p = pick(boulder, 5.); n = len(p)
    if n: s = rng.uniform(1.6, 4.2, n); add(tag+'boulders', scatter([boulder_(i) for i in range(3)], rng.integers(0, 3, n), np.c_[p, ground(p[:, 0], p[:, 1])+.1*s], qz(rng.uniform(0, 6.28, n)), s, rng.uniform(.7, 1.1, (n, 1))*np.ones(3)), 'rock')
    p = pick(n_twig, 2.); n = len(p)
    if n: add(tag+'twigs', scatter([twig(1., .024, i) for i in range(3)], rng.integers(0, 3, n), np.c_[p, ground(p[:, 0], p[:, 1])+.25], qmul(qz(rng.uniform(0, 6.28, n)), qy(rng.normal(0, .05, n))), rng.uniform(9, 24, n), rng.uniform(.6, 1.2, (n, 1))*np.ones(3)), 'plain')

def canopy(sund, center=(0, 0), z=75, n=520, spread=150, seed=5, size=(9, 20), holes=(), mat='leafgreen'):
    """leaves overhead: they carve the light into shafts. holes = (x, y, r) ground spots kept sunlit"""
    r = np.random.default_rng(seed); d = np.asarray(sund, float); p = np.c_[r.uniform(-spread, spread, (n, 2)), r.uniform(z*.8, z*1.35, n)]; g = p[:, :2]-d[:2]/d[2]*p[:, 2:3]; clump = fbm2(p[:, 0]*.030, p[:, 1]*.030, seed) > -.10; ok = clump
    for x, y, rr in holes: ok &= np.hypot(g[:, 0]-x, g[:, 1]-y) > rr
    p = p[ok]+[center[0], center[1], 0]; k = len(p); V = [fallen_leaf(i % 2, 1., .35, 40+i, 16, 9) for i in range(4)]; add('canopy', scatter(V, r.integers(0, 4, k), p, qmul(qz(r.uniform(0, 6.28, k)), ypr(0, r.normal(0, .5, k), r.normal(0, .5, k))), r.uniform(*size, k), r.uniform(.6, 1.2, (k, 1))*np.ones(3)), mat)

def backdrop(r0=230, n=16, seed=8, col=(.55, .5, .42), skip=None):
    """far trunks and undergrowth, softened later by aerial perspective"""
    r = np.random.default_rng(seed); ms = []
    for i in range(n):
        a = 2*np.pi*(i+r.uniform(-.3, .3))/n; R = r.uniform(r0, r0*2.1); w = r.uniform(12, 30)
        if skip and skip(a): continue
        x, y = R*np.cos(a), R*np.sin(a); ms.append(tube([(x, y, -10), (x+r.normal(0, 6), y, 160), (x+r.normal(0, 20), y, 420)], [w*1.7, w, w*.85], 18, 24, disp_=lambda t, b: .10*np.sin(b*4+t*3)+.05*np.sin(b*9)))
    m = join(*ms); m['c'][:] = col; add('farTrunks', m, 'bigbark'); V = [fallen_leaf(0, 1., .4, 60+i, 12, 7) for i in range(3)]; k = 900; a = r.uniform(0, 6.28, k); R = r.uniform(r0*.75, r0*1.5, k); P = np.c_[R*np.cos(a), R*np.sin(a), np.abs(r.normal(0, 34, k))]; add('farBush', scatter(V, r.integers(0, 3, k), P, norm(r.normal(size=(k, 4))), r.uniform(14, 34, k), r.uniform(.5, 1.2, (k, 1))*np.ones(3)), 'leafgreen')

# ================================================================= THE BATTLEFIELD
FORT = np.array([36., 0.]); PASS_X = -8.
def bf_ground(x, y):
    x = np.asarray(x, float); y = np.asarray(y, float); r = np.hypot(x-2, y); h = 1.1*fbm2(x*.045, y*.045, 1, 3)*sstep(8, 45, r)+.16*fbm2(x*.23, y*.23, 2, 3); h = h+2.6*sstep(45, 95, r)*(.6+.5*fbm2(x*.03, y*.03, 4, 2))
    rf = np.hypot(x-FORT[0], y-FORT[1]); h = h+2.2*sstep(26, 12, rf); return h-.4*sstep(5.0, 1.5, np.abs(x-PASS_X-1.2*np.sin(y*.12)))*sstep(24, 32, y)
def ground_mesh(f, lo, hi, step, cr=lambda x, y: 0*x, amp=.22, hole=None):
    xs = np.arange(lo[0], hi[0]+step, step); ys = np.arange(lo[1], hi[1]+step, step); X_, Y_ = np.meshgrid(xs, ys, indexing='ij'); mk = np.clip(cr(X_, Y_), 0, 1); Z_ = f(X_, Y_)+amp*mk*(texh('crack_h.png', X_, Y_, .052)-.8)+.09*(1-mk)*(texh('soil_h.png', X_, Y_, .11)-.3)
    if hole is not None: Z_ = hole(X_, Y_, Z_)
    P = np.stack([X_, Y_, Z_], -1).reshape(-1, 3); nv = len(ys); i = (np.arange(len(xs)-1)[:, None]*nv+np.arange(nv-1)[None]).ravel(); m = finish(P, np.concatenate([np.stack([i, i+nv, i+nv+1], 1), np.stack([i, i+nv+1, i+1], 1)])); m['mask'] = mk.ravel().astype('f4'); v = .82+.35*fbm2(X_*.06, Y_*.06, 7, 3).ravel(); m['c'] = np.repeat(v[:, None], 3, 1).astype('f4'); return m
@cached
def fortress(res=230, broken=0):
    """termite citadel: fused spires, buttresses, galleries. broken=1 has the front wall breached"""
    r = np.random.default_rng(12); T = [((36, 0), 7.5, 30), ((30, -9), 4.6, 19), ((31, 9.5), 4.4, 21), ((41, -10), 4.8, 23), ((44, 8), 5.2, 25), ((27, 1.5), 3.6, 13), ((36, 15.5), 3.4, 15), ((37, -16), 3.2, 14), ((48, -2), 4.2, 18)]
    pr = [cone((x, y, -2), (x+r.normal(0, .9), y+r.normal(0, .9), h), R, .7) for (x, y), R, h in T]
    for (x, y), R, h in T:
        for k in range(4): a = r.uniform(0, 6.28); pr.append(cone((x+np.cos(a)*R*.85, y+np.sin(a)*R*.85, -1), (x+np.cos(a)*R*.35, y+np.sin(a)*R*.35, h*r.uniform(.45, .8)), R*.36, .35))
    wall = U(1.2, *[cone((22+1.5*abs(np.sin(i*1.7)), -18+4*i, -1), (23+1.2*abs(np.sin(i*1.7)), -18+4*i, 5.2+1.4*np.sin(i*2.3)), 2.1, 1.0) for i in range(10)], *[cone((22.5, -18+4*i, 1.5), (22.5, -14+4*i, 1.8), 1.7, 1.7) for i in range(9)])
    f = U(1.6, *pr); f = U(1.3, f, wall, ell((25.5, -3.2, 8.2), (4.4, 3.6, .9)), cone((27, -3, 1), (26, -3.1, 8), 2.6, 2.4))
    if broken: f = S(.8, f, ball((21.2, 4.5, 4.6), 3.6), ball((22.5, 7.5, 6.5), 2.7), ball((24.5, 3.2, 7.4), 2.2))
    hs = [];
    for (x, y), R, h in T:
        for k in range(int(h*.8)): a = r.uniform(0, 6.28); z = r.uniform(2.5, h*.85); q = R*(1-.85*z/h)+.5; hs.append(ell((x+np.cos(a)*q, y+np.sin(a)*q, z), (.62, .62, .85)))
    gates = [ell((20.8, yy, 1.4), (3.4, 1.7, 2.1)) for yy in (-10.2, 1.8, 13.8)]
    def h(p):
        q = p.copy(); q[:, 0] += .35*np.sin(p[:, 2]*.9+p[:, 1]*.4); d = f(q); d += .30*fbm2(p[:, 0]*.5+p[:, 2]*.13, p[:, 1]*.5-p[:, 2]*.13, 5, 3)+.17*np.sin(p[:, 2]*3.1+2.2*fbm2(p[:, 0]*.35, p[:, 1]*.35, 6, 2))*.5
        near = np.abs(d) < 1.5; P_ = p[near]; dn = d[near]
        for g in hs+gates: dn = -smin(-dn, g(P_), .25)
        d[near] = dn; return d.astype('f4')
    m = mesh(h, (17.5, -22, -1.5), (56, 22, 33), res, .9); c = A3(.62, .43, .29)*(1+.35*fbm2(m['v'][:, 0]*.35, m['v'][:, 2]*.5+m['v'][:, 1]*.3, 3, 3))[:, None]; m['c'] = (c*2.1*(.25+.75*m['ao'][:, None]**1.3)).astype('f4'); return m
@cached
def roots(res=230):
    """the garden tree's buttress roots; the middle pair forms the narrow passage"""
    L = [(-15.8, 20, 1.2), (-14.8, 30, 3.8), (-14.2, 44, 5.0), (-15.6, 58, 7.0), (-12, 74, 13)]; R_ = [(-.6, 19, 1.0), (-1.0, 30, 3.6), (-1.6, 44, 4.8), (.4, 58, 7.0), (2, 74, 13)]; O = [(24, 34, .8), (16, 47, 3.0), (11, 60, 6.2), (8, 76, 12)]; W = [(-50, 40, .6), (-36, 52, 3.4), (-24, 62, 7.), (-12, 78, 12)]
    f = U(1.6, chain(L, [1.6, 3.6, 4.3, 5.6, 9], 1.), chain(R_, [1.4, 3.4, 4.2, 5.4, 9], 1.), chain(O, [1., 2.9, 4.4, 8], 1.), chain(W, [1., 3., 4.6, 8], 1.), cone((-4, 92, -8), (-3, 96, 60), 19, 15), chain([(-14.5, 34, 5), (-21, 37, 2.2), (-28, 34, -.5)], [2., 1.5, .7], .6), chain([(-1.3, 38, 5), (5, 41, 2.4), (12, 37, -.4)], [2., 1.4, .6], .6))
    def h(p): return (f(p)+.55*fbm2(p[:, 0]*.32, p[:, 1]*.10+p[:, 2]*.1, 5, 3)+.20*np.sin(p[:, 0]*2.4+p[:, 2]*1.9+2.5*fbm2(p[:, 1]*.12, p[:, 2]*.2, 8, 2))).astype('f4')
    m = mesh(h, (-46, 17, -3), (24, 78, 26), res, 1.4); m['c'] = (A3(1.5, 1.32, 1.12)*(.25+.75*m['ao'][:, None])*(1+.3*fbm2(m['v'][:, 0]*.2, m['v'][:, 1]*.2, 3, 3))[:, None]).astype('f4'); return m
def trunk():
    m = tube([(-4, 98, -8), (-3, 98, 60), (4, 96, 170), (0, 90, 330)], [23, 17, 14.5, 13], 60, 90, disp_=lambda t, a: .10*np.sin(a*5+t*5)+.06*np.sin(a*11-t*9)+.03*np.sin(a*23)); m['c'][:] = A3(1.45, 1.28, 1.1); return m
def bf_keep(x, y, pad):
    a = (np.abs(x+4) < 27-pad*0+pad) & (np.abs(y+1) < 21+pad); f = np.hypot(x-FORT[0], (y-FORT[1])*.85) < 22+pad; p = (np.abs(x-PASS_X) < 7+pad) & (y > 14) & (y < 66); return ~(a | f | p)
def battlefield(broken=0, hole=None, grass=1500, light='day', small=False, extra_keep=None, step=.30, field=True, clear=()):
    """whole exterior set. returns ground(x, y)"""
    rng = np.random.default_rng(77); cr = lambda x, y: sstep(38, 20, np.hypot((x-2)*.9, y))*sstep(-.55, .25, fbm2(x*.06, y*.06, 11, 3)+.35)
    add('ground', ground_mesh(bf_ground, (-72, -62), (72, 70), step, cr, hole=hole), 'ground'); far = ground_mesh(lambda x, y: bf_ground(x, y)-.6-5*sstep(120, 60, np.maximum(np.abs(x), np.abs(y))), (-420, -420), (420, 420), 6., amp=0); add('groundFar', far, 'ground')
    add('fortress', fortress(230 if not small else 150, broken), 'mud'); add('roots', roots(230 if not small else 150), 'bark'); add('trunk', trunk(), 'bigbark')
    keep = bf_keep if extra_keep is None else (lambda x, y, p: bf_keep(x, y, p) & extra_keep(x, y, p)); reg = lambda r, n: (lambda a, R: np.c_[R*np.cos(a), R*np.sin(a)])(r.uniform(0, 6.283, n), r.uniform(20, 112, n)**1.0)
    litter(rng, reg, grass, 90, 2200, 26, bf_ground, keep, 13, 30, 'bf_', leafL=(7, 15), boulder=16, crumbs=1500)
    inner = lambda r, n: np.c_[r.uniform(-31, 20, n), r.uniform(-22, 24, n)]; ok = (lambda x, y, p: np.hypot(x-FORT[0], y) > 14) if not clear else (lambda x, y, p: (np.hypot(x-FORT[0], y) > 14) & np.all([np.hypot(x-a, y-b) > c for a, b, c in clear], 0))
    litter(rng, inner, 0, 5 if field else 0, 1100, 1, bf_ground, ok, tag='in_', leafL=(5, 9), boulder=0, crumbs=7000)
    mu = [(18, 28, 0), (21, 31, 1), (15.5, 31.5, 2), (-27, 27, 3), (-30, 31, 4), (-24, 30, 5)]; add('shrooms', join(*[xform(mushroom(5+1.6*(i % 3), 2.2+.5*(i % 2), i), ypr(i, .08*(i % 3-1)), (x, y, bf_ground(x, y))) for x, y, i in mu]), 'cap')
    return bf_ground

# ================================================================= HIVE
def hexcell(depth=1.2, R=.56, wall=.085, seed=0):
    a = np.linspace(0, 2*np.pi, 7)[:-1]+np.pi/6; ro, ri = R, R-wall; P = []; rings = [(ro, 0), (ro, -.0), (ro-.02, .035), (ri+.02, .035), (ri, 0), (ri*.98, -depth)]
    for r, z in rings: P += [(r*np.cos(b), r*np.sin(b), z) for b in a]
    P.append((0, 0, -depth-.1)); T = []
    for k in range(len(rings)-1):
        for i in range(6): j = (i+1) % 6; T += [(k*6+i, k*6+j, (k+1)*6+j), (k*6+i, (k+1)*6+j, (k+1)*6+i)]
    b = (len(rings)-1)*6; T += [(b+i, b+(i+1) % 6, len(P)-1) for i in range(6)]; P = np.array(P, 'f4'); T = np.array(T); v = P[T].reshape(-1, 3); t = np.arange(len(v)).reshape(-1, 3); m = finish(v, t); m['c'] = np.repeat((.30+.70*sstep(-depth, .0, v[:, 2]))[:, None], 3, 1).astype('f4'); return m
def hexfill(R=.47, z=-.18, dome=.05):
    a = np.linspace(0, 2*np.pi, 13)[:-1]; P = [(0, 0, z+dome)]+[(R*.6*np.cos(b), R*.6*np.sin(b), z+dome*.8) for b in a]+[(R*np.cos(b), R*np.sin(b), z) for b in a]; T = [(0, 1+i, 1+(i+1) % 12) for i in range(12)]+[x for i in range(12) for x in ((1+i, 13+i, 13+(i+1) % 12), (1+i, 13+(i+1) % 12, 1+(i+1) % 12))]; m = finish(np.array(P), np.array(T)); m['c'] = np.ones((len(P), 3), 'f4'); return m
def comb(f, nu, nv, rng, hole=None, fill=.35, cap=.3, R=.56):
    """honeycomb over a curved sheet. f(u, v) -> (centre, quaternion) for arrays; returns cell mesh, honey mesh, caps"""
    i, j = np.meshgrid(np.arange(nu), np.arange(nv), indexing='ij'); u = (i-nu/2+.5*(j % 2)).ravel()*R*1.732; v = (j-nv/2).ravel()*R*1.5
    if hole is not None: k = ~hole(u, v); u, v = u[k], v[k]
    c, q = f(u, v); n = len(u); r = rng.random(n); r = np.clip(r+.35*fbm2(u*.25, v*.25, 5), 0, 1); t = rng.uniform(.8, 1.2, (n, 1))*np.ones(3); cells = scatter([hexcell(R=R)], np.zeros(n, int), c, q, np.ones(n), t); a = r < fill; b = r > 1-cap; H = scatter([hexfill(R*.84, -.22, .05)], np.zeros(a.sum(), int), c[a], q[a], np.ones(a.sum()), rng.uniform(.7, 1.2, (a.sum(), 1))*A3(.80, .30, .015)) if a.any() else None; C_ = scatter([hexfill(R*.92, .0, .10)], np.zeros(b.sum(), int), c[b], q[b], np.ones(b.sum()), rng.uniform(.8, 1.15, (b.sum(), 1))*A3(.95, .75, .5)) if b.any() else None; return cells, H, C_, (c, q)
def drip(L, r, seed=0): return loft([(-.3, r*1.6), (0, r*.9), (L*.3, r*.42), (L*.75, r*.36), (L*.9, r*.62), (L*.97, r*.45), (L, 1e-3)], 14)
def hive(breach=None, walls=None):
    """inside the hollow tree: two facing comb walls with a flight lane along +X, floor terrace, sunlit mouth at +X"""
    rng = np.random.default_rng(3); parts = []; 
    def side(s, y0, bow): 
        def f(u, v): y = y0+bow*(u/22)**2*-s+.5*np.sin(u*.22+s)+.4*np.sin(v*.3); n = norm(np.stack([0*u-.04*u*bow*.1, -s+0*u, 0*u], -1)); return np.stack([u, y, v+9], -1), qmul(look(n), qy(np.pi/2)*1.)
        return f
    for s, y0 in ((1, 11), (-1, -11)):
        hole = (lambda u, v: np.hypot(u-breach[0], v+9-breach[1]) < breach[2]*(1+.25*np.sin(np.arctan2(v+9-breach[1], u-breach[0])*5))) if breach and s > 0 else None; parts.append(comb(side(s, y0, 3.), 52, 30, rng, hole))
    def back(u, v): return np.stack([-24+.02*u*u, u, v+9], -1), qmul(look(np.stack([1+0*u, -.05*u, 0*u], -1)), qy(np.pi/2))
    parts.append(comb(back, 26, 30, rng))
    for i, (x, y, w, h) in enumerate(((-13, 5.5, 8, 14), (-9, -6, 7, 12), (9, 7, 7, 11), (14, -6.5, 8, 13))):   # hanging slabs
        for s in (1, -1):
            def f(u, v, s=s, x=x, y=y): n = norm(np.array([.25*(-1)**i, s, 0.])); t = np.array([n[1], -n[0], 0]); return np.array([x, y, 15.])+u[:, None]*t+n*.75*1.+np.stack([0*u, 0*u, v], -1), np.broadcast_to(qmul(look(n), qy(np.pi/2)), (len(u), 4))
            parts.append(comb(f, w, h, rng, lambda u, v, w=w, h=h: (np.abs(u)/(w*.5) )**2.5+((v-h*.1)/(h*.46))**2 > 1))
    o = [add('comb', join(*[p[0] for p in parts]), 'wax'), add('honey', join(*[p[1] for p in parts if p[1] is not None]), 'honey'), add('caps', join(*[p[2] for p in parts if p[2] is not None]), 'wax')]
    if walls is not None: walls += o; return
    fl = lambda x, y: .35*fbm2(np.asarray(x)*.25, np.asarray(y)*.25, 2, 3)+.35*sstep(6, 11, np.abs(y))*3; X_ = grid(np.linspace(-26, 34, 170), np.linspace(-14, 14, 90), lambda u, v: (u, v, fl(u, v))); X_['c'] = (A3(1.0, .9, .7)*(1+.3*fbm2(X_['v'][:, 0]*.5, X_['v'][:, 1]*.5, 4))[:, None]).astype('f4'); add('floor', X_, 'wax')
    c = [xform(drip(rng.uniform(.8, 3.2), rng.uniform(.10, .24)), qy(np.pi/2), (rng.uniform(-20, 22), s*rng.uniform(8.0, 9.4), rng.uniform(6, 19))) for s in (1, -1) for _ in range(22)]; d = join(*c); d['c'] = np.broadcast_to(A3(.85, .34, .02), d['v'].shape).copy(); add('drips', d, 'honey')
    shell_ = tube([(-46, 0, 10), (-20, 0, 10), (10, 0, 11), (30, 0, 11), (40, 0, 11)], [15, 19, 19, 16, 11], 150, 160, disp_=lambda t, a: .07*np.sin(a*9+t*14)+.05*np.sin(a*21+t*5)); shell_['t'] = shell_['t'][:, ::-1]; shell_['n'] = -shell_['n']; shell_['c'][:] = A3(1.2, .95, .7); add('hollow', shell_, 'bark'); return fl

# ================================================================= UNDERGROUND
@cached
def cave_mesh(kind, res=190):
    if kind == 'city':                              # arrival tunnel (x<-20) opening on the great hall
        r = np.random.default_rng(5); air = U(3., ell((8, 0, 7), (30, 24, 13)), chain([(-64, 5, 1.9), (-44, -5, 2.0), (-30, 2, 2.3), (-18, 0, 3.6)], [2.8, 3.0, 3.3, 4.6], 1.)); air = U(1.6, air, chain([(30, 12, 3), (44, 18, 4), (56, 16, 5)], [3.2, 2.8, 2.8], 1), chain([(28, -14, 9), (42, -22, 11), (52, -22, 11)], [2.6, 2.3, 2.3], 1), chain([(8, 22, 10), (10, 36, 12)], [2.6, 2.4], 1), chain([(16, -21, 4), (18, -36, 4)], [3., 2.7], 1), chain([(-8, -19, 12), (-14, -32, 14)], [2.4, 2.], 1))
        pil = [cone((x, y, -8), (x*1.05, y*1.05, 24), 1.5, 2.1) for x, y in ((0, 11), (17, 9.5), (4, -12), (22, -8))]; led = [cone((np.cos(a)*27+8, np.sin(a)*21.5, 4+3.2*k), (np.cos(a+.33)*27+8, np.sin(a+.33)*21.5, 4+3.2*(k+.33)), 1.7, 1.7) for k in range(3) for a in np.arange(-1.9, 2.0, .33)+k*.2]; solid = U(1.2, *pil, U(.5, *led)); fl = half((0, 0, 1), 0.)
        g = lambda p: np.maximum(-air(p), -1e3); f = lambda p: smin(smin(-air(p), solid(p), 1.6), fl(p), .8); lo, hi = (-60, -34, -2), (54, 34, 23)
    elif kind == 'command':
        air = U(1.6, ell((0, 0, 4), (11, 9.5, 6.4)), chain([(-9, -3, 1.5), (-18, -7, 1.5), (-26, -8, 1.5)], [2.5, 2.3, 2.3], 1), chain([(8, 6, 1.5), (17, 12, 1.5)], [2.3, 2.1], 1)); f = lambda p: smin(-air(p), half((0, 0, 1), 0)(p), .6); lo, hi = (-22, -14, -1.5), (15, 14, 12)
    elif kind == 'tunnel':                          # long termite gallery along +X with side mouths
        air = chain([(-40, 0, 2.3), (-20, 1.5, 2.3), (0, -1., 2.4), (20, 1.2, 2.3), (44, 0, 2.6)], [2.7, 2.6, 2.9, 2.6, 2.8], 1); air = U(.9, air, *[chain([(x, 0, 2.2), (x+2, s*6, 2.6), (x+3, s*13, 3.2)], [1.9, 1.5, 1.6], .8) for x, s in ((-24, 1), (-10, -1), (3, 1), (14, -1), (28, 1))]); f = lambda p: smin(-air(p), half((0, 0, 1), 0)(p), .7); lo, hi = (-38, -9, -1.2), (40, 9, 6.6)
    elif kind == 'hall':                            # Torr's throne hall
        air = U(2., ell((0, 0, 6), (15, 13, 10)), chain([(-12, 0, 1.9), (-26, 2, 1.8)], [3., 2.7], 1), chain([(3, 11, 1.8), (6, 24, 1.7)], [2.7, 2.5], 1), chain([(3, -11, 1.8), (6, -24, 1.7)], [2.7, 2.5], 1), chain([(10, 5, 7), (22, 12, 9)], [2.0, 2.], 1)); pil = [cone((6.5*np.cos(a)-1, 7.5*np.sin(a), -2), (7.6*np.cos(a)-1, 8.6*np.sin(a), 17), .9, 1.6) for a in (.8, 2.3, -.8, -2.3)]; st = [box((8.5+i*1.1, 0, -.3+.55*i), (3.6-i*.5, 5.2-i*.8, .55*i+.2), .25) for i in range(3)]; f = lambda p: smin(smin(-air(p), U(.8, *pil, *st)(p), 1.2), half((0, 0, 1), 0)(p), .6); lo, hi = (-24, -18, -1.5), (19, 18, 17)
    h = lambda p: (f(p)+.30*fbm2(p[:, 0]*.42+p[:, 2]*.2, p[:, 1]*.42-p[:, 2]*.31, 4, 3)*sstep(-.2, 1.2, p[:, 2])+.07*np.sin(p[:, 0]*2.3+np.sin(p[:, 2]*2.1+p[:, 1]))).astype('f4')
    m = mesh(h, lo, hi, res, 1.1); m['c'] = (A3(1.55, 1.25, 1.0)*(.22+.78*m['ao'][:, None])*(1+.35*fbm2(m['v'][:, 0]*.3, m['v'][:, 1]*.3+m['v'][:, 2]*.3, 5, 3))[:, None]).astype('f4'); return m
cave_floor = lambda x, y: .10*fbm2(np.asarray(x)*.42, np.asarray(y)*.42, 4, 3)*0+.0*np.asarray(x)
def lamps(P, r=.34, col=(1., .42, .09), hang=2.2):
    """beads of glowing tree sap in root slings"""
    b = join(*[xform(loft([(-1.25*r, 1e-3), (-.95*r, .5*r), (-.2*r, r), (.5*r, .8*r), (1.05*r, .25*r), (1.5*r, 1e-3)], 28), qy(-np.pi/2), p) for p in P]); b['c'] = np.broadcast_to(A3(*col), b['v'].shape).copy(); add('lampbeads', b, 'lamp')
    if hang: s = join(*[tube([p+np.array([0, 0, r]), p+np.array([.1, .05, hang*.5]), p+np.array([0, .1, hang])], [.05, .035, .06], 6, 8) for p in np.asarray(P, float)]); s['c'][:] = A3(.10, .06, .04); add('slings', s, 'plain')
def roots_hang(rng, n, box_, L=(2, 6)):
    lo, hi = np.array(box_, float); ms = []
    for _ in range(n): p = rng.uniform(lo, hi); l = rng.uniform(*L); w = rng.normal(0, .25*l, (3, 3))*[1, 1, .1]; ms.append(tube([p, p+w[0]+[0, 0, -l*.35], p+w[1]+[0, 0, -l*.7], p+w[2]+[0, 0, -l]], [rng.uniform(.06, .2), .07, .045, .01], 7, 14))
    m = join(*ms); m['c'][:] = A3(.20, .125, .075); add('hangroots', m, 'plain')
def seedpile(rng, c, r, n, kind=0):
    if kind == 0: s = paint(loft([(-1, 1e-3), (-.8, .28), (-.2, .46), (.45, .40), (1.0, 1e-3)], 14, zbias=.62), lambda v, nn, ao: A3(.62, .46, .27)[None]*(.55+.6*(np.sin(np.arctan2(v[:, 2], v[:, 1])*7) > .1))[:, None])
    elif kind == 1: s = paint(sphere(.55, 16, 11), A3(.48, .20, .06))
    else: s = paint(sphere(.5, 16, 11), A3(.30, .38, .09))
    a = rng.uniform(0, 6.28, n); u = rng.random(n)**.6; h = r*.62; z = (1-u)*h*rng.random(n)**.35; P = np.c_[c[0]+np.cos(a)*r*u, c[1]+np.sin(a)*r*u, c[2]+z+.15]; return scatter([s], np.zeros(n, int), P, norm(rng.normal(size=(n, 4))), rng.uniform(.38, .55, n), rng.uniform(.7, 1.25, (n, 1))*np.ones(3))
