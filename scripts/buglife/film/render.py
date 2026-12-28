"""render.py <sid[,sid..]> [--step n] [--scale s] [--from f --to f] [--out dir] [--spp n]
Frames are numbered by film time (00000-10799); finished frames are skipped, so a stopped render resumes."""
import sys, os, time, json, argparse; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, cv2, bpy, importlib
from common import SHOTS
import stage
def load():
    for m in ('shots_a', 'shots_b', 'shots_b2', 'shots_c', 'shots_c2'):
        if os.path.exists(f'{os.path.dirname(os.path.abspath(__file__))}/{m}.py'): importlib.import_module(m)
def build(sid, W, H, spp=1, rs=.75): a, b, rate, fn = SHOTS[sid]; T = int(round(b*60))-int(round(a*60)); t = np.arange(T)/60; S = stage.Stage(sid, T, rate(t) if callable(rate) else rate, W, H, spp, rs); S.a = a; np.random.seed(1); fn(S); return S, int(round(a*60))
def facts(S, a):
    """what the sound department needs: story clock, camera path, who is near, and every timed event"""
    from mathx import qmat
    C, q = S.C; R = qmat(q); cast = {}
    for x in S.actors:
        k = getattr(x, 'kit', None); p = x.A['head'][0] if hasattr(x, 'A') and 'head' in x.A else None
        if k and p is not None and np.ndim(p) == 2: cast[k] = np.round(p[::4], 2).tolist()
    return dict(start=a, clock=np.round(S.t[::2], 4).tolist(), cam=np.round(np.c_[C, R[:, :, 0]][::4], 3).tolist(), cast=cast, ev=[[float(e[0])]+[np.asarray(x, float).round(2).tolist() if not isinstance(x, str) else x for x in e[1:]] for e in getattr(S, 'ev', [])])
if __name__ == '__main__':
    A = argparse.ArgumentParser(); A.add_argument('sid'); A.add_argument('--step', type=int, default=1); A.add_argument('--scale', type=float, default=1); A.add_argument('--from', type=int, default=0, dest='f0'); A.add_argument('--to', type=int, default=10**9, dest='f1'); A.add_argument('--out', default=os.environ.get('BL_FRAMES', '/tmp/frames')); A.add_argument('--spp', type=int, default=1); A.add_argument('--rs', type=float, default=.75); A.add_argument('--q', type=int, default=97); A.add_argument('--events', action='store_true'); A.add_argument('--pre', type=int, default=7); A.add_argument('--at', default=''); A.add_argument('--blend', default=''); A = A.parse_args(); load()
    if A.sid == 'list': [print(k, int(round(v[0]*60)), int(round(v[1]*60))-int(round(v[0]*60))) for k, v in sorted(SHOTS.items())]; sys.exit()
    for sid in (sorted(SHOTS) if A.sid == 'all' else A.sid.split(',')):
        W, H = int(1920*A.scale)//8*8, int(1080*A.scale)//8*8; d = f'{A.out}/{sid}'; os.makedirs(d, exist_ok=True); a, b, _, _ = SHOTS[sid]; f00 = int(round(a*60)); T = int(round(b*60))-f00; F = [int(x) for x in A.at.split(',')] if A.at else list(range(A.f0, min(T, A.f1), A.step)); F = [min(f, T-1) for f in F]; todo = [f for f in F if not os.path.exists(f'{d}/{f00+f:05d}.jpg')]
        if not todo: print(sid, 'complete', flush=True); continue
        t0 = time.time(); S, _ = build(sid, W, H, A.spp, A.rs); json.dump(facts(S, a), open(f'{d}/events.json', 'w'), default=float)
        if A.events: print(sid, 'events', len(getattr(S, 'ev', [])), flush=True); continue
        t1 = time.time(); S.begin(); t2 = time.time(); last = None
        if A.blend: bpy.ops.wm.save_as_mainfile(filepath=A.blend)
        for i, f in enumerate(todo):
            im = S.frame(f, first=last is None or f != last+1, pre=A.pre); last = f; p = f'{d}/{f00+f:05d}.jpg'; cv2.imwrite(p+'.t.jpg', im[..., ::-1], [cv2.IMWRITE_JPEG_QUALITY, A.q, cv2.IMWRITE_JPEG_SAMPLING_FACTOR, cv2.IMWRITE_JPEG_SAMPLING_FACTOR_444]); os.replace(p+'.t.jpg', p)
            if i in (0, 9) or i % 60 == 59: print(f'{sid} {f+1}/{T}  {(time.time()-t2)/(i+1):.2f}s/frame', flush=True)
        import resource; print(f'{sid} done: build {t1-t0:.0f}s, begin {t2-t1:.0f}s, {(time.time()-t2)/len(todo):.2f}s/frame, rss {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1e6:.1f}GB', flush=True)
