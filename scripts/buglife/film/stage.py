"""A shot on the stage: lighting set-ups, camera, actors, effects; renders frame by frame and resumes."""
import os, time, numpy as np, bpy, cv2
import bl, sets, acts
from acts import *
from post import Post
from mathx import *
TEX = bl.TEX
S_DAY = norm(np.array([.62, .38, -.62])); S_STORM = norm(np.array([.45, .40, -.80])); S_DUSK = norm(np.array([.88, .20, -.37])); S_GOLD = norm(np.array([.74, .36, -.50])); S_HIVE = norm(np.array([-.93, .12, -.30]))
LIGHT = {  # sky, strength, rot, sun dir, energy, colour, angle | vol density, colour (sun), ambient | grade
 'day':   dict(sky='sky_day', k=.80, d=S_DAY, e=5.5, c=(1, .86, .66), vol=(.0042, (9.0, 6.6, 4.0), (.34, .38, .36)), look=dict(exp=1.0, tint=(1.02, 1., .96), sat=1.14)),
 'warn':  dict(sky='sky_day', k=.62, d=S_DAY, e=4.6, c=(1, .80, .56), vol=(.0055, (8.0, 5.6, 3.2), (.30, .30, .27)), look=dict(exp=1.0, tint=(1.04, 1., .92), sat=1.10)),
 'storm': dict(sky='sky_storm', k=.95, d=S_STORM, e=1.25, c=(.80, .88, 1.), vol=(.0060, (1.6, 1.8, 2.1), (.36, .42, .50)), look=dict(exp=1.18, tint=(.95, 1., 1.07), sat=.98, con=1.16)),
 'dusk':  dict(sky='sky_dusk', k=1.10, d=S_DUSK, e=5.6, c=(1, .66, .40), vol=(.0055, (9.0, 5.2, 2.6), (.30, .30, .37)), look=dict(exp=1.10, tint=(.99, 1., 1.04), sat=1.04, con=1.13)),
 'gold':  dict(sky='sky_gold', k=.90, d=S_GOLD, e=6.2, c=(1, .80, .52), vol=(.0050, (11., 7.6, 4.0), (.40, .37, .30)), look=dict(exp=1.02, tint=(1.04, 1., .93), sat=1.14)),
 'hive':  dict(sky='sky_gold', k=.45, d=S_HIVE, e=3.6, c=(1, .82, .52), vol=(.0065, (8., 5.0, 1.9), (.46, .27, .08)), look=dict(exp=1.0, tint=(1.03, 1., .92), sat=1.12)),
 'cave':  dict(sky=None, col=(.10, .12, .17), k=.45, d=None, e=0, c=(1, 1, 1), vol=None, look=dict(exp=1.12, tint=(.98, 1., 1.04), sat=1.0, con=1.12)),
}
class Stage:
    def __init__(s, sid, T, rate=1.0, W=1920, H=1080, spp=1, rs=.75):
        bl.reset(); Lib.clear(); s.sid, s.T, s.W, s.H, s.spp = sid, T, W, H, spp; s.t = clock(T, rate); s.sc = bl.cycles(spp, res=(round(W*rs), round(H*rs))); s.actors = []; s.fx = []; s.look = {}; s.camo = bl.camera(35); s.sm = None; s.sund = None; s.C = None; s.extra = None; s.post = None; s.prev = None; s.lensv = None; s.smc = ((0, 0, 0), 170); s.ap = .03; s.light1 = (1, 1, 1); s.g = 0.; s.over = None
    def add(s, *a): s.actors += a; return a[0]
    def light(s, name, e=1., sky=1., dens=1., **look):
        L = LIGHT[name]; s.env = name
        if L['sky']: bl.world(f"{TEX}/{L['sky']}.hdr", L['k']*sky)
        else: bl.world(color=L['col'], strength=L['k']*sky)
        if L['d'] is not None: s.sund = L['d']; s.sun = bl.sun(L['d'], L['e']*e, L['c'])
        s.look = dict(L['look']); s.look.update(look); s.vol = None if L['vol'] is None else dict(sun=L['d'], dens=L['vol'][0]*dens, col=np.array(L['vol'][1])*min(e, 1.5)*.12, amb=np.array(L['vol'][2]), hfall=.030); return s
    def lamps(s, P, power=900, col=(1, .60, .27), r=.34, hang=2.2, glow=.05):
        P = np.asarray(P, float); sets.lamps(P, r, hang=hang)
        for p in P: bl.point(p+[0, 0, -.6], power, col, .4)
        s.look['glows'] = [(p, (1, .42, .10), glow) for p in P]; return s
    def cam(s, pos, tgt, lens=35, roll=0., shake=.0025, freq=1.6, focus=None, ap=None, jolt=None, ground=None, clear=.35, seed=0):
        """pos/tgt (T,3); hand-held shake in radians; jolt = [(time, amount)] for impacts"""
        T = s.T; p = np.broadcast_to(np.asarray(pos, float), (T, 3)).copy(); g = np.broadcast_to(np.asarray(tgt, float), (T, 3)); rt = np.arange(T)*DT
        if ground is not None: p[:, 2] = np.maximum(p[:, 2], ground(p[:, 0], p[:, 1])+clear)
        d = g-p; f = norm(d); r = norm(np.cross(f, [0, 0, 1.])); u = np.cross(r, f); q = qfrom_mat(np.stack([r, u, -f], -1)); sh = np.broadcast_to(np.asarray(shake, float), (T,)).copy()
        for t0, a in jolt or (): sh = sh+a*np.where(s.t >= t0, np.exp(-(s.t-t0)*5), 0)
        n = lambda k: fbm1(rt*freq+seed*13.7, k, 3)+(0 if not jolt else .8*noise1(rt*11, k+40)*np.minimum(1, (sh/.01)))
        e = qmul(qy(n(1)*sh), qmul(qx(n(2)*sh), qz(n(3)*sh*.8+np.asarray(roll)*1.))); q = qmul(q, e); s.C = (p, q); s.lensv = np.broadcast_to(np.asarray(lens, float), (T,)); s.focus = np.linalg.norm(d, axis=1) if focus is None else np.broadcast_to(np.asarray(focus, float), (T,)); s.ap = s.ap if ap is None else ap; acts.CLK.keep = p; return p
    def dust(s, light=None, wind=(.25, .1, 0), seed=0):
        d = Dust(seed); c = {'day': (1.5, 1.3, 1.05), 'warn': (1.4, 1.15, .9), 'storm': (.62, .68, .78), 'dusk': (1.5, .95, .65), 'gold': (1.8, 1.5, 1.1), 'hive': (1.4, 1.0, .55), 'cave': (.42, .30, .20)}[s.env] if light is None else light; s.fx.append(lambda f, P, img: d.draw(s.t[f], P, img, np.asarray(c), wind)); return d
    def motes(s, n=260, box=(9, 9, 6), col=None, **k):
        c = {'day': (1.5, 1.2, .8), 'warn': (1.4, 1.05, .65), 'storm': (.35, .4, .5), 'dusk': (1.9, .95, .4), 'gold': (2.4, 1.7, .9), 'hive': (2.0, 1.25, .4), 'cave': (.9, .5, .2)}[s.env] if col is None else col; m = Motes(n, box, c, **k); s.fx.append(lambda f, P, img: m.draw(s.t[f], P, img, s.C[0][f])); return m
    def sparks(s, *a, **k): x = Sparks(*a, **k); s.fx.append(lambda f, P, img: x.draw(s.t[f], P, img)); return x
    # ------------------------------------------------------------ rendering
    def shadowmap(s, n=1400):
        if s.sund is None: return None
        r = s.sc.render; old = (r.resolution_x, r.resolution_y, s.sc.cycles.samples, s.sc.camera); cd = bpy.data.cameras.new('smap'); cd.type = 'ORTHO'; c0, size = s.smc; cd.ortho_scale = size; cd.clip_end = 5000; o = bl.obj('smap', cd); d = norm(np.asarray(s.sund, float)); q = bl.aim_q(d); S0 = np.asarray(c0, float)-d*600; o.location = S0; o.rotation_mode = 'QUATERNION'; o.rotation_quaternion = q; s.sc.camera = o; r.resolution_x = r.resolution_y = n; s.sc.cycles.samples = 1; fast = s.sc.cycles.use_fast_gi
        p = f'/dev/shm/sm_{os.getpid()}.exr'; r.filepath = p; bpy.ops.render.render(write_still=True); from post import read_exr; Z_ = read_exr(p)[1]; os.remove(p); r.resolution_x, r.resolution_y, s.sc.cycles.samples, s.sc.camera = old; M_ = qmat(q); s.sm = dict(map=Z_.astype('f4'), L=np.stack([M_[:, 0], -M_[:, 1], d]).astype('f4'), S0=S0.astype('f4'), size=float(size)); return s.sm
    def begin(s):
        s.post = Post(s.W, s.H, TEX)
        for a in s.actors: a.update(0)
        if s.vol: 
            for i in bl.Instancer.all: i.ob.hide_render = True
            s.shadowmap()
            for i in bl.Instancer.all: i.ob.hide_render = False
            s.look['vol'] = dict(s.vol, sm=s.sm)
    def shoot(s, f, k, cut, lk):
        """one jittered render of frame f, absorbed into the temporal history"""
        c = s.camo; r = s.sc.render; p = f'/dev/shm/{s.sid}_{os.getpid()}.exr'; r.filepath = p; j = [((k*g) % 1.)-.5 for g in (.754877666, .569840291)]; c.data.shift_x = j[0]/r.resolution_x; c.data.shift_y = -j[1]/r.resolution_x
        s.sc.cycles.samples = s.spp; s.sc.cycles.seed = k; s.sc.update_tag(); bpy.ops.render.render(write_still=True); s.post.absorb(p, (s.C[0][f], s.C[1][f]), s.lensv[f]/36*s.W, bl.Instancer.all, j, cut, lk, lambda P, x: [e(f, P, x) for e in s.fx]); os.remove(p)
    def frame(s, f, first=False, pre=7):
        for a in s.actors: a.update(f)
        if s.extra: s.extra(f)
        loc, q = s.C[0][f], s.C[1][f]; c = s.camo; c.location = loc; c.rotation_quaternion = q; c.data.lens = s.lensv[f]; lk = dict(s.look); lk['dof'] = (float(s.focus[f]), s.ap)
        for k, v in lk.items():
            if callable(v): lk[k] = v(f)
        if first:                                  # a cut starts from an already converged picture
            for a in bl.Instancer.all: a.prev = a.cur
            for i in range(pre): s.shoot(f, f*31+i+1, i == 0, lk)
        else: s.shoot(f, f, False, lk)
        im = s.post.finish(bl.Instancer.all, lk, lambda P, x: [e(f, P, x) for e in s.fx], f, first); return im if s.over is None else s.over(f, im)
