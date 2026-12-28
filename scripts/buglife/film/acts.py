"""Performance: pose functions (one per fighting style), heroes, crowds with level of detail,
swarms, rigid debris, rope nets, dust. Everything is precomputed per shot as arrays over time."""
import numpy as np, bpy
from scipy.spatial import cKDTree
import bl, rig, insects as I
from mathx import *
DT = 1/60
class CLK:                                         # story time of the running shot (slow motion bends it)
    dt = np.full(1, DT); t = np.zeros(1); T = 1; keep = None   # keep = lens path that crowds must not walk through
def clock(T, rate=1.0, t0=0.):
    r = np.broadcast_to(np.asarray(rate, float), (T,)); CLK.dt = r*DT; CLK.t = t0+np.concatenate([[0], np.cumsum(r[1:]*DT)]); CLK.T = T; CLK.keep = None; return CLK.t
def shy(t, p, R=2.1):
    """steering away from the lens"""
    if CLK.keep is None or CLK.keep[min(t, len(CLK.keep)-1), 2] > 4.5: return 0.
    o = p-CLK.keep[min(t+12, len(CLK.keep)-1), :2]; d = np.linalg.norm(o, axis=1, keepdims=True); return o/np.maximum(d, 1e-6)*np.clip((R-d)/R*2.5, 0, 1.6)
EYE = {'rhex': (1.0, .40, .035), 'torr': (.80, .60, .12), 'vex': (1.0, .02, .012), 'aurelia': (.16, .42, 1.0), 'soldier': (.85, .30, .04), 'antwork': (.55, .25, .06), 'scout': (.95, .45, .08), 'termite': (.75, .42, .08), 'termwork': (.55, .35, .12), 'wasp': (.95, .16, .01), 'bee': (.16, .085, .045), 'beework': (.20, .10, .05)}

# ================================================================= poses
def curled(kit, rot, pos, sc):                    # legs drawn in, on the back
    f = rig.rest_feet(kit, .42)*np.array([.9, 1, 1])+[0, 0, -.28]; return pos[..., None, :]+qrot(rot[..., None, :], f*sc[..., None, None])
def ground_pose(kit, pos, yaw, phase, amp, g, sc=None, arms=None, **k):
    """walkers. pos (S,3): z is height above ground added to the stance.
    k: aim, thrust, guard (0..1), aimdir (yaw, pitch), crouch, die, lean, head, mand, jaw, lids, tilt, gaze, ant, feet"""
    sp = I.KITS[kit][0]; S = np.shape(yaw); sc = np.broadcast_to(np.asarray(I.SCALE[kit] if sc is None else sc, float), S); L = I.RIG[sp]; Gt = lambda n, d: np.broadcast_to(np.asarray(k.get(n, d), float), S)
    arms = (sp == 'ant' and kit != 'antwork') if arms is None else arms; q0 = qz(yaw); z = g(pos[..., 0], pos[..., 1]); die = Gt('die', 0.); cr = Gt('crouch', 0.); lean = Gt('lean', 0.); aim, th, gd = Gt('aim', 0.), Gt('thrust', 0.), Gt('guard', .5); bob = .022*np.sin(phase*4*np.pi)*np.minimum(amp, 1.2)
    thp = k.get('thp', (.52 if arms else .10)); thp = np.broadcast_to(thp, S)*(1-die)+lean*.4; h = (L['stand']*(1.0+(.12 if arms else 0))*(1-.30*cr)+bob)*sc
    P = np.stack([pos[..., 0], pos[..., 1], z+h*(1-die)+.26*sc*die+pos[..., 2]], -1)+qrot(q0, np.stack([.16*th*sc, 0*th, -.05*th*sc], -1)); roll = Gt('roll', 0.)+die*2.75; pit = Gt('pitch', 0.)-.05*np.minimum(amp, 1)*(1-die)-.10*th; rot = qmul(q0, ypr(0*yaw, pit, roll))
    if 'feet' in k: F = np.asarray(k['feet'], float)
    else: F = rig.gait(kit, phase, amp, q0, pos[..., :2], g, spread=1+.12*cr, arms=arms, stride=k.get('stride', .62), scale=sc)
    if arms and 'feet' not in k:                   # four-legged stance spreads under the raised body
        f = qrot(qconj(q0)[..., None, :], F-np.concatenate([pos[..., :2], z[..., None]], -1)[..., None, :]); f[..., [1, 4], 0] += .20*sc[..., None]; f[..., [2, 5], 0] -= .10*sc[..., None]; F = qrot(q0[..., None, :], f)+np.concatenate([pos[..., :2], z[..., None]], -1)[..., None, :]
    F = F+(curled(kit, rot, P, sc)-F)*sstep(.15, .8, die)[..., None, None]; flat = np.ones(S+(6,)); flat = flat*(1-sstep(.2, .5, die))[..., None]
    o = dict(pos=P, rot=rot, thp=thp, feet=F, flat=flat); s3 = sc[..., None]
    if arms:
        ay, ap = Gt('aimyaw', 0.), Gt('aimpitch', -.06); R = qmul(q0, ypr(ay*aim, 0*ay)); at = lambda x, y, zz: P+qrot(qmul(q0, qx(roll)), np.stack(np.broadcast_arrays(x, y, zz), -1)*s3)
        sp_c = at(.44, -.36, .06+.02*np.sin(phase*4*np.pi)); sp_a = at(.36+.62*th, -.27, .17-.04*th); hand = lerp(sp_c, sp_a, sstep(0, 1, aim)[..., None]); qs = slerp(qmul(q0, ypr(0*ay-.05, 1.42+0*ay)), qmul(R, ypr(0*ay+.05, ap)), sstep(0, 1, aim))
        sh = lerp(at(.40, .40, -.02), at(.56-.08*th, .15, .10), sstep(0, 1, gd)[..., None]); qh = slerp(qmul(q0, ypr(.95+0*ay, .05)), qmul(q0, ypr(.10+0*ay, .06+.1*lean)), sstep(0, 1, gd))
        if 'hR' in k: hand = P+qrot(q0, np.asarray(k['hR'], float)*s3)
        if 'hL' in k: sh = P+qrot(q0, np.asarray(k['hL'], float)*s3); qh = qmul(q0, ypr(k.get('hyaw', .1)+0*ay, .06))
        if 'qR' in k: qs = qmul(q0, k['qR'])
        if 'spear' in k: hand, qs = k['spear']
        if 'shield' in k: sh, qh = k['shield']
        dd = die[..., None]; gz = np.concatenate([P[..., :2], (z+pos[..., 2]+.05)[..., None]], -1); hand = lerp(hand, gz+qrot(q0, np.array([.3, -.7, 0])*s3), sstep(0, .6, dd)); qs = slerp(qs, qmul(q0, qz(.7+0*yaw)), sstep(0, .6, die)); sh = lerp(sh, gz+qrot(q0, np.array([.2, .75, .02])*s3), sstep(0, .6, dd)); qh = slerp(qh, qmul(q0, qy(-1.5+0*yaw)), sstep(0, .6, die))
        o['spear'] = (hand, qs); o['shield'] = (sh, qh); al = (1-sstep(.2, .7, die))[..., None]; F[..., 3, :] = F[..., 3, :]*(1-al)+hand*al; F[..., 0, :] = F[..., 0, :]*(1-al)+(sh-qrot(qh, np.array([.07, 0, 0])*s3))*al; flat[..., 0] = flat[..., 3] = 0
    hd = np.asarray(k.get('head', (0., -.03, 0.)), float); hd = np.broadcast_to(hd, S+(3,)).copy(); hd[..., 1] -= .10*th; o['head'] = hd; tt = Gt('t', 0.); sd = Gt('seed', 0.)
    if 'ant' in k: o['ant'] = k['ant']
    else:
        w = lambda j: .13*np.sin(tt*(3.1+.7*j)+sd*7+j*2.)+.07*np.sin(tt*7.3+sd*3+j); o['ant'] = np.stack([np.stack([.50+w(0), .72+w(1), .5+w(2)], -1), np.stack([.50+w(3), .72+w(4), .5+w(5)], -1)], -2)
    for n in ('mand', 'jaw', 'lids', 'tilt', 'gaze', 'blink', 'gas', 'hx', 'thr', 'asym', 'cape'):
        if n in k: o[n] = k[n]
    if 'gas' not in k: o['gas'] = np.stack([.05*np.sin(phase*2*np.pi), -.04+.03*np.sin(phase*4*np.pi+1)], -1)
    if 'blink' not in k: o['blink'] = np.maximum(bump((tt+sd*3.7) % 3.4, 1.7, .055), sstep(.5, .9, die))
    return o
