"""Signed-distance sculpting: build organic meshes from smooth-blended primitives.
A shape is a function p(N,3) -> distance. mesh() polygonises it with marching cubes and
snaps vertices back to the true surface; ambient occlusion is read straight from the field."""
import numpy as np
from skimage.measure import marching_cubes

def ell(c, r):
    c, r = np.array(c, 'f4'), np.array(r, 'f4')
    def f(p):
        q = p - c; k0 = np.linalg.norm(q / r, axis=1); k1 = np.linalg.norm(q / (r*r), axis=1)
        return k0 * (k0 - 1) / np.maximum(k1, 1e-6)
    return f
def ball(c, r):
    c = np.array(c, 'f4'); return lambda p: np.linalg.norm(p - c, axis=1) - r
def cone(a, b, ra, rb):                       # tapered capsule
    a, b = np.array(a, 'f4'), np.array(b, 'f4'); d = b - a; L = float(d @ d)
    def f(p):
        t = np.clip((p - a) @ d / L, 0, 1); return np.linalg.norm(p - a - t[:, None]*d, axis=1) - (ra + (rb-ra)*t)
    return f
def chain(pts, rads, k=.01):
    fs = [cone(pts[i], pts[i+1], rads[i], rads[i+1]) for i in range(len(pts)-1)]
    return U(k, *fs)
def box(c, h, r=.01):
    c, h = np.array(c, 'f4'), np.array(h, 'f4')
    def f(p):
        q = np.abs(p - c) - h + r; return np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(1), 0) - r
    return f
def smin(a, b, k):
    if k <= 0: return np.minimum(a, b)
    h = np.maximum(k - np.abs(a - b), 0) / k; return np.minimum(a, b) - h*h*k*.25
def U(k, *fs):
    def f(p):
        d = fs[0](p)
        for g in fs[1:]: d = smin(d, g(p), k)
        return d
    return f
def S(k, a, *bs):                              # smooth subtraction a - b
    def f(p):
        d = a(p)
        for b in bs: d = -smin(-d, b(p), k)
        return d
    return f
def I(k, a, b): return lambda p: -smin(-a(p), -b(p), k)
def sym(f):                                    # mirror across y=0
    def g(p): q = p.copy(); q[:, 1] = np.abs(q[:, 1]); return f(q)
    return g
def disp(f, d): return lambda p: f(p) + d(p)
def shell(f, off, th): return lambda p: np.abs(f(p) - off) - th
def half(n, d):                                # half-space n.p < d is inside
    n = np.array(n, 'f4'); n /= np.linalg.norm(n); return lambda p: p @ n - d
def rough(amp, freq, seed=0):                  # cheap 3-D ripple noise
    rng = np.random.default_rng(seed); K = rng.normal(size=(10, 3)); K = (K / np.linalg.norm(K, axis=1)[:, None] * freq * rng.uniform(.6, 1.7, (10, 1))).astype('f4'); ph = rng.uniform(0, 6.28, 10).astype('f4')
    return lambda p: amp * np.sin(p @ K.T + ph).sum(1) / 4.5

def mesh(f, lo, hi, res=110, ao_r=.09):
    """returns dict(v, n, tris, ao)"""
    lo, hi = np.array(lo, 'f4'), np.array(hi, 'f4'); h = float((hi - lo).max() / res); n = np.ceil((hi - lo) / h).astype(int) + 1
    g = [lo[i] + h*np.arange(n[i], dtype='f4') for i in range(3)]
    G = np.stack(np.meshgrid(*g, indexing='ij'), -1).reshape(-1, 3)
    d = np.concatenate([f(G[i:i+400000]) for i in range(0, len(G), 400000)]).reshape(n)
    v, t, _, _ = marching_cubes(d.astype('f4'), 0.0); v = v.astype('f4')*h + lo
    e = h * .6
    def grad(p):
        q = np.stack([f(p + e*np.eye(3, dtype='f4')[i]) - f(p - e*np.eye(3, dtype='f4')[i]) for i in range(3)], 1)
        return q / np.maximum(np.linalg.norm(q, axis=1)[:, None], 1e-6)
    for _ in range(2): v = v - np.clip(f(v), -h, h)[:, None] * grad(v) * .9
    nn = grad(v); ao = np.zeros(len(v), 'f4')
    for k, w in ((.25, .4), (.55, .35), (1., .25)): ao += w * np.clip(f(v + nn*ao_r*k) / (ao_r*k), 0, 1)
    a, b, c = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]
    if np.sum(np.cross(b-a, c-a) * nn[t[:, 0]]) < 0: t = t[:, ::-1]
    return dict(v=v, n=nn, t=t.astype('i4'), ao=ao)

def loft(profile, segs=40, ybias=1.0, zbias=1.0, dorsal=0.0, bend=0.0):
    """surface of revolution along +X; profile = [(x, r), ...]. dorsal>0 flattens the belly."""
    pr = np.array(profile, 'f4'); a = np.linspace(0, 2*np.pi, segs, endpoint=False); m = len(pr)
    y = np.cos(a)[None]*pr[:, 1:]*ybias; z = np.sin(a)[None]*pr[:, 1:]*zbias; z = np.where(z < 0, z*(1-dorsal), z)
    x = np.repeat(pr[:, :1], segs, 1); z = z + bend * x**2
    v = np.stack([x, y, z], -1).reshape(-1, 3); i = np.arange(m-1)[:, None]*segs + np.arange(segs)[None]; j = np.arange(m-1)[:, None]*segs + (np.arange(segs)[None]+1) % segs
    q = np.stack([i, i+segs, j+segs, j], -1).reshape(-1, 4); t = np.concatenate([q[:, [0, 2, 1]], q[:, [0, 3, 2]]])
    return finish(v, t)

