"""Packs captured shots for the browser: meshes into meshopt-compressed GLB bundles (grouped by the shots
that share them), motion into delta-coded binaries, skies and textures into small images.

usage: python pack.py <capture_dir> <dist_dir> <gltfpack_cli.js> [sid,...]"""
import sys, os, json, pickle, gzip, struct, subprocess, glob, collections, hashlib, numpy as np
WEB = os.path.dirname(os.path.abspath(__file__)); IN, OUT, GP = sys.argv[1:4]; only = sys.argv[4].split(',') if len(sys.argv) > 4 else None
for d in ('models', 'motion', 'tex'): os.makedirs(f'{OUT}/{d}', exist_ok=True)
SH = [pickle.load(open(f, 'rb')) for f in sorted(glob.glob(f'{IN}/shots/S??.pkl')) if not only or os.path.basename(f)[:3] in only]

# ------------------------------------------------------------------ meshes -> glb
Q = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], 'f4')     # Blender's Z up -> glTF's Y up
def glb(path, meshes):
    """meshes: {node name: dict(v, n, t, c, uv?, mask?, m, mats)}; colour is stored as sqrt(c/2), mask in alpha"""
    B = bytearray(); acc = []; views = []; mats = []; ms = []; nodes = []
    def put(a, typ, comp, tgt, norm=False, mm=False):
        while len(B) % 4: B.append(0)
        views.append(dict(buffer=0, byteOffset=len(B), byteLength=a.nbytes, target=tgt)); B.extend(a.tobytes()); d = dict(bufferView=len(views)-1, componentType=comp, count=len(a), type=typ)
        if norm: d['normalized'] = True
        if mm: d['min'] = a.min(0).astype(float).tolist(); d['max'] = a.max(0).astype(float).tolist()
        acc.append(d); return len(acc)-1
    for name, m in meshes.items():
        v = (m['v']@Q.T).astype('f4'); nn = m['n']/np.maximum(np.linalg.norm(m['n'], axis=1, keepdims=True), 1e-6); nn = (nn@Q.T).astype('f4'); c = np.sqrt(np.clip(m['c'], 0, 2)/2); al = np.asarray(m['mask'], 'f4')[:, None] if 'mask' in m else np.ones((len(v), 1), 'f4'); c = (np.concatenate([c, np.clip(al, 0, 1)], 1)*255+.5).astype('u1'); prims = []; mi = np.asarray(m.get('m', np.zeros(len(m['t']), 'i4')))
        for u in np.unique(mi):
            t = m['t'][mi == u]; w, inv = np.unique(t, return_inverse=True); mat = m['mats'][int(u) if len(m['mats']) > 1 else 0]
            if mat not in mats: mats.append(mat)
            a = dict(POSITION=put(v[w], 'VEC3', 5126, 34962, mm=True), NORMAL=put(nn[w], 'VEC3', 5126, 34962), COLOR_0=put(c[w], 'VEC4', 5121, 34962, True))
            if 'uv' in m and mat in ('wing', 'grass', 'grassdry', 'leafdry', 'leafgreen'): a['TEXCOORD_0'] = put(np.asarray(m['uv'], 'f4')[w], 'VEC2', 5126, 34962)
            prims.append(dict(attributes=a, indices=put(inv.reshape(-1, 1).astype('u4'), 'SCALAR', 5125, 34963), material=mats.index(mat)))
        ms.append(dict(primitives=prims, name=name)); nodes.append(dict(mesh=len(ms)-1, name=name))
    im = [dict(name=k, doubleSided=True) for k in mats]
    while len(B) % 4: B.append(0)
    j = json.dumps(dict(asset=dict(version='2.0', generator='Bug Life capture'), scene=0, scenes=[dict(nodes=list(range(len(nodes))))], nodes=nodes, meshes=ms, materials=im, accessors=acc, bufferViews=views, buffers=[dict(byteLength=len(B))])).encode(); j += b' '*(-len(j) % 4)
    raw = path+'.raw.glb'; open(raw, 'wb').write(struct.pack('<4sII', b'glTF', 2, 28+len(j)+len(B))+struct.pack('<I4s', len(j), b'JSON')+j+struct.pack('<I4s', len(B), b'BIN\0')+bytes(B))
    subprocess.run(['node', GP, '-i', raw, '-o', path, '-cc', '-kn', '-km', '-kv', '-vp', '14', '-vtf', '-vn', '8'], check=True, stdout=subprocess.DEVNULL); os.remove(raw); return os.path.getsize(path)
use = collections.defaultdict(set)
for s in SH:
    for x in s['sets']: use[x['asset']].add(s['sid'])
    for i in s['ins']: [use[a].add(s['sid']) for a in i['meshes']]
grp = collections.defaultdict(list)
for a, k in use.items(): grp[tuple(sorted(k))].append(a)
# many shots share the same wardrobe: bundle by insect kit first, then by the set of shots
KITS = ('rhex', 'soldier', 'antwork', 'torr', 'termite', 'termwork', 'vex', 'wasp', 'aurelia', 'bee', 'beework'); bun = collections.defaultdict(list)
for k, L in grp.items():
    for a in L: w = a.split('_')[0]; bun[f'{w}-crowd' if w in KITS and '_lo_' not in a and '_hi_' not in a else f'{w}-near' if w in KITS and '_lo_' in a else w if w in KITS else 'set-'+hashlib.md5('|'.join(k).encode()).hexdigest()[:6]].append(a)