def fly_pose(kit, pos, q, t, ghosts=3, freq=46., tuck=.6, seed=0., sting=0., sc=None, amp=1.0, **k):
    """fliers. q is flight orientation; legs trail, wings are sampled across the shutter"""
    S = pos.shape[:-1]; sc = np.broadcast_to(np.asarray(I.SCALE[kit] if sc is None else sc, float), S); seed = np.broadcast_to(seed, S); t = np.broadcast_to(t, S); tuck = np.broadcast_to(tuck, S); st = np.broadcast_to(sting, S)
    j = (np.arange(ghosts)-(ghosts-1)/2)/max(ghosts, 1); fl = 1.05*np.asarray(amp)[..., None]*np.sin(2*np.pi*(freq*t[..., None]+seed[..., None]+j*freq/60*.62))+.12; f = rig.rest_feet(kit, .85); bob = .03*np.sin(2*np.pi*(1.3*t+seed)); P = pos+np.stack([0*bob, 0*bob, bob*sc], -1)
    loc = f*np.array([.75, .62, 1])+np.array([-.10, 0, -.42]); tk = f*np.array([.65, .45, 1])+np.array([-.28, 0, -.26]); F = loc*(1-tuck[..., None, None])+tk*tuck[..., None, None]; F = F+.03*np.sin(t[..., None, None]*6+np.arange(6)[:, None]*1.3+seed[..., None, None]*6); w = P[..., None, :]+qrot(q[..., None, :], F*sc[..., None, None])
    if 'hands' in k: w = w.copy(); w[..., 0, :] = k['hands'][0]; w[..., 3, :] = k['hands'][1]
    gx = np.stack([0*t, -.10-.10*np.sin(t*2+seed*6)-.42*st], -1) if 'gas' not in k else k['gas']
    o = dict(pos=P, rot=q, thp=k.get('thp', .22), feet=w, flat=np.zeros(6), wing=(fl, 0.), gas=gx, head=k.get('head', (0., -.12, 0.)), mand=k.get('mand', .15), tilt=k.get('tilt', .5 if I.KITS[kit][0] == 'wasp' else .2), lids=k.get('lids', (.75, .7)))
    s = lambda a: .12*np.sin(t*(4+a)+seed*9+a); o['ant'] = k.get('ant', np.stack([np.stack([.55+s(0), .55+s(1), .5+s(2)], -1), np.stack([.55+s(3), .55+s(4), .5+s(5)], -1)], -2))
    for n in ('jaw', 'gaze', 'blink', 'thr', 'asym'):
        if n in k: o[n] = k[n]
    return o
def flight_q(pos, axis=0, dt=None, bankk=.05, hover=.32, smooth=5, minv=1.5, face=None, facew=None):
    """orientation from the path: nose along velocity, bank from lateral acceleration, nose-up when slow"""
    from scipy.ndimage import gaussian_filter1d as g1
    p = np.moveaxis(pos, axis, 0); dt = CLK.t[:len(p)] if dt is None else dt; v = g1(np.gradient(p, dt, axis=0), smooth, axis=0, mode='nearest'); a = g1(np.gradient(v, dt, axis=0), smooth, axis=0, mode='nearest'); sp = np.linalg.norm(v, axis=-1); hv = v.copy(); hv[..., 2] *= .75; f = norm(hv+1e-6*np.array([1, 0, 0]))
    if face is not None: w = sstep(6, 1.5, sp) if facew is None else np.broadcast_to(facew, sp.shape); f = norm(f*(1-w[..., None])+norm(np.moveaxis(np.broadcast_to(face, pos.shape), axis, 0)*[1, 1, .6])*w[..., None])
    yaw = np.arctan2(f[..., 1], f[..., 0]); pit = np.arcsin(np.clip(f[..., 2], -1, 1)); l = np.stack([-np.sin(yaw), np.cos(yaw), 0*yaw], -1); bank = np.clip(-np.sum(a*l, -1)*bankk, -1.25, 1.25); q = ypr(yaw, pit*.9+hover*sstep(9, 2, sp), bank); return np.moveaxis(q, 0, axis)

