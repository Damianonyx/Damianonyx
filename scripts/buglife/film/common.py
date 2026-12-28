"""Shared staging helpers for the shot files."""
import json, os, numpy as np
import bl, sets, rig, acts, insects as I, sdf
from acts import *
from mathx import *
from sets import A3, bf_ground, FORT, PASS_X
VO = os.environ.get('BL_VOICE', '/tmp/voice')
META = json.load(open(f'{VO}/lines.json')) if os.path.exists(f'{VO}/lines.json') else {}
SHOTS = {}
def shot(sid, a, b, rate=1.0):
    def d(fn): SHOTS[sid] = (a, b, rate, fn); return fn
    return d
F = lambda t: int(round(t*60))
g0 = lambda x, y: 0*np.asarray(x, float)

def field(S, env='day', broken=0, canopy=True, hole=None, clear=(), holes=((0, 0, 11), (-14, 4, 7), (12, -6, 7)), e=1., sky=1., dens=1., grass=1500, extra_keep=None, step=.30, shaft=None, **look):
    """the battlefield under one of the film's skies"""
    S.light(env, e, sky, dens, **look); g = sets.battlefield(broken, hole=hole, clear=clear, grass=grass, extra_keep=extra_keep, step=step); sets.backdrop()
    if canopy: sets.canopy(S.sund, n=560, holes=holes)
    S.g = g; return g
def cave(S, kind, P, power=900, fill=0., hang=2.2, e=1., glow=.05, amb=1., **look):
    S.light('cave', sky=amb, **look); sets.add('cave', sets.cave_mesh(kind), 'cave'); S.lamps(P, power, hang=hang, glow=glow); S.g = g0; return g0
def ranks(nx, ny, dx, dy, c=(0, 0), yaw=0., jit=.12, seed=0):
    r = np.random.default_rng(seed); i, j = np.meshgrid(np.arange(nx), np.arange(ny), indexing='ij'); p = np.stack([(i.ravel()-(nx-1)/2)*dx, (j.ravel()-(ny-1)/2)*dy], 1)+r.normal(0, jit, (nx*ny, 2)); cs, sn = np.cos(yaw), np.sin(yaw); return p@np.array([[cs, sn], [-sn, cs]])+np.asarray(c, float)
def blob(n, c, rx, ry, rmin=.9, seed=0):
    r = np.random.default_rng(seed); a = r.uniform(0, 6.28, n); u = np.sqrt(r.random(n)); p = np.stack([np.cos(a)*u*rx, np.sin(a)*u*ry], 1)+np.asarray(c, float); return separate(p, rmin, 12)
def still(T, xy, yaw): N = len(xy); return np.broadcast_to(xy, (T, N, 2)).copy(), np.broadcast_to(yaw, (T, N)).copy(), np.zeros((T, N)), np.zeros((T, N))
def crowd(kit, S, xy, yaw, g=None, near=60, seed=0, **k):
    T = S.T; N = xy.shape[1]; r = np.random.default_rng(seed+99); sc = I.SCALE[kit]*r.uniform(.90, 1.10, N); ph, amp = phase_of(xy, sc); w = Walkers(kit, xy, yaw, ph+r.random(N), amp, g or S.g, S.C[0] if S.C else None, near, seed, sc, **k); return S.add(w)
def swarm(kit, S, pos, q=None, near=40, seed=0, **k): return S.add(Fliers(kit, pos, flight_q(pos) if q is None else q, S.C[0] if S.C else None, near, seed, **k))

