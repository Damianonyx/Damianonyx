"""Turns the film's own shots into data a browser can play: runs the same choreography as the render,
but swaps in light meshes and records every placed part, lamp, puff of dust and camera move.

usage: python capture.py <out_dir> <sid[,sid..]|all>"""
import sys, os, json, pickle, hashlib, time
WEB = os.path.dirname(os.path.abspath(__file__)); FILM = os.path.join(os.path.dirname(WEB), 'film'); sys.path.insert(0, FILM)
OUT = sys.argv[1]; os.makedirs(f'{OUT}/assets', exist_ok=True); os.makedirs(f'{OUT}/shots', exist_ok=True)
os.environ['BL_CACHE'] = f'{OUT}/cache'                    # light sets must never mix with the film's cache
import ctypes as C, numpy as np, bpy, bl, meshoptimizer as mo
_U, _F, _Z = C.POINTER(C.c_uint), C.POINTER(C.c_float), C.c_size_t; _l = mo.simplifier.lib
_l.meshopt_simplifyWithAttributes.argtypes = [_U, _U, _Z, _F, _Z, _Z, _F, _Z, _F, _Z, C.POINTER(C.c_ubyte), _Z, C.c_float, C.c_uint, _F]; _l.meshopt_simplifyWithAttributes.restype = _Z
from scipy.spatial import cKDTree
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
import insects as I

# ------------------------------------------------------------------ simplification
def simplify(m, target):
    """quadric collapse that also weighs normals and painted colour, so stripes and rims survive"""
    n = len(m['t'])
    if n <= target: return m
    v = np.ascontiguousarray(m['v'], 'f4'); at = np.c_[np.asarray(m['n'], 'f4'), np.sqrt(np.clip(np.asarray(m['c'], 'f4'), 0, 2)) if 'c' in m else np.ones((len(v), 3), 'f4')]; e = float(np.ptp(v, 0).max()) or 1.
    _, u, inv = np.unique(np.round(np.c_[v/e*4e4, at*60]).astype('i4'), axis=0, return_index=True, return_inverse=True); w = inv.ravel()[np.asarray(m['t'], 'i4')]; w = w[(w[:, 0] != w[:, 1]) & (w[:, 1] != w[:, 2]) & (w[:, 0] != w[:, 2])]
    if len(w) <= target: f = w
    else:
        V, A_ = np.ascontiguousarray(v[u]), np.ascontiguousarray(at[u].astype('f4')); ix = w.astype('u4').ravel()
        for wt, opt in (((.35,)*3+(1.6,)*3, 0), ((.12,)*3+(.8,)*3, 0), ((.03,)*3+(.12,)*3, 8)):
            d = np.zeros(len(ix), 'u4'); k = mo.simplify_with_attributes(d, ix, V, A_, np.array(wt, 'f4'), target_index_count=int(max(target, 4))*3, target_error=.35 if opt else .06, options=opt)
            if k <= target*3.6: break
        f = d[:k].reshape(-1, 3).astype('i4')
    if len(f) < 4: return m
    k, g = np.unique(f, return_inverse=True); j = u[k]; return dict({a: np.asarray(m[a])[j] for a in ('v', 'n', 'c', 'uv', 'mask', 'ao') if a in m}, t=g.reshape(-1, 3).astype('i4'))
def split(m, k):
    t = m['t'][k]; u, inv = np.unique(t, return_inverse=True); o = {a: np.asarray(b)[u] for a, b in m.items() if a not in ('t', 'm') and np.ndim(b) and len(b) == len(m['v'])}; o['t'] = inv.reshape(-1, 3).astype('i4'); return o
def merge(ms):
    k = 0; T = []; keys = [a for a in ('v', 'n', 'c', 'uv', 'ao') if all(a in x for x in ms)]
    for x in ms: T.append(x['t']+k); k += len(x['v'])
    o = {a: np.concatenate([x[a] for x in ms]) for a in keys}; o['t'] = np.concatenate(T); return o
def thin(m, keep, seed=0):
    """fur: drop whole strands, widen the survivors"""
    n = len(m['v']); t = m['t']; g = coo_matrix((np.ones(len(t)*2), (np.r_[t[:, 0], t[:, 1]], np.r_[t[:, 1], t[:, 2]])), (n, n)); c, lab = connected_components(g, directed=False); r = np.random.default_rng(seed).random(c) < keep
    if r.sum() < 3: r[:3] = True
    o = split(m, r[lab[t[:, 0]]]); return o