# ================================================================= actors
import os, pickle, hashlib, sdf
def disk(key, fn):
    d = os.environ.get('BL_CACHE', '/tmp/blcache'); os.makedirs(d, exist_ok=True); f = f'{d}/{key}.pkl'
    if os.path.exists(f): return pickle.load(open(f, 'rb'))
    o = fn(); t = f'{f}.{os.getpid()}'; pickle.dump(o, open(t, 'wb'), 5); os.replace(t, f); return o
_src = hashlib.md5(open(I.__file__).read().encode()+open(sdf.__file__).read().encode()).hexdigest()[:8]
class Lib:
    """mesh libraries: numpy parts cached for the process, Blender meshes for the scene"""
    c = {}; np = {}
    @classmethod
    def raw(s, name, lv):
        k = (name, lv)
        if k not in s.np: s.np[k] = disk(f'kit_{name}_{lv}_{_src}', lambda: I.build(name, lv))
        return s.np[k]
    @classmethod
    def kit(s, name, lv):
        k = (name, lv)
        if k not in s.c: s.c[k] = {n: bl.to_mesh(f'{name}_{lv}_{n}', m, lod=lv != 'hi') for n, m in s.raw(name, lv).items()}
        return s.c[k]
    @classmethod
    def clear(s): s.c.clear(); _bake.clear()
HIDE = {'soldier': (), 'antwork': ()}
def part_list(kit, A, meshes, drop=()): return [k for k in A if k != '_tail' and rig.part_mesh(k) in meshes and rig.part_mesh(k) not in drop]
def tints(kit, parts, N=1, rng=None, var=.18, wing=.62, tint=(1, 1, 1), eye=None, glow=1.):
    t = np.ones((N, len(parts), 4)); v = np.ones((N, 1, 3)) if rng is None else rng.uniform(1-var, 1+var, (N, 1, 1))*rng.uniform(1-var*.35, 1+var*.35, (N, 1, 3)); t[..., :3] = v*np.asarray(tint)
    for i, k in enumerate(parts):
        if k.startswith('eye'): t[:, i, :3] = EYE.get(kit) if eye is None else eye; t[:, i, 3] = glow
        if k.startswith('wing'): t[:, i, :3] = 1; t[:, i, 3] = wing
    return t
class Hero:
    """one or several fully posed characters; pose arrays are (T,...) or (T,N,...)"""
    def __init__(s, kit, pose, lv='hi', sc=None, tint=(1, 1, 1), eye=None, drop=(), extra=None, show=None, name=None, rng=None, glow=1.):
        A = rig.solve(kit, pose, sc); s.A = A; s.kit = kit; M_ = dict(Lib.kit(kit, lv)); 
        if extra: M_.update(extra)
        s.parts = part_list(kit, A, M_, drop); names = sorted({rig.part_mesh(k) for k in s.parts}); P = np.stack([A[k][0] for k in s.parts], -2); Q_ = np.stack([np.broadcast_to(A[k][1], A[k][0].shape[:-1]+(4,)) for k in s.parts], -2); s.many = P.ndim == 4; s.T = len(P); n = P.shape[1] if s.many else 1
        s.P = P.reshape(s.T, -1, 3).astype('f4'); s.Q = Q_.reshape(s.T, -1, 4).astype('f4'); sc = I.SCALE[kit] if sc is None else sc; s.S = np.broadcast_to(np.asarray(sc, 'f4').reshape(-1, 1), (n, len(s.parts))).reshape(-1).copy(); s.idx = np.tile([names.index(rig.part_mesh(k)) for k in s.parts], n); s.tint = tints(kit, s.parts, n, rng, tint=tint, eye=eye, glow=glow).reshape(-1, 4); s.show = show
        s.ins = bl.Instancer(name or f'{kit}_{len(bl.Instancer.all)}', [M_[k] for k in names], s.P.shape[1]); s.ins.track = np.tile([not k.startswith('wing') for k in s.parts], n); s.n = n
    def update(s, f): f = min(max(f, 0), s.T-1); sh = None if s.show is None else np.repeat(np.broadcast_to(np.asarray(s.show[f]), (s.n,)), len(s.parts)); s.ins.put(s.idx, s.P[f], s.Q[f], s.S, s.tint, sh)
    def at(s, part, f): return s.A[part][0][min(f, s.T-1)]

_bake = {}
def bake(kit, tag, posef, n, drop=(), lv='xs'):
    """whole-body meshes for n phases of a clip, origin on the ground under the body"""
    k = (kit, tag, n, lv)
    if k in _bake: return _bake[k]
    g = hashlib.md5((_src+open(__file__).read()[open(__file__).read().index('# ===='):open(__file__).read().index('# ================================================================= actors')]+open(rig.__file__).read()).encode()).hexdigest()[:8]
    js = disk(f'bake_{kit}_{tag}_{n}_{lv}_{g}', lambda: _bake_np(kit, posef, n, drop, lv)); _bake[k] = [bl.to_mesh(f'{kit}_{tag}_{i}', j, lod=True) for i, j in enumerate(js)]; return _bake[k]
def _bake_np(kit, posef, n, drop, lv):
    R = Lib.raw(kit, lv); A = rig.solve(kit, posef(np.arange(n)/n), 1.0); out = []
    for i in range(n):
        ms = []
        for p in part_list(kit, A, R, drop):
            m = xf(R[rig.part_mesh(p)], A[p][1] if A[p][1].ndim == 1 else A[p][1][i], A[p][0][i]); 
            if p.startswith('eye'): m['c'] = np.where(np.arccos(np.clip(R['eye']['v'][:, :1]/np.linalg.norm(R['eye']['v'], axis=1)[:, None], -1, 1)) < .38, .004, 1)*np.asarray(EYE[kit])*.7*np.ones((len(m['v']), 3)); m['c'] = m['c'].astype('f4'); m['m'] = np.zeros(len(m['t']), 'i4')
            m.pop('uv', None) if not p.startswith('wing') else None; ms.append(m)
        j = I.join(*ms); uv = np.zeros((len(j['v']), 2), 'f4'); o = 0
        for m in ms:
            if 'uv' in m: uv[o:o+len(m['v'])] = m['uv']
            o += len(m['v'])
        j['uv'] = uv; out.append(j)
    return out