def melee(T, pa, pb, speed=(5.5, 4.6), reach=1.55, seed=0, kill=(.08, .08), launch=.3, yaw0=(0., np.pi), hold=(0, 0), sep=1.0, push=(0, 0), lines=None):
    """two ground armies: charge, lock on to an opponent, strike, stagger, fall. returns per-side arrays and hit events"""
    r = np.random.default_rng(seed); p = [np.array(pa, float), np.array(pb, float)]; n = [len(q) for q in p]; v = [np.zeros((m, 2)) for m in n]; yaw = [np.full(m, float(y)) for m, y in zip(n, yaw0)]; dead = [np.full(m, 1e9) for m in n]; z = [np.zeros(m) for m in n]; vz = [np.zeros(m) for m in n]; per = [r.uniform(.75, 1.5, m) for m in n]; ph = [r.random(m) for m in n]; eng = [np.zeros(m) for m in n]; s = [r.random(m)*100 for m in n]; sp = [sq*r.uniform(.85, 1.15, m) for sq, m in zip(speed, n)]
    K = ('xy', 'yaw', 'aim', 'thrust', 'guard', 'die', 'mand', 'z', 'crouch', 'pitch'); O = [{k: np.zeros((T, m)+((2,) if k == 'xy' else ())) for k in K} for m in n]; ev = []
    for t in range(T):
        dt = CLK.dt[t]; now = CLK.t[t]; al = [dead[k] > now for k in (0, 1)]
        for k in (0, 1):
            o = 1-k; A = al[k]; B = np.where(al[o])[0]
            if not len(B): d = np.full(n[k], 99.); e = np.tile([np.cos(yaw0[k]), np.sin(yaw0[k])], (n[k], 1)); j = np.zeros(n[k], int)
            else: d, jj = cKDTree(p[o][B]).query(p[k]); j = B[jj]; e = norm(p[o][j]-p[k])
            f = np.array([np.cos(yaw0[k]), np.sin(yaw0[k])]); far = sstep(4, 11, d)[:, None]; dr = norm(e*(1-far)+f*far+.22*np.stack([noise1(now*1.2+s[k], 1), noise1(now*1.2+s[k], 2)], 1)); go = np.where(d > reach, 1., np.where(d < reach*.72, -.5, .06)); w = dr*(sp[k]*go)[:, None]*(now >= hold[k])+np.asarray(push[k], float)
            w = w+shy(t, p[k])*6.
            if lines: w += lines(k, now, p[k])
            near = d < reach*1.35; eng[k] += (near-eng[k])*min(1, dt*8); u0 = ph[k].copy(); ph[k] = ph[k]+dt/per[k]*(A & near); hit = A & near & ((u0 % 1) < .30) & ((ph[k] % 1) >= .30)
            for i in np.where(hit)[0]:
                m = j[i]; ev.append((float(now), float(p[o][m, 0]), float(p[o][m, 1]), 'hit')); v[o][m] += e[i]*r.uniform(1.5, 4.0)
                if r.random() < kill[k] and dead[o][m] > now:
                    dead[o][m] = now; v[o][m] += e[i]*r.uniform(2, 5); ev.append((float(now), float(p[o][m, 0]), float(p[o][m, 1]), 'kill'))
                    if r.random() < launch: vz[o][m] = r.uniform(5, 9); v[o][m] *= 1.3
            v[k][A] += ((w-v[k])*min(1, dt*6.5))[A]; v[k][~A] *= max(0, 1-3.2*dt); pr = cKDTree(p[k]).query_pairs(sep, output_type='ndarray')
            if len(pr): c = p[k][pr[:, 0]]-p[k][pr[:, 1]]; l = np.linalg.norm(c, axis=1, keepdims=True)+1e-6; c = c/l*(sep-l)*.28; np.add.at(p[k], pr[:, 0], c*A[pr[:, 0], None]); np.add.at(p[k], pr[:, 1], -c*A[pr[:, 1], None])
            l = np.linalg.norm(v[k], axis=1); ty = np.where(near, np.arctan2(e[:, 1], e[:, 0]), np.where(l > .3, np.arctan2(v[k][:, 1], v[k][:, 0]), yaw[k])); dy = (ty-yaw[k]+np.pi) % (2*np.pi)-np.pi; yaw[k] = yaw[k]+dy*np.minimum(1, dt*9)*A
            p[k] = p[k]+v[k]*dt; z[k] = z[k]+vz[k]*dt; vz[k] -= 20*dt; b = z[k] < 0; z[k][b] = 0; vz[k][b] = 0
            u = ph[k] % 1; th = np.where(near & A, sstep(.12, .30, u)*(1-sstep(.36, .72, u))-.35*sstep(0, .10, u)*(1-sstep(.12, .2, u)), 0); a = O[k]; a['xy'][t] = p[k]; a['yaw'][t] = yaw[k]; a['aim'][t] = np.clip(eng[k]+(1-far[:, 0])*.5, 0, 1); a['thrust'][t] = th*eng[k]; a['guard'][t] = .35+.65*np.maximum(eng[k], 1-far[:, 0]); a['die'][t] = np.clip((now-dead[k])/.42, 0, 1); a['z'][t] = z[k]; a['mand'][t] = .22+.45*eng[k]*(1-sstep(.2, .33, u)); a['crouch'][t] = .35*eng[k]*(1-np.maximum(th, 0)); a['pitch'][t] = -.10*np.maximum(th, 0)
    return O[0], O[1], ev