def light(m, total, fur=.35, tiny=12):
    """whole insect part to `total` triangles, keeping its material groups"""
    mi = np.asarray(m.get('m', np.zeros(len(m['t']), 'i4'))); out = []; body = [u for u in np.unique(mi) if I.MATS[u] not in ('hair', 'fur')]; nb = max(1, sum((mi == u).sum() for u in body))
    for u in np.unique(mi):
        x = split(m, mi == u); fuzzy = I.MATS[u] in ('hair', 'fur')
        if fuzzy and fur <= 0: continue
        x = thin(x, fur) if fuzzy else simplify(x, max(tiny, int(total*(mi == u).sum()/nb))); x['m'] = np.full(len(x['t']), u, 'i4'); out.append(x)
    for x in out: x.setdefault('uv', np.zeros((len(x['v']), 2), 'f4')); x['ao'] = np.ones(len(x['v']), 'f4')
    o = merge(out); o['m'] = np.concatenate([x['m'] for x in out]); return o

# ------------------------------------------------------------------ stand-ins for the render classes
REG = {}
def to_mesh(name, m, mats=None, lod=False):
    me = bpy.data.meshes.new(name); me.vertices.add(len(m['v'])); m = {k: v for k, v in m.items() if k in ('v', 'n', 't', 'c', 'uv', 'm', 'mask')}
    REG[me.name] = (name, m, [x if isinstance(x, str) else x.name for x in mats] if mats is not None else list(I.MATS)); return me
class Rec:
    all = []; next_pid = 1
    def __init__(s, name, meshes, N): s.name, s.N = name, N; s.names = [m.name for m in meshes]; s.track = np.ones(N, bool); s.ob = bl.obj(name, bpy.data.meshes.new(name+'_pts')); s.cur = s.prev = None; s.log = []; Rec.all.append(s)
    def put(s, idx, pos, rot, scl, tint=None, show=None, track=None):
        N = s.N; scl = np.asarray(scl, 'f4'); scl = np.broadcast_to(scl.reshape(-1, 1) if scl.size == N or scl.size == 1 else scl.reshape(N, 3), (N, 3)); s.cur = (np.broadcast_to(np.asarray(idx, 'i4').ravel(), (N,)).copy(), np.asarray(pos, 'f4').reshape(N, 3).copy(), np.asarray(rot, 'f4').reshape(N, 4).copy(), scl.copy(), (np.ones((N, 4), 'f4') if tint is None else np.asarray(tint, 'f4').reshape(N, 4)), np.ones(N, bool) if show is None else np.broadcast_to(np.asarray(show, bool), (N,)).copy())
class FakeMat(dict):
    def __getitem__(s, k): return lambda: k
bl.to_mesh = to_mesh; bl.Instancer = Rec; bl.insect_mats = lambda lod=False: list(I.MATS)
import sets
sets.MAT = FakeMat()
BUDGET = dict(ground=18000, fortress=18000, fortress1=18000, roots=11000, trunk=3000, cave=22000, comb=40000, honey=6000, caps=9000, farTrunks=2600, limbs=3000, dais=3000)
def add(name, m, mat, col=None): m = simplify(m, BUDGET.get(name, 9000)) if 'uv' not in m or mat in ('mud', 'bark', 'bigbark', 'cave', 'ground', 'wax') else m; return bl.obj(name, to_mesh(name, dict(m, m=np.zeros(len(m['t']), 'i4')), [mat]), col)
_scatter = sets.scatter; SID = ['']
def scatter(ms, idx, pos, q, s, tint=None):
    N = len(idx); full = np.mean([len(m['t']) for m in ms]); each = int(np.clip(30000/max(N, 1), 6, 36)); out = [simplify(m, each) if len(m['t']) > each else m for m in ms]; cap = 26000 if N > 40000 and SID[0] == 'S59' else 3600
    if N > cap: r = np.random.default_rng(N); w = np.sort(r.permutation(N)[:cap]); k = min(1.55, (N/cap)**.35); idx = np.asarray(idx)[w]; pos = np.asarray(pos)[w]; q = np.asarray(q)[w]; s = np.asarray(s)[w]*k; tint = None if tint is None else np.asarray(tint)[w]
    return _scatter(out, idx, pos, q, s, tint)