def xf(m, q, p): o = dict(m); o['v'] = (qrot(q, m['v'])+p).astype('f4'); o['n'] = qrot(q, m['n']).astype('f4'); return o
flat0 = lambda x, y: 0*np.asarray(x)

def seen(f, p, r): return np.ones(len(p), bool) if CLK.keep is None else np.linalg.norm(p-CLK.keep[min(f, len(CLK.keep)-1)], axis=1) > r
class Walkers:
    """ground army. arrays (T,N): xy (T,N,2), yaw, phase, amp and any ground_pose key.
    the nearest `near` agents are fully articulated, the rest are drawn from baked phases"""
    def __init__(s, kit, xy, yaw, phase, amp, ground, cam=None, near=60, seed=0, sc=None, clip=None, far=True, show=None, drop=(), lv='lo', tint=(1, 1, 1), extra=None, z=None, **k):
        T, N = yaw.shape; s.T, s.N = T, N; r = np.random.default_rng(seed); s.sc = I.SCALE[kit]*r.uniform(.9, 1.1, N) if sc is None else np.broadcast_to(sc, (N,)); s.kit = kit; s.g = ground; s.seed = r.random(N); s.show = None if show is None else np.broadcast_to(show, (T, N)); s.z = z
        s.xy, s.yaw, s.ph, s.amp, s.k = xy, yaw, phase, np.broadcast_to(amp, (T, N)), {a: (np.broadcast_to(b, (T, N, len(b))) if isinstance(b, tuple) else np.broadcast_to(b, (T, N)) if np.ndim(b) < 3 else b) for a, b in k.items()}
        if cam is not None and near < N: d = np.min(np.linalg.norm(xy-cam[:, None, :2], axis=-1), 0); o = np.argsort(d); s.near = o[:near]; s.far = o[near:] if far else o[:0]
        else: s.near = np.arange(min(N, near)); s.far = np.arange(len(s.near), N)
        M_ = dict(Lib.kit(kit, lv)); 
        if extra: M_.update(extra)
        s.M = M_; s.ins = None; s.r = r; s.drop = drop; s.tint0 = tint
        if len(s.far):
            arms = kit == 'soldier'; nph = 20; base = lambda ph, **q: ground_pose(kit, np.zeros((len(ph), 3)), 0*ph, ph, np.ones(len(ph))*q.pop('a', 1.), flat0, sc=1., t=ph*2, **q)
            clips = [('run', nph, lambda ph: base(ph, aim=.0+0*ph, guard=.4, mand=.2+.15*np.sin(ph*6.28))), ('fight', nph, lambda ph: base(ph, a=.25, aim=1.+0*ph, guard=1., thrust=np.maximum(np.sin(ph*6.28), 0)**2, mand=.25+.35*np.sin(ph*6.28+1), tilt=.6)), ('die', 2, lambda ph: base(ph, a=0., die=1.+0*ph))]
            s.off = {}; ms = []
            for nm, n, fn in clips: s.off[nm] = (len(ms), n); ms += bake(kit, nm, fn, n)
            s.fi = bl.Instancer(f'{kit}_far{len(bl.Instancer.all)}', ms, len(s.far)); t = r.uniform(.75, 1.25, (len(s.far), 1)); s.ft = np.concatenate([t*np.asarray(tint), np.ones_like(t)], 1)
    def pose(s, f, w):
        k = {a: b[f][w] for a, b in s.k.items()}; xy = s.xy[f][w]; z = np.zeros(len(w)) if s.z is None else s.z[f][w]; return ground_pose(s.kit, np.concatenate([xy, z[:, None]], 1), s.yaw[f][w], s.ph[f][w], s.amp[f][w], s.g, sc=s.sc[w], t=np.full(len(w), CLK.t[f]), seed=s.seed[w], **k)
    def update(s, f):
        f = min(max(f, 0), s.T-1)
        if len(s.near):
            A = rig.solve(s.kit, s.pose(f, s.near), s.sc[s.near])
            if s.ins is None:
                s.parts = part_list(s.kit, A, s.M, s.drop); nm = sorted({rig.part_mesh(k) for k in s.parts}); n = len(s.near); s.idx = np.tile([nm.index(rig.part_mesh(k)) for k in s.parts], n); s.ins = bl.Instancer(f'{s.kit}_near{len(bl.Instancer.all)}', [s.M[k] for k in nm], n*len(s.parts)); s.tint = tints(s.kit, s.parts, n, s.r, tint=s.tint0).reshape(-1, 4); s.S = np.repeat(s.sc[s.near], len(s.parts))
            P = np.stack([A[k][0] for k in s.parts], 1); Q_ = np.stack([np.broadcast_to(A[k][1], (len(s.near), 4)) for k in s.parts], 1); sh = np.repeat(seen(f, A['thorax'][0], 1.0) & (True if s.show is None else s.show[f][s.near]), len(s.parts)); s.ins.put(s.idx, P, Q_, s.S, s.tint, sh)
        if len(s.far):
            w = s.far; die = s.k['die'][f][w] if 'die' in s.k else np.zeros(len(w)); aim = s.k['aim'][f][w] if 'aim' in s.k else (s.k['mand'][f][w] > .33 if 'mand' in s.k else np.zeros(len(w))); ph = s.ph[f][w]+0; fph = (CLK.t[f]*1.6+s.seed[w]) % 1; o = s.off; idx = np.where(die > .6, o['die'][0], np.where(aim > .5, o['fight'][0]+(fph*o['fight'][1]).astype(int), o['run'][0]+((ph % 1)*o['run'][1]).astype(int)))
            xy = s.xy[f][w]; z = s.g(xy[:, 0], xy[:, 1])+(0 if s.z is None else s.z[f][w]); s.fi.put(idx, np.c_[xy, z], qz(s.yaw[f][w]), s.sc[w], s.ft, None if s.show is None else s.show[f][w])