def finish(v, t, ao=None):
    v = np.asarray(v, 'f4'); t = np.asarray(t, 'i4'); fn = np.cross(v[t[:, 1]]-v[t[:, 0]], v[t[:, 2]]-v[t[:, 0]]); n = np.zeros_like(v)
    for k in range(3): np.add.at(n, t[:, k], fn)
    n /= np.maximum(np.linalg.norm(n, axis=1)[:, None], 1e-9)
    return dict(v=v, n=n, t=t, ao=np.ones(len(v), 'f4') if ao is None else ao)

def sphere(r, seg=48, ring=32):
    th = np.linspace(0, np.pi, ring); return loft([(-r*np.cos(a), max(r*np.sin(a), 1e-5)) for a in th], seg)

def xform(m, q=None, t=(0, 0, 0), s=1.0):
    from mathx import qrot
    v = m['v']*np.array(s, 'f4'); n = m['n']/np.array(s, 'f4') if np.ndim(s) else m['n']
    if q is not None: v = qrot(np.array(q), v); n = qrot(np.array(q), n)
    o = dict(m); o['v'] = (v + np.array(t)).astype('f4'); o['n'] = (n/np.maximum(np.linalg.norm(n, axis=1)[:, None], 1e-9)).astype('f4'); return o

def mirror(m):
    o = dict(m); o['v'] = m['v']*np.array([1, -1, 1], 'f4'); o['n'] = m['n']*np.array([1, -1, 1], 'f4'); o['t'] = m['t'][:, ::-1].copy(); return o

def join(*ms):
    """merge meshes; missing colour/material arrays are filled in"""
    k = 0; T = []
    for m in ms: T.append(m['t'] + k); k += len(m['v'])
    o = dict(v=np.concatenate([m['v'] for m in ms]), n=np.concatenate([m['n'] for m in ms]), t=np.concatenate(T), ao=np.concatenate([m['ao'] for m in ms]))
    o['c'] = np.concatenate([m.get('c', np.ones((len(m['v']), 3), 'f4')) for m in ms])
    o['m'] = np.concatenate([m.get('m', np.zeros(len(m['t']), 'i4')) for m in ms])
    return o

def paint(m, col, mat=0):
    """col: rgb or function(v, n, ao) -> (N,3). Cavities darken from the baked occlusion."""
    c = col(m['v'], m['n'], m['ao']) if callable(col) else np.broadcast_to(np.array(col, 'f4'), m['v'].shape)
    m['c'] = (c * (.35 + .65*m['ao'][:, None])).astype('f4'); m['m'] = np.full(len(m['t']), mat, 'i4'); return m

def hairs(m, n, length, width, col, seed=0, lean=(-.6, 0, 0), jitter=.45, where=None, mat=1, bend=.35):
    """setae: two-triangle tapered strands that borrow the skin normal, so fur shades softly"""
    if n <= 0: return m
    rng = np.random.default_rng(seed); v, t = m['v'], m['t']; a, b, c = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]
    ar = np.linalg.norm(np.cross(b-a, c-a), axis=1)
    if where is not None: ar = ar * where((a+b+c)/3, m['n'][t[:, 0]])
    i = rng.choice(len(t), n, p=ar/ar.sum()); u, w = rng.random((2, n, 1)); fl = u+w > 1; u = np.where(fl, 1-u, u); w = np.where(fl, 1-w, w)
    p = a[i]*(1-u-w) + b[i]*u + c[i]*w; nn = m['n'][t[i, 0]]
    d = nn + np.array(lean)[None] + rng.normal(size=(n, 3))*jitter; d /= np.linalg.norm(d, axis=1)[:, None]
    L = length*rng.uniform(.55, 1.25, (n, 1)); s = np.cross(d, rng.normal(size=(n, 3))); s /= np.maximum(np.linalg.norm(s, axis=1)[:, None], 1e-6); s *= width/2
    d2 = d + np.array(lean)[None]*bend + np.array([0, 0, -.12]); d2 /= np.linalg.norm(d2, axis=1)[:, None]
    mid = p + d*L*.55; tip = mid + d2*L*.5; V = np.stack([p-s, p+s, mid-s*.75, mid+s*.75, tip], 1).reshape(-1, 3)
    gn = np.cross(2*s, d); s = np.where(np.sum(gn*nn, 1)[:, None] < 0, -s, s)      # wind every strand to face outward
    V = np.stack([p-s, p+s, mid-s*.75, mid+s*.75, tip], 1).reshape(-1, 3); k = np.arange(n)[:, None]*5; T = np.concatenate([k+[0, 1, 3], k+[0, 3, 2], k+[2, 3, 4]], 0)
    cc = np.array(col(p) if callable(col) else np.broadcast_to(np.array(col, 'f4'), (n, 3)), 'f4')*rng.uniform(.75, 1.25, (n, 1))
    shade = np.array([.45, .45, .85, .85, 1.1])[None, :, None]; C = (cc[:, None]*shade).reshape(-1, 3)
    h = dict(v=V.astype('f4'), n=np.repeat(nn, 5, 0).astype('f4'), t=T.astype('i4'), ao=np.ones(5*n, 'f4'), c=C.astype('f4'), m=np.full(len(T), mat, 'i4'))
    return join(m, h)