def fighters(kit, S, A, g=None, near=60, seed=0, **k):
    T, N = A['yaw'].shape; r = np.random.default_rng(seed+99); sc = I.SCALE[kit]*r.uniform(.90, 1.10, N); live = 1-A['die']; ph, amp = phase_of(A['xy'], sc); a = {q: A[q] for q in ('aim', 'thrust', 'guard', 'die', 'mand', 'crouch', 'pitch')}; return S.add(Walkers(kit, A['xy'], A['yaw'], ph+r.random(N), amp*live, g or S.g, S.C[0] if S.C else None, near, seed, sc, z=A['z'], **a, **k))
def tupled(ev, g=None, z=.6): return np.array([(x, y, (g(x, y) if g else 0)+z) for _, x, y, _ in ev]) if ev else np.zeros((0, 3))

class Prop:
    """rigid things moved by hand: pos (T,3), q (T,4)"""
    def __init__(s, name, mesh, pos, q=None, sc=1., tint=(1, 1, 1), show=None):
        T = CLK.T; me = mesh if not isinstance(mesh, dict) else bl.to_mesh(name, mesh); s.p = np.broadcast_to(np.asarray(pos, float), (T, 3)) if np.ndim(pos) < 3 else pos; s.n = 1 if s.p.ndim == 2 else s.p.shape[1]; s.q = np.broadcast_to([1., 0, 0, 0] if q is None else q, s.p.shape[:-1]+(4,)); s.s = sc; s.show = show; s.ins = bl.Instancer(name, [me], s.n); s.t = np.tile([*tint, 1.], (s.n, 1))
    def update(s, f): f = min(f, len(s.p)-1); sc = np.asarray(s.s); sc = sc if sc.ndim < 2 else sc[f]; s.ins.put(np.zeros(s.n, int), s.p[f], s.q[f], np.broadcast_to(sc, (s.n,)), s.t, None if s.show is None else np.broadcast_to(s.show[f], (s.n,)))
def setmesh(name, m, mat): return bl.to_mesh(name, dict(m, m=np.zeros(len(m['t']), 'i4')), [sets.MAT[mat]()])
def shake_of(ev, amp=.01, kinds=('kill',)): return [(e[0], amp) for e in ev if e[3] in kinds]

def bark_chip(seed=0):
    r = np.random.default_rng(seed); s = r.uniform(.5, 1., 3)*[1, .7, .28]; m = sets.stone(seed+50, 14); m = dict(m); m['v'] = (m['v']*s).astype('f4'); m['n'] = sdf.finish(m['v'], m['t'])['n']; return I.paint(m, A3(.30, .19, .10), I.M['wood'])
def clod(seed=0, col=(.36, .22, .13), res=20):
    """crumbling lump of earth, about one unit across"""
    r = np.random.default_rng(seed+5); sc = r.uniform(.72, 1.15, 3); pl = [sdf.half(norm(r.normal(size=3)), r.uniform(.26, .42)) for _ in range(9)]
    def f(p):
        d = np.linalg.norm(p/sc, axis=1)*sc.min()-.46*sc.min()
        for h in pl: d = np.maximum(d, h(p))
        return (d+.055*fbm2(p[:, 0]*6+seed, p[:, 1]*6+p[:, 2]*5, seed, 3)).astype('f4')
    m = sdf.mesh(f, (-.65,)*3, (.65,)*3, res, .2); return I.paint(m, lambda v, n, ao: A3(*col)*(1+.8*fbm2(v[:, 0]*7+seed, v[:, 1]*7+v[:, 2]*5, seed))[:, None], I.M['clay'])