class Fliers:
    """air force: pos (T,N,3), q (T,N,4)"""
    def __init__(s, kit, pos, q, cam=None, near=40, seed=0, sc=None, lv='lo', show=None, ghosts=2, sting=0., tuck=.7, drop=(), tint=(1, 1, 1), wing=.62, **k):
        T, N = pos.shape[:2]; s.T, s.N = T, N; r = np.random.default_rng(seed); s.sc = I.SCALE[kit]*r.uniform(.9, 1.1, N) if sc is None else np.broadcast_to(sc, (N,)); s.kit, s.p, s.q = kit, pos, q; s.seed = r.random(N); s.show = None if show is None else np.broadcast_to(show, (T, N)); s.g = ghosts; s.sting = np.broadcast_to(sting, (T, N)); s.tuck = np.broadcast_to(tuck, (T, N)); s.k = k
        if cam is not None and near < N: d = np.min(np.linalg.norm(pos-cam[:, None], axis=-1), 0); o = np.argsort(d); s.near, s.far = o[:near], o[near:]
        else: s.near = np.arange(min(N, near)); s.far = np.arange(len(s.near), N)
        s.M = Lib.kit(kit, lv); s.ins = None; s.r = r; s.drop = drop; s.tint0 = tint; s.wing = wing
        if len(s.far):
            n = 6; ms = bake(kit, 'fly', lambda ph: fly_pose(kit, np.zeros((n, 3)), np.tile([1., 0, 0, 0], (n, 1)), ph*.1, ghosts=2, freq=60., tuck=.7, sc=1.), n); s.fi = bl.Instancer(f'{kit}_farf{len(bl.Instancer.all)}', ms, len(s.far)); t = r.uniform(.8, 1.2, (len(s.far), 1)); s.ft = np.concatenate([t*np.asarray(tint), np.full_like(t, .6)], 1)
    def update(s, f):
        f = min(max(f, 0), s.T-1)
        if len(s.near):
            w = s.near; A = rig.solve(s.kit, fly_pose(s.kit, s.p[f][w], s.q[f][w], np.full(len(w), CLK.t[f]), ghosts=s.g, seed=s.seed[w], sting=s.sting[f][w], tuck=s.tuck[f][w], sc=s.sc[w], **s.k), s.sc[w])
            if s.ins is None:
                s.parts = part_list(s.kit, A, s.M, s.drop); nm = sorted({rig.part_mesh(k) for k in s.parts}); n = len(w); s.idx = np.tile([nm.index(rig.part_mesh(k)) for k in s.parts], n); s.ins = bl.Instancer(f'{s.kit}_nearf{len(bl.Instancer.all)}', [s.M[k] for k in nm], n*len(s.parts)); s.tint = tints(s.kit, s.parts, n, s.r, tint=s.tint0, wing=s.wing).reshape(-1, 4); s.S = np.repeat(s.sc[w], len(s.parts)); s.ins.track = np.tile([not k.startswith('wing') for k in s.parts], n)
            s.ins.put(s.idx, np.stack([A[k][0] for k in s.parts], 1), np.stack([np.broadcast_to(A[k][1], (len(w), 4)) for k in s.parts], 1), s.S, s.tint, np.repeat(seen(f, s.p[f][w], .85) & (True if s.show is None else s.show[f][w]), len(s.parts)))
        if len(s.far): w = s.far; s.fi.put((f*5+np.arange(len(w))) % 6, s.p[f][w], s.q[f][w], s.sc[w], s.ft, None if s.show is None else s.show[f][w])

# ================================================================= crowd behaviour
def phase_of(xy, sc, stride=.62*.62):
    """gait phase integrates distance walked, so feet never slide"""
    v = np.linalg.norm(np.diff(xy, axis=0, prepend=xy[:1]), axis=-1); ph = np.cumsum(v/(stride*np.asarray(sc)), 0); sp = v/CLK.dt[:len(v), None]; return ph, np.clip(sp/(1.2*np.asarray(sc)), 0, 1.15)
def separate(p, rmin, it=2, z=False):
    for _ in range(it):
        t = cKDTree(p); pr = t.query_pairs(rmin, output_type='ndarray')
        if not len(pr): break
        d = p[pr[:, 0]]-p[pr[:, 1]]; l = np.linalg.norm(d, axis=1, keepdims=True)+1e-6; c = d/l*(rmin-l)*.5*.6; np.add.at(p, pr[:, 0], c); np.add.at(p, pr[:, 1], -c)
    return p
def march(T, p0, goal, speed, rmin=1.0, seed=0, obstacles=(), wander=.25, stop=None, dirv=None):
    """steering with collision avoidance. goal (N,2) or dirv (2,); returns xy (T,N,2), yaw (T,N)"""
    r = np.random.default_rng(seed); p = np.array(p0, float); N = len(p); v = np.zeros((N, 2)); sp = np.broadcast_to(speed, (N,))*r.uniform(.88, 1.12, N); s = r.random(N)*100; X_ = np.empty((T, N, 2)); Y_ = np.empty((T, N)); d0 = norm((np.asarray(goal)-p) if dirv is None else np.broadcast_to(np.asarray(dirv, float), (N, 2))); yaw = np.arctan2(d0[:, 1], d0[:, 0])
    for t in range(T):
        dt = CLK.dt[t]; now = CLK.t[t]
        d = (np.asarray(goal)-p) if dirv is None else np.broadcast_to(np.asarray(dirv, float), (N, 2)).copy(); l = np.linalg.norm(d, axis=1, keepdims=True); w = d/np.maximum(l, 1e-6); w = w+wander*np.stack([noise1(now*1.1+s, 1), noise1(now*1.1+s, 2)], 1)
        for ox, oy, R in obstacles: o = p-np.array([ox, oy]); q = np.linalg.norm(o, axis=1, keepdims=True); w = w+o/np.maximum(q, 1e-6)*np.clip((R*1.6-q)/R, 0, 1.5)*1.8
        w = w+shy(t, p)*1.5; tr = cKDTree(p); pr = tr.query_pairs(rmin*1.4, output_type='ndarray')
        if len(pr): e = p[pr[:, 0]]-p[pr[:, 1]]; q = np.linalg.norm(e, axis=1, keepdims=True)+1e-6; f = e/q*(rmin*1.4-q)/rmin*1.4; np.add.at(w, pr[:, 0], f); np.add.at(w, pr[:, 1], -f)
        s_ = sp*np.clip(l[:, 0]/1.2, 0, 1) if dirv is None else sp
        if stop is not None: s_ = s_*stop(now, p)
        v += (norm(w)*s_[:, None]-v)*min(1, dt*5); p = separate(p+v*dt, rmin*.8, 1); X_[t] = p; q = np.linalg.norm(v, axis=1); ty = np.arctan2(v[:, 1], v[:, 0]); dy = (ty-yaw+np.pi) % (2*np.pi)-np.pi; yaw = yaw+dy*np.minimum(1, dt*7)*(q > .25); Y_[t] = yaw
    return X_, Y_