sets.add = add; sets.scatter = scatter
import acts, props, common, stage
_raw = acts.Lib.raw.__func__; LV = {'hi': (.55, 26000, .30), 'lo': (.5, 5200, .10), 'xs': (.5, 760, 0.)}
def raw(cls, name, lv):
    k = (name, 'w'+lv)
    if k not in cls.np:
        def make():
            os.environ['BL_CACHE'], keep = FULL, os.environ['BL_CACHE']; M = _raw(cls, name, 'lo'); os.environ['BL_CACHE'] = keep; cls.np.pop((name, 'lo'), None); body = {p: sum(1 for u in m.get('m', np.zeros(len(m['t']))) if I.MATS[int(u)] not in ('hair', 'fur')) for p, m in M.items()}; many = {p: 6 if p in ('coxa', 'femur', 'tibia', 'tarsus') else 14 if p == 'fun' else 2 if p in ('eye', 'lidU', 'lidL', 'scape') else 1 for p in M}; wt = {p: (body[p]*many[p])**.62*({'head': 1.9, 'helm': 2.3, 'eye': 1.8, 'pauldL': .6, 'pauldR': .6, 'cuirass': .8}.get(p, 1) if lv == 'xs' else {'helm': 3.2, 'head': 1.5}.get(p, 1)) for p in M}; tot = sum(wt.values()); _, T, fur = LV[lv]; T *= 1.5 if lv == 'xs' and name in ('soldier', 'rhex') else 1
            return {p: light(m, max(8, int(T*wt[p]/tot/many[p])), fur, 6 if lv == 'xs' else 12) for p, m in M.items()}
        cls.np[k] = acts.disk(f'web3_{name}_{lv}_{acts._src}', make)
    return cls.np[k]
FULL = os.environ.get('BL_FULL', '/tmp/blcache'); acts.Lib.raw = classmethod(raw)
def cap(cls, near, far):
    old = cls.__init__
    def init(s, *a, **k):
        import inspect
        b = inspect.signature(old).bind(s, *a, **k); b.apply_defaults(); b.arguments['near'] = min(b.arguments['near'], near); old(*b.args, **b.kwargs)
        if len(s.far) > far: raise_ = len(s.far); s.far = s.far[:far]; s.fi.N = far; s.ft = s.ft[:far]; print(f'   far {raise_} -> {far}')
    cls.__init__ = init
cap(acts.Walkers, 16, 440); cap(acts.Fliers, 14, 420)
_c = props.Cloth.__init__
def cloth(s, *a, **k): g = props.grid; props.grid = lambda u, v, f: g(np.linspace(0, 1, 56), np.linspace(-.5, .5, 34), f); k['n'] = 24; _c(s, *a, **k); props.grid = g
props.Cloth.__init__ = cloth
import render; render.load()
from mathx import qmat

# ------------------------------------------------------------------ capture
def asset(key):
    """light mesh -> file named by its content; returns the asset id"""
    name, m, mats = REG[key]
    if '_id' not in m:
        m['c'] = np.asarray(m.get('c', np.ones((len(m['v']), 3), 'f4')), 'f4'); h = hashlib.md5(); [h.update(np.ascontiguousarray(m[k])) for k in ('v', 't', 'c')]; h.update('|'.join(mats).encode()); base = ''.join(c for c in name.split('.')[0] if c.isalnum() or c == '_'); m['_id'] = f'{base}-{h.hexdigest()[:8]}'; f = f'{OUT}/assets/{m["_id"]}.pkl'
        if not os.path.exists(f): pickle.dump(dict({k: v for k, v in m.items() if k != '_id'}, mats=mats), open(f, 'wb'), 5)
    return m['_id']