where = {}; total = 0
for b, L in sorted(bun.items()):
    f = f'{OUT}/models/{b}.glb'; sig = hashlib.md5('|'.join(sorted(L)).encode()).hexdigest()[:8]; tag = f+'.sig'
    if not (os.path.exists(f) and os.path.exists(tag) and open(tag).read() == sig): glb(f, {a: pickle.load(open(f'{IN}/assets/{a}.pkl', 'rb')) for a in sorted(L)}); open(tag, 'w').write(sig)
    total += os.path.getsize(f)
    for a in L: where[a] = b
print(f'{len(bun)} model bundles, {len(where)} meshes, {total/1e6:.1f} MB', flush=True)

# ------------------------------------------------------------------ motion
def planes(a): return a.view('u1').reshape(-1, 2).T.tobytes()       # low bytes, then high bytes
def delta(a): d = a.astype('i4').copy(); d[1:] -= a[:-1].astype('i4'); return (d & 0xffff).astype('u2')
def motion(s):
    B = bytearray(); I_ = []; T = s['T']
    def put(x): o = len(B); B.extend(x); return o
    for i in s['ins']:
        if i['hidden']: continue
        far = '_far' in i['name']; part = '_near' in i['name'] or any(i['name'].startswith(k+'_') for k in KITS); st = 1 if part and not far else 2; n = len(s['frames']); F = list(range(0, n, st)); F += [n-1] if F[-1] != n-1 else []; P, R, S_, X, V = (i[k][F] for k in ('pos', 'rot', 'scl', 'idx', 'show')); N = P.shape[1]
        if not V.any(): continue
        keep = V.any(0)
        if not keep.all(): P, R, S_, X, V = P[:, keep], R[:, keep], S_[:, keep], X[:, keep], V[:, keep]; N = int(keep.sum())
        for f in range(1, len(F)): h = ~V[f]; P[f][h] = P[f-1][h]; R[f][h] = R[f-1][h]        # freeze what is hidden
        sg = np.where((R[1:]*R[:-1]).sum(-1) < 0, -1, 1); R = np.r_[R[:1], R[1:]*np.cumprod(sg, 0)[..., None]]; lo, hi = P.min((0, 1)), P.max((0, 1)); sp = np.maximum(hi-lo, 1e-5); p = np.round((P-lo)/sp*65535).astype('u2'); q = np.round(np.clip(R/np.maximum(np.linalg.norm(R, axis=-1, keepdims=True), 1e-6), -1, 1)*32767); ks, kp = (16, 1) if st == 1 else (96, 6); q = (np.round(q/ks)*ks).clip(-32767, 32767).astype('i2').astype('u2'); p = (p//kp*kp).astype('u2')      # distant bodies need fewer bits
        d = dict(name=i['name'], mesh=i['meshes'], n=N, f=[int(s['frames'][k]) for k in F], lo=lo.tolist(), sp=sp.tolist()); ps = bool((p == p[:1]).all()); qs = bool((q == q[:1]).all()); d['pos'] = [put(planes(delta(p[:1] if ps else p))), 1 if ps else len(F)]; d['rot'] = [put(planes(delta(q[:1] if qs else q))), 1 if qs else len(F)]
        ss = bool(np.allclose(S_, S_[:1], atol=1e-4)); k = float(max(S_.max(), 1e-6)); d['sk'] = k; z = np.round(S_/k*65535).astype('u2'); d['scl'] = [put(planes(delta(z[:1] if ss else z))), 1 if ss else len(F)]; d['tint'] = put((np.clip(i['tint'][keep]/2, 0, 1)*255+.5).astype('u1').tobytes())
        x = np.where(V, X, 255).astype('u1'); xs = bool((x == x[:1]).all()); d['idx'] = [put((x[:1] if xs else x).tobytes()), 1 if xs else len(F)]; assert len(i['meshes']) < 255; I_.append(d)
    while len(B) % 4: B.append(0)
    D = []
    for d in s['dust']:
        a = d['d']; r = np.random.default_rng(3); cap = 2600
        if len(a) > cap: k = len(a)/cap; a = a[np.sort(r.permutation(len(a))[:cap])].copy(); a[:, 7] *= min(k**.30, 1.9); a[:, 12] = np.minimum(a[:, 12]*k**.35, .75)
        D.append(dict(at=put(a.astype('f2').tobytes()), n=len(a), light=d['light'], wind=d['wind'])); 
        while len(B) % 4: B.append(0)
    cam = np.c_[s['cam'], s['lens'], s['focus'], s['clock']].astype('f4'); L = []
    for l in s['lights']: t = l['track'][::3]; still = np.allclose(t, t[:1], atol=1e-4); L.append(dict(type=l['type'], color=l['color'], size=l['size'], n=1 if still else len(t), at=put((t[:1] if still else t).tobytes())))
    H = dict(sid=s['sid'], start=s['start']/60, T=T, env=s['env'], look=s['look'], vol=s['vol'], ap=s['ap'], cam=put(cam.tobytes()), lights=L, world=s['world'][::3], motes=s['motes'], sets=[dict(a=x['asset'], m=None if np.allclose(x['m'], np.eye(4)) else x['m'], vis=None if all(x['vis']) else ''.join('01'[bool(v)] for v in x['vis'])) for x in s['sets'] if any(x['vis'])], ins=I_, dust=D)
    use = sorted({where[x['a']] for x in H['sets']}|{where[a] for i in I_ for a in i['mesh']}); H['models'] = use; j = json.dumps(H, separators=(',', ':')).encode(); j += b' '*(-(len(j)+4) % 4); z = gzip.compress(struct.pack('<I', len(j))+j+bytes(B), 9, mtime=0); f = f'{OUT}/motion/{s["sid"]}.bin'; open(f, 'wb').write(z); return dict(id=s['sid'], start=s['start']/60, T=T, env=s['env'], models=use, kb=len(z)//1024)
idx = [motion(s) for s in SH]; print('motion', sum(x['kb'] for x in idx)/1024, 'MB', [(x['id'], x['kb']) for x in idx if x['kb'] > 500])
json.dump(dict(shots=idx, size={b: os.path.getsize(f'{OUT}/models/{b}.glb') for b in bun}), open(f'{OUT}/film.json', 'w'), separators=(',', ':'))

# ------------------------------------------------------------------ skies, textures
import cv2
from PIL import Image
TEX = os.environ['BL_TEX']
def rgb(n): return cv2.imread(f'{TEX}/{n}')[..., ::-1]
def save(a, n, size, q=82): Image.fromarray(cv2.resize(a, size, interpolation=cv2.INTER_AREA)).save(f'{OUT}/tex/{n}.webp', quality=q, method=6)
for n, src, hs, sz in (('soil', 'soil.png', 'soil_h.png', 1024), ('crack', 'crack.png', 'crack_h.png', 1024), ('bark', 'bark.png', 'bark_h.png', 1024), ('clay', 'clay.png', 'clay_h.png', 1024), ('wax', 'wax.png', 'wax_h.png', 512), ('moss', 'moss.png', 'moss_h.png', 256)):
    save(rgb(src), n, (sz, sz)); h = cv2.imread(f'{TEX}/{hs}', -1); h = (h if h.ndim == 2 else h[..., 0]).astype('f4')/np.iinfo(h.dtype).max; h = cv2.GaussianBlur(cv2.resize(h, (sz//2, sz//2), interpolation=cv2.INTER_AREA), (0, 0), .8); save(np.repeat((h*255+.5).astype('u1')[..., None], 3, 2), n+'_h', (sz//2, sz//2), 95)
for n in ('grass', 'grass_dry', 'leaf_dry', 'leaf_green', 'wing'): a = rgb(n+'.png'); k = 512/max(a.shape[:2]); save(a, n, (max(32, int(a.shape[1]*k)), max(32, int(a.shape[0]*k))), 84)
sm = np.load(f'{TEX}/smoke.npy'); at = np.concatenate([np.concatenate(sm[:4], 1), np.concatenate(sm[4:], 1)], 0); save(np.repeat(at[..., None], 3, 2), 'smoke', (1024, 512), 70)
def sky(name, src):
    a = cv2.imread(src, -1)[..., ::-1].astype('f4'); H, W = 160, 320; a = cv2.GaussianBlur(a, (0, 0), 1.2); y, x = np.mgrid[0:H, 0:W].astype('f4'); el = (.5-(y+.5)/H)*np.pi; ph = ((x+.5)/W-.5)*2*np.pi; d = np.stack([np.cos(el)*np.cos(ph), np.sin(el), np.cos(el)*np.sin(ph)], -1)      # three.js direction of each texel
    b = np.stack([d[..., 0], -d[..., 2], d[..., 1]], -1); u = (-np.arctan2(b[..., 1], b[..., 0])/(2*np.pi)+.5) % 1; v = .5-np.arcsin(np.clip(b[..., 2], -1, 1))/np.pi; h, w = a.shape[:2]; o = cv2.remap(np.concatenate([a, a[:, :2]], 1), (u*w-.5).astype('f4') % w, (v*h-.5).astype('f4').clip(0, h-1), cv2.INTER_LINEAR)
    o = np.concatenate([np.minimum(o, 60), np.ones((H, W, 1), 'f4')], -1)[::-1]; open(f'{OUT}/tex/{name}.bin', 'wb').write(gzip.compress(o.astype('f2').tobytes(), 9, mtime=0))
for n in ('day', 'storm', 'dusk', 'gold'): sky('sky_'+n, f'{TEX}/sky_{n}.hdr')
g = f'{os.environ["BL_CACHE"]}/sky_garden.hdr'; sky('sky_garden', g if os.path.exists(g) else f'{TEX}/sky_gold.hdr')
print('textures', sum(os.path.getsize(f) for f in glob.glob(f'{OUT}/tex/*'))/1e6, 'MB')