def along(T, path, ts, N, seed=0, spread=(3, 2), lag=(0, 1.2), wob=.9, vary=.25):
    """a flock streaming along a spline; each member has its own lane, lag and restlessness"""
    r = np.random.default_rng(seed); t = CLK.t[:T]; lg = r.uniform(*lag, N); off = r.normal(0, 1, (N, 2)); off *= np.minimum(1, 1.9/np.maximum(np.linalg.norm(off, axis=1, keepdims=True), 1e-6)); tt = t[:, None]-lg[None]; p = np.stack([ext(tt[:, i], path, ts) for i in range(N)], 1); q = np.stack([ext(tt[:, i]+.05, path, ts) for i in range(N)], 1); d = norm(q-p); l = norm(np.cross([0, 0, 1.], d)); u = np.cross(d, l); s = r.random(N)*100; a = off[None, :, 0]*spread[0]+wob*fbm1(t[:, None]*vary*4+s, 1, 2)*spread[0]*.5; b = off[None, :, 1]*spread[1]+wob*fbm1(t[:, None]*vary*4+s, 5, 2)*spread[1]*.5; return p+l*a[..., None]+u*b[..., None]
def ext(t, path, ts):
    p = np.asarray(path, float); ts = np.asarray(ts, float); o = spline(t, p, ts); v0 = (p[1]-p[0])/(ts[1]-ts[0]); v1 = (p[-1]-p[-2])/(ts[-1]-ts[-2]); return o+v0*np.minimum(t-ts[0], 0)[..., None]+v1*np.maximum(t-ts[-1], 0)[..., None]
def dogfight(T, pa, pb, va, vb, box_, seed=0, speed=(11, 10), ground=None, kill=.12, chase=5.5):
    """two air forces: b hunts a, a jinks and dives back; hits make the loser tumble. returns pos, dead time"""
    r = np.random.default_rng(seed); p = [np.array(pa, float), np.array(pb, float)]; v = [np.array(np.broadcast_to(va, p[0].shape), float), np.array(np.broadcast_to(vb, p[1].shape), float)]; out = [np.empty((T,)+q.shape) for q in p]; dead = [np.full(len(q), 1e9) for q in p]; lo, hi = np.array(box_, float); s = [r.random(len(q))*100 for q in p]; hits = []
    for t in range(T):
        dt = CLK.dt[t]; now = CLK.t[t]; tr = [cKDTree(q) for q in p]
        for k in (0, 1):
            o = 1-k; n = len(p[k]); d, j = tr[o].query(p[k]); e = p[o][j]+v[o][j]*np.minimum(d, 6)[:, None]*.045-p[k]; w = norm(e)*(chase if k else chase*.8); fl = (noise1(now*.9+s[k], 3) > .15)[:, None]; side = norm(np.cross(v[k], [0, 0, 1.])); w = np.where(fl, w*(-.25)+side*7*np.sign(noise1(now*1.7+s[k], 4))[:, None], w)
            w = w+3.5*np.stack([noise1(now*1.3+s[k], a) for a in (5, 6, 7)], 1); w = w+np.maximum(lo-p[k], 0)*3-np.maximum(p[k]-hi, 0)*3; pr = tr[k].query_pairs(1.7, output_type='ndarray')
            if len(pr): c = norm(p[k][pr[:, 0]]-p[k][pr[:, 1]])*9; np.add.at(w, pr[:, 0], c); np.add.at(w, pr[:, 1], -c)
            al = dead[k] > now; v[k][al] += w[al]*dt*3.; q = np.linalg.norm(v[k], axis=1, keepdims=True); tg = speed[k]*(1+.25*noise1(now+s[k], 9))[:, None]; v[k][al] *= (1+(tg/np.maximum(q, 1e-3)-1)*.08)[al]; v[k][~al] += np.array([0, 0, -16.])*dt; v[k][~al] *= .992
            if k:
                h = np.where((d < 1.15) & al & (dead[o][j] > now) & (r.random(n) < kill))[0]
                for i in h: L = o if r.random() < .6 else k; m = j[i] if L == o else i; dead[L][m] = now; hits.append((now, *p[L][m])); v[L][m] = v[L][m]*.4+r.normal(0, 3, 3)
        for k in (0, 1):
            p[k] = p[k]+v[k]*dt
            if ground is not None: z = ground(p[k][:, 0], p[k][:, 1])+.35; b = p[k][:, 2] < z; p[k][b, 2] = z[b]; v[k][b & (dead[k] <= now)] *= .85
            out[k][t] = p[k]
    return out[0], out[1], dead, hits
def tumble(q, dead, seed=0):
    """spin the fallen"""
    r = np.random.default_rng(seed); T, N = q.shape[:2]; ax = norm(r.normal(size=(N, 3))); w = r.uniform(5, 13, N); a = np.maximum(CLK.t[:T, None]-dead, 0)*w; a = 14*(1-np.exp(-a/14)); return qmul(qaxis(ax[None], a), q)