MOOD = {'calm': dict(lids=(.72, .72), tilt=.25), 'stern': dict(lids=(.66, .60), tilt=.75), 'rage': dict(lids=(.85, .55), tilt=1.05), 'fear': dict(lids=(1.05, .95), tilt=-.45), 'sad': dict(lids=(.50, .7), tilt=-.55), 'smug': dict(lids=(.52, .55), tilt=.55, asym=.3), 'awe': dict(lids=(1.0, .9), tilt=-.15), 'warm': dict(lids=(.86, .74), tilt=-.22)}
def moods(T, *ks):
    """blend emotions over the shot: (frame time, mood name)"""
    t = np.arange(T)/60; f = lambda n, d: keys(t, *[(a, np.asarray(MOOD[m].get(n, d), float)) for a, m in ks]) if len(ks) > 1 else np.broadcast_to(np.asarray(MOOD[ks[0][1]].get(n, d), float), (T,)+np.shape(d)); return dict(lids=f('lids', (0., 0.)), tilt=f('tilt', 0.), asym=f('asym', 0.))
def voice(S, line, at):
    j, m, e = speak(S.T, F(at-S.a), line, META); return j, m, e
def antenna(t, seed=0, base=(.60, .92, .42), amp=1.):
    w = lambda j, a: amp*(a*np.sin(t*(2.7+.6*j)+seed+j*2.)+.4*a*np.sin(t*6.9+seed*3+j)); return np.stack([np.stack([base[0]+w(0, .12), base[1]+w(1, .12), base[2]+w(2, .14)], -1), np.stack([base[0]+w(3, .12), base[1]+w(4, .12), base[2]+w(5, .14)], -1)], -2)
def hero(S, kit, pos, yaw, mood=('calm',), line=None, at=0., g=None, sc=None, seed=0., head=(0., 0., 0.), lv='hi', drop=(), glow=1., plant=True, nod=1., sway=1., show=None, extra=None, blinks=None, **k):
    """a principal on the ground: planted feet, breathing, thinking antennae, speech"""
    T, t = S.T, S.t; g = g or S.g; sc = I.SCALE[kit] if sc is None else sc; pos = np.broadcast_to(np.asarray(pos, float), (T, 3)).copy(); rt = t+seed*9; pos[:, 0] += .022*sway*np.sin(rt*1.3)*sc; pos[:, 1] += .028*sway*np.sin(rt*.93+1)*sc; pos[:, 2] += .016*sway*np.sin(rt*2.6)*sc; yaw = np.broadcast_to(np.asarray(yaw, float), (T,))+.018*sway*np.sin(rt*.7)
    m = moods(T, *[(a if isinstance(a, tuple) else (0, a)) for a in ([mood] if isinstance(mood, str) else mood)]); hd = np.broadcast_to(np.asarray(head, float), (T, 3)).copy(); hd += .035*np.stack([noise1(rt*1.1, 3+seed), noise1(rt*1.3, 5+seed), noise1(rt*.9, 7+seed)], 1)*sway; ma = k.pop('mand', .14); jw = k.pop('jaw', .04)
    if line: j, mn, e = voice(S, line, at); hd[:, 1] += nod*(.10*e-.05*np.gradient(e)*20); hd[:, 2] += nod*.06*e*np.sin(rt*3.1); jw = jw+j; ma = ma+mn-.10; k['hx'] = np.stack([.03*e, .015*e], 1); m['tilt'] = m['tilt']+.15*e
    arms = k.get('arms', I.KITS[kit][0] == 'ant' and kit != 'antwork')
    if plant and 'feet' not in k: k['feet'] = rig.plant(kit, pos, yaw, lambda x, y: g(x, y), spread=k.pop('spread', 1.05), arms=arms, scale=sc); ph = 0*t; am = 0*t
    elif 'phase' in k: ph, am = k.pop('phase'), k.pop('amp', 1.)*np.ones(T)
    else: ph, am = phase_of(pos[:, None, :2], sc); ph, am = ph[:, 0], am[:, 0]
    b = k.pop('blinks', None) if blinks is None else blinks; bl_ = sum((bump(np.arange(T)/60, c, .055) for c in (b if b is not None else np.arange(.7+seed % 1, 9, 2.3))), 0*t); k.setdefault('ant', antenna(t, seed)); p2 = pos.copy()
    return S.add(Hero(kit, ground_pose(kit, p2, yaw, ph, am, g, sc=sc, t=t, seed=seed, head=hd, jaw=jw, mand=ma, blink=np.clip(bl_, 0, 1), **m, **k), lv=lv, sc=sc, drop=drop, glow=glow, show=show, extra=extra))