def grab(sid):
    SID[0] = sid
    t0 = time.time(); REG.clear(); Rec.all.clear(); acts.Lib.clear(); acts._bake.clear(); dusts = []; mt = []
    D0, M0 = stage.Stage.dust, stage.Stage.motes
    def dust(s, light=None, wind=(.25, .1, 0), seed=0): d = D0(s, light, wind, seed); c = {'day': (1.5, 1.3, 1.05), 'warn': (1.4, 1.15, .9), 'storm': (.62, .68, .78), 'dusk': (1.5, .95, .65), 'gold': (1.8, 1.5, 1.1), 'hive': (1.4, 1.0, .55), 'cave': (.42, .30, .20)}[s.env] if light is None else light; dusts.append((d, c, wind)); return d
    def motes(s, n=260, box=(9, 9, 6), col=None, **k): m = M0(s, n, box, col, **k); mt.append(dict(n=n, box=list(box), col=np.asarray(m.c).mean(0).tolist(), size=float(m.z.mean()))); return m
    stage.Stage.dust, stage.Stage.motes = dust, motes
    try: S, a = render.build(sid, 1920, 1080)
    finally: stage.Stage.dust, stage.Stage.motes = D0, M0
    T = S.T; F = list(range(0, T, 2)); F += [T-1] if F[-1] != T-1 else []; stat = [o for o in bpy.data.objects if o.type == 'MESH' and o.data and o.data.name in REG and len(REG[o.data.name][1]['v'])]; vis = {o.name: [] for o in stat}; lamps = [o for o in bpy.data.objects if o.type == 'LIGHT']; LG = {o.name: [] for o in lamps}; logs = {id(i): [] for i in Rec.all}; W = []
    bg = bpy.context.scene.world.node_tree.nodes['Background'].inputs[1]
    for f in F:
        for x in S.actors: x.update(f)
        if S.extra: S.extra(f)
        for i in Rec.all: logs.setdefault(id(i), []).append(i.cur)
        for o in stat: vis[o.name].append(not o.hide_render)
        for o in lamps: q = o.rotation_quaternion if o.rotation_mode == 'QUATERNION' else o.rotation_euler.to_quaternion(); LG[o.name].append([*o.location, *q, o.data.energy])
        W.append(float(bg.default_value))
    ins = []
    for i in Rec.all:
        L = logs[id(i)]
        if L and L[0] is not None: ins.append(dict(name=i.name, meshes=[asset(n) for n in i.names], idx=np.stack([x[0] for x in L]), pos=np.stack([x[1] for x in L]), rot=np.stack([x[2] for x in L]), scl=np.stack([x[3] for x in L]), tint=L[0][4], show=np.stack([x[5] for x in L]), hidden=bool(i.ob.hide_render)))
    look = {k: v for k, v in S.look.items() if k != 'vol' and not callable(v)}; C, q = S.C
    dd = [dict(d=(d.done().d if not hasattr(d, 'd') else d.d).astype('f4'), light=np.asarray(c, float).tolist(), wind=list(wind)) for d, c, wind in dusts if d.b]
    o = dict(sid=sid, start=a, T=T, frames=F, env=S.env, clock=S.t.astype('f4'), cam=np.c_[C, q].astype('f4'), lens=np.asarray(S.lensv, 'f4'), focus=np.asarray(S.focus, 'f4'), ap=float(S.ap), look=json.loads(json.dumps(look, default=lambda x: np.asarray(x, float).tolist())), vol=S.vol and {k: np.asarray(v, float).tolist() for k, v in S.vol.items() if v is not None}, world=W,
        lights=[dict(type=x.data.type, color=list(x.data.color), size=float(getattr(x.data, 'size', getattr(x.data, 'shadow_soft_size', 0)) or 0), track=np.array(LG[x.name], 'f4')) for x in lamps], sets=[dict(asset=asset(x.data.name), m=np.array(x.matrix_world, 'f4').tolist(), vis=vis[x.name]) for x in stat], ins=ins, dust=dd, motes=mt)
    pickle.dump(o, open(f'{OUT}/shots/{sid}.pkl', 'wb'), 5); tri = lambda k: len(REG[k][1]['t']); st = sum(tri(x.data.name) for x in stat); dyn = sum(np.array([tri(n) for n in i.names])[logs[id(i)][len(F)//2][0]][logs[id(i)][len(F)//2][5]].sum() for i in Rec.all if logs[id(i)] and logs[id(i)][0] is not None)
    print(f'{sid} {S.env}: static {st/1e3:.0f}k tris in {len(stat)}, moving {dyn/1e3:.0f}k tris, {sum(i.N for i in Rec.all)} parts in {len(Rec.all)} groups, {len(lamps)} lamps, {sum(len(d["d"]) for d in dd)} puffs, {os.path.getsize(f"{OUT}/shots/{sid}.pkl")/1e6:.1f}MB raw, {time.time()-t0:.0f}s', flush=True)
if __name__ == '__main__':
    for sid in sorted(common.SHOTS, key=lambda s: (s not in ('S20', 'S29', 'S12', 'S59'), s)) if sys.argv[2] == 'all' else sys.argv[2].split(','):
        try: grab(sid)
        except Exception as e: import traceback; traceback.print_exc(); print('FAILED', sid, flush=True)