# ================================================================= debris, ropes, dust
class Rocks:
    """rigid fragments with gravity, spin, bounce and rest; dt-stable and fully precomputed"""
    def __init__(s, meshes, p0, v0, size, T, ground, t0=0., seed=0, tint=(1, 1, 1), g=20., bounce=.32, spin=7.,  name='rocks', hidden_before=True, pushout=None):
        r = np.random.default_rng(seed); N = len(p0); p = np.array(p0, float); v = np.array(np.broadcast_to(v0, p.shape), float); size = np.broadcast_to(size, (N,)).astype(float); t0 = np.broadcast_to(t0, (N,)); w = r.normal(0, spin, (N, 3)); q = norm(r.normal(size=(N, 4))); s.P = np.empty((T, N, 3), 'f4'); s.Q = np.empty((T, N, 4), 'f4'); s.on = np.empty((T, N), bool); s.hit = []
        for t in range(T):
            dt = CLK.dt[t]; now = CLK.t[t]; a = now >= t0
            for _ in range(2):
                h = dt/2; v[a, 2] -= g*h; p[a] += v[a]*h; z = ground(p[:, 0], p[:, 1])+size*.42; b = a & (p[:, 2] < z)
                if b.any():
                    im = -v[b, 2]; s.hit += [(now, *p[i], size[i]) for i in np.where(b)[0] if -v[i, 2] > 3.5 and size[i] > .3]; p[b, 2] = z[b]; v[b, 2] = np.where(im > 1.2, im*bounce, 0); v[b, :2] *= .72; w[b] = w[b]*.6+np.stack([-v[b, 1], v[b, 0], 0*v[b, 0]], 1)/np.maximum(size[b, None], .1)*.35
                if pushout: p, v = pushout(p, v, size)
            an = np.linalg.norm(w, axis=1); q[a] = norm(qmul(qaxis(w/np.maximum(an, 1e-6)[:, None], an*dt), q))[a]; s.P[t] = p; s.Q[t] = q; s.on[t] = a | (not hidden_before)
        s.i = r.integers(0, len(meshes), N); s.ins = bl.Instancer(f'{name}{len(bl.Instancer.all)}', meshes, N); s.S = size; c = r.uniform(.7, 1.2, (N, 1)); s.t = np.concatenate([c*np.asarray(tint), np.ones((N, 1))], 1); s.T = T
    def update(s, f): f = min(max(f, 0), s.T-1); s.ins.put(s.i, s.P[f], s.Q[f], s.S, s.t, s.on[f])
class Rope:
    """net of knotted grass strands: position-based dynamics, drawn as instanced cords"""
    def __init__(s, P0, edges, T, pin, r=.09, bodies=None, g=14., it=14, wind=None, tint=(.62, .55, .24), slack=1.0, seed=0, soft=False):
        """pin(t) -> (indices, positions). bodies(t) -> (centres, radius) that push the net"""
        p = np.array(P0, float); o = p.copy(); E = np.asarray(edges); L = np.linalg.norm(p[E[:, 0]]-p[E[:, 1]], axis=1)*slack; s.X = np.empty((T,)+p.shape, 'f4'); pdt = CLK.dt[0]; deg = np.bincount(E.ravel(), minlength=len(p))[:, None]
        for t in range(T):
            dt = CLK.dt[t]; now = CLK.t[t]; v = (p-o)*(1-.9*dt)*(dt/pdt); pdt = dt; o = p.copy(); p = p+v; p[:, 2] -= g*dt*dt
            if wind is not None: p += wind(now, p)*dt*dt
            i, x = pin(now); B = bodies(now) if bodies else None
            for _ in range(it):
                d = p[E[:, 1]]-p[E[:, 0]]; l = np.linalg.norm(d, axis=1)+1e-9; c = (d*((np.maximum(l-L, 0) if soft else l-L)/l)[:, None])*.5; a = np.zeros_like(p); np.add.at(a, E[:, 0], c); np.add.at(a, E[:, 1], -c); p += a/np.maximum(deg, 1)*1.7
                if B is not None and len(B[0]):
                    tr = cKDTree(B[0]); dd, j = tr.query(p); m = dd < B[1]; n = (p[m]-B[0][j[m]])/np.maximum(dd[m], 1e-4)[:, None]; p[m] = B[0][j[m]]+n*B[1]
                p[i] = x
            s.X[t] = p
        s.build(E, r, T, tint, seed)
    def build(s, E, r, T, tint, seed=0):
        s.E = E; s.r = r; s.T = T; from sets import tube, A3
        def cord(seed): m = tube([(0, 0, 0), (.33, .012*0, 0), (.66, 0, 0), (1, 0, 0)], [1, .85, .9, 1], 9, 14, disp_=lambda t_, a: .22*np.sin(a*3+t_*22)); m['c'] = np.repeat((.75+.35*np.sin(m['v'][:, 0]*60+np.arctan2(m['v'][:, 2], m['v'][:, 1])*3))[:, None], 3, 1).astype('f4'); m['m'] = np.full(len(m['t']), I.M['wood'], 'i4'); return bl.to_mesh(f'cord{seed}', m)
        k = I.paint(I.sphere(1., 10, 7), (1, 1, 1), I.M['wood']); s.ins = bl.Instancer(f'rope{len(bl.Instancer.all)}', [cord(seed), bl.to_mesh('knot', k)], len(E)+s.X.shape[1]); rr = np.random.default_rng(seed); c = rr.uniform(.7, 1.25, (len(E)+s.X.shape[1], 1)); s.t = np.concatenate([c*np.asarray(tint), np.ones_like(c)], 1); s.idx = np.r_[np.zeros(len(E), int), np.ones(s.X.shape[1], int)]
    def update(s, f): p = s.X[min(max(f, 0), s.T-1)]; a, b = p[s.E[:, 0]], p[s.E[:, 1]]; d = b-a; l = np.linalg.norm(d, axis=1); q = look(d, (0.02, .01, 1.)); S_ = np.concatenate([np.c_[l, np.full((len(l), 2), s.r)], np.full((len(p), 3), s.r*1.75)]); s.ins.put(s.idx, np.concatenate([a, p]), np.concatenate([q, np.tile([1., 0, 0, 0], (len(p), 1))]), S_, s.t)
class Cords(Rope):
    """taut lines between two sets of moving points a, b (T,N,3)"""
    def __init__(s, a, b, r=.05, tint=(.62, .55, .24), seed=0): T, N = np.shape(a)[:2]; s.X = np.concatenate([a, b], 1).astype('f4'); s.build(np.stack([np.arange(N), np.arange(N)+N], 1), r, T, tint, seed)