def on_eyes(S, h): S.focus = np.minimum(*[np.linalg.norm(h.A[k][0]-S.C[0], axis=1) for k in ('eyeL', 'eyeR')])+.03; return h   # hold focus on a performer's nearer eye
def flyer(S, kit, pos, face=None, mood='calm', line=None, at=0., sc=None, seed=0., head=(0., -.10, 0.), pitch=.25, roll=0., q=None, lv='hi', drift=1., glow=1., tuck=.35, wing=.62, drop=(), show=None, **k):
    """a principal on the wing. face: yaw angle(s) for hovering, or None to follow the flight path"""
    T, t = S.T, S.t; pos = np.broadcast_to(np.asarray(pos, float), (T, 3)).copy(); pos += drift*np.stack([.07*np.sin(t*2.1+seed), .06*np.sin(t*1.7+seed*2+1), .07*np.sin(t*2.7+seed*3)], 1)
    if q is None: q = ypr(np.broadcast_to(np.asarray(face, float), (T,))+.03*drift*np.sin(t*1.9+seed), pitch+.03*drift*np.sin(t*2.3+seed), roll+.05*drift*np.sin(t*1.6+seed)) if face is not None else flight_q(pos)
    m = moods(T, *[(a if isinstance(a, tuple) else (0, a)) for a in ([mood] if isinstance(mood, str) else mood)]); hd = np.broadcast_to(np.asarray(head, float), (T, 3)).copy(); hd += .03*drift*np.stack([noise1(t*1.1, 3+seed), noise1(t*1.3, 5+seed), noise1(t*.9, 7+seed)], 1); ma = k.pop('mand', .14); jw = k.pop('jaw', .04)
    if line: j, mn, e = voice(S, line, at); hd[:, 1] += .10*e-.05*np.gradient(e)*20; hd[:, 2] += .07*e*np.sin(t*3.1); jw = jw+j; ma = ma+mn-.10; m['tilt'] = m['tilt']+.15*e
    k.setdefault('ant', antenna(t, seed)); bl_ = sum(bump(np.arange(T)/60, c, .055) for c in np.arange(.9+seed % 1, 9, 2.6)); return S.add(Hero(kit, fly_pose(kit, pos, q, t, 4, seed=seed, sc=sc, tuck=tuck, head=hd, jaw=jw, mand=ma, blink=np.clip(bl_, 0, 1), **m, **k), lv=lv, sc=sc, drop=drop, glow=glow, show=show))