def netgrid(nu, nv, f):
    """diagonal mesh topology over f(u, v)"""
    i, j = np.meshgrid(np.arange(nu), np.arange(nv), indexing='ij'); P = f(i.ravel()/(nu-1), j.ravel()/(nv-1)); k = lambda a, b: a*nv+b; E = [(k(a, b), k(a+1, b+1)) for a in range(nu-1) for b in range(nv-1)]+[(k(a+1, b), k(a, b+1)) for a in range(nu-1) for b in range(nv-1)]+[(k(a, b), k(a+1, b)) for a in range(nu-1) for b in (0, nv-1)]+[(k(a, b), k(a, b+1)) for b in range(nv-1) for a in (0, nu-1)]
    E = [e for n, e in enumerate(E) if True]; return P, np.array(E)

class Dust:
    """soft smoke puffs, drawn in the finishing pass with depth"""
    def __init__(s, seed=0): s.r = np.random.default_rng(seed); s.b = []
    def burst(s, t, p, n=10, size=1., speed=2., up=1.5, life=1.8, col=(.55, .40, .26), a=.5, spread=.4):
        r = s.r; p = np.atleast_2d(np.asarray(p, float)); k = len(p)*n; q = np.repeat(p, n, 0)+r.normal(0, spread, (k, 3)); th = r.uniform(0, 6.28, k); v = np.stack([np.cos(th)*speed*r.uniform(.2, 1, k), np.sin(th)*speed*r.uniform(.2, 1, k), up*r.uniform(.2, 1, k)], 1); t = np.repeat(np.broadcast_to(t, (len(p),)), n); s.b.append(np.c_[t+r.uniform(0, .08, k), q, v, size*r.uniform(.6, 1.3, k), life*r.uniform(.6, 1.3, k), r.uniform(.75, 1.15, (k, 1))*np.asarray(col), a*r.uniform(.5, 1, k), r.integers(0, 8, k), r.uniform(0, 6.28, k), r.normal(0, .35, k)]); return s
    def trail(s, xy, ground, rate=.03, every=3, **k):
        """footfall dust from moving crowds: xy (T,N,2)"""
        T, N = xy.shape[:2]
        for f in range(1, T, every):
            sp = np.linalg.norm(xy[f]-xy[f-1], axis=1)/CLK.dt[f]; w = np.where(s.r.random(N) < rate*every*np.minimum(sp/3, 1.5))[0]
            if len(w): s.burst(CLK.t[f], np.c_[xy[f][w], ground(xy[f][w, 0], xy[f][w, 1])+.1], **{**dict(n=1, size=.55, speed=.5, up=.7, life=1.6, a=.30), **k})
        return s
    def done(s): s.d = np.concatenate(s.b) if s.b else np.zeros((0, 16)); return s
    def draw(s, t, P, img, light=1., wind=(.25, .1, 0)):
        if not hasattr(s, 'd'): s.done()
        d = s.d; u = (t-d[:, 0])/d[:, 8]; k = (u > 0) & (u < 1); d = d[k]; u = u[k]
        if not len(d): return
        a = (t-d[:, 0]); dr = (1-np.exp(-2.2*a))/2.2; p = d[:, 1:4]+d[:, 4:7]*dr[:, None]+np.asarray(wind)*a[:, None]; R = d[:, 7]*(.45+1.5*u**.55); al = d[:, 12]*np.minimum(u*9, 1)*(1-u)**1.4; P.puffs(img, p, R, d[:, 9:12]*light, al, d[:, 13].astype(int), d[:, 14]+d[:, 15]*a)
class Motes:
    """air-borne specks that live in a box around the camera"""
    def __init__(s, n=260, box=(9, 9, 6), col=(1.6, 1.25, .8), size=.007, seed=0, drift=(.25, .1, .05), focus=6.): r = np.random.default_rng(seed); s.p = r.random((n, 3)); s.b = np.array(box, float); s.c = np.asarray(col)*r.uniform(.3, 1.2, (n, 1)); s.z = size*r.uniform(.5, 1.6, n); s.d = np.array(drift); s.s = r.random((n, 1))*50; s.f = focus
    def draw(s, t, P, img, cam): q = s.p*s.b+s.d*t+.25*np.stack([noise1(t*.6+s.s[:, 0], a) for a in range(3)], 1); q = (q-cam+s.b/2) % s.b-s.b/2+cam; e = np.abs((q-cam)/s.b*2).max(1); P.dots(img, q, s.z, s.c*.8*np.clip((1-e)*4, 0, 1)[:, None], s.f)

def speak(T, start, line, meta, base=0.0):
    """frame arrays (jaw, mandible, energy) for a voice line starting at frame `start`"""
    o = np.zeros(T); w = np.zeros(T); m = meta[line]; a = np.array(m['open']); b = np.array(m['wide']); n = min(len(a), T-start)
    if n > 0: o[start:start+n] = a[:n]; w[start:start+n] = b[:n]
    from scipy.ndimage import gaussian_filter1d as g1; e = g1(o, 7); o = g1(o, 1.1); return base+o*.85, .12+.22*o+.10*w, e

class Sparks:
    """short-lived glowing chips: (time, point, velocity) bursts"""
    def __init__(s, B, n=14, speed=3., col=(9, 4.2, 1.1), life=.45, g=9., seed=0, size=.012): r = np.random.default_rng(seed); s.d = np.concatenate([np.c_[np.full(n, t)+r.uniform(0, .05, n), np.repeat([p], n, 0), np.asarray(v)+r.normal(0, speed*.35, (n, 3)), life*r.uniform(.4, 1.2, n)] for t, p, v in B]); s.c = np.asarray(col, float); s.g = g; s.z = size
    def draw(s, t, P, img): d = s.d; a = t-d[:, 0]; k = (a > 0) & (a < d[:, 7]); d = d[k]; a = a[k, None]; p = d[:, 1:4]+d[:, 4:7]*a-[0, 0, .5*s.g]*a*a; P.dots(img, p, np.full(len(p), s.z), s.c*(1-a/d[:, 7:8])**1.5, 5., .004) if len(p) else None