def stream(T, path, n, speed, lanes=2, gap=None, width=.8, seed=0, closed=False):
    """columns of insects on a curve: lane i, constant arc speed, no overlaps. returns xy, yaw"""
    r = np.random.default_rng(seed); p = np.asarray(path, float); p = np.r_[p, p[:1]] if closed else p; u = np.linspace(0, 1, 900); c = spline(u, p); L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]; tot = L[-1]; ln = np.arange(n) % lanes; k = np.arange(n)//lanes; gap = tot/np.ceil(n/lanes) if gap is None else gap; s = (k*gap+r.uniform(-.18, .18, n)*gap+ln*.37*gap)[None]+speed*(CLK.t[:T, None]); s = s % tot if closed else s; x = np.stack([np.interp(s, L, c[:, 0]), np.interp(s, L, c[:, 1])], -1); e = np.stack([np.interp((s+.3) % tot if closed else s+.3, L, c[:, 0]), np.interp((s+.3) % tot if closed else s+.3, L, c[:, 1])], -1); d = e-x; d = np.where(np.linalg.norm(d, axis=-1, keepdims=True) < 1e-3, [1., 0], d); yaw = np.unwrap(np.arctan2(d[..., 1], d[..., 0]), axis=0); off = (ln-(lanes-1)/2)*width+r.uniform(-.12, .12, n)*width; return x+np.stack([-np.sin(yaw)*off, np.cos(yaw)*off], -1), yaw
def topz(m, x, y, r=.6): v = m['v']; k = np.hypot(v[:, 0]-x, v[:, 1]-y) < r; return float(v[k, 2].max()) if k.any() else 0.
def ramp(S, t0, t1, e0, e1, w0, w1, v0=1., v1=1.):
    """animate sun and sky together with the airlight"""
    w = bl.bpy.context.scene.world.node_tree.nodes['Background'].inputs[1]; se, sw = S.sun.data.energy, w.default_value; a = sstep(t0, t1, S.t)
    def f(i): S.sun.data.energy = se*lerp(e0, e1, a[i]); w.default_value = sw*lerp(w0, w1, a[i]); S.look['vol'] = dict(S.vol, sm=S.sm, col=S.vol['col']*lerp(e0, e1, a[i]), amb=S.vol['amb']*lerp(w0, w1, a[i])) if S.vol else None
    S.extra = f if S.extra is None else (lambda i, g=S.extra: (g(i), f(i)))
def guards_t(S, P, yaw, g=None, seed=5, **k): P = np.array(P, float); xy, y, _, _ = still(S.T, P, yaw); k.setdefault('mand', .3); return S.add(Walkers('termite', xy, y, 0*y, 0*y, g or S.g, S.C[0], 40, seed, **k))

def hmap(m, lo, hi, step=.2, zmax=1e9, up=.35, smooth=1.):
    """walkable height field of a sculpted mesh (roots, stairs)"""
    from scipy.ndimage import distance_transform_edt, gaussian_filter, map_coordinates
    v, n = m['v'], m['n']; k = (n[:, 2] > up) & (v[:, 2] < zmax) & (v[:, 0] > lo[0]) & (v[:, 0] < hi[0]) & (v[:, 1] > lo[1]) & (v[:, 1] < hi[1]); v = v[k]; sh = (int((hi[0]-lo[0])/step)+2, int((hi[1]-lo[1])/step)+2); H = np.full(sh, -1e9); np.maximum.at(H, (((v[:, 0]-lo[0])/step).round().astype(int), ((v[:, 1]-lo[1])/step).round().astype(int)), v[:, 2]); bad = H < -1e8; ix = distance_transform_edt(bad, return_distances=False, return_indices=True); H = gaussian_filter(H[tuple(ix)], smooth)
    return lambda x, y: map_coordinates(H, [(np.asarray(x, float).ravel()-lo[0])/step, (np.asarray(y, float).ravel()-lo[1])/step], order=1, mode='nearest').reshape(np.shape(x))
def onwall(o, base):
    """turn a pose solved on flat ground into one climbing a wall that faces -X"""
    r = qy(-np.pi/2); r = np.array(r, float).reshape(4) if np.size(r) == 4 else r; b = np.asarray(base, float); P = lambda p: qrot(r, p)+b; o = dict(o); o['pos'] = P(o['pos']); o['rot'] = qmul(r, o['rot']); o['feet'] = P(o['feet'])
    for k in ('spear', 'shield'):
        if k in o: o[k] = (P(o[k][0]), qmul(r, o[k][1]))
    return o
