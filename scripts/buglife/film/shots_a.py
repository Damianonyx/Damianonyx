"""0-55 s: the invasion of the hive, the warning, the Earth Kingdom."""
from common import *
import props
from props import *
from sets import seedpile, stone, scatter, grid, tube, fallen_leaf, add

# =============================================================== the forest and the hive
@shot('S01', 0, 3.2)
def s01(S):                                        # flying with the Swarm toward the hollow tree
    S.light('warn', dens=.50, sky=1.35, exp=1.35); S.g = props.forest(); S.smc = ((90, 0, 0), 330); bl.area((186, 4, 47), (215, 4, 40), 10, 52000, (1, .55, .16)); bl.area((214, 4, 60), (212, 4, 30), 10, 26000, (1, .55, .16)); sets.canopy(S.sund, center=(90, 0), z=120, n=430, spread=210, size=(16, 34), holes=((40, 0, 16), (110, 0, 18), (170, 0, 20))); t = S.t
    path = np.array([(-90, 5, 21), (-30, -3, 17), (30, 3, 14), (88, 5, 17), (140, -4, 21), (192, 2, 39), (225, 4, 45)]); ts = np.cumsum(np.r_[0, np.linalg.norm(np.diff(path, axis=0), axis=1)])/52-1.15
    c = ext(t*.94+.0, path, ts)+np.stack([-7-9*sstep(0, 3.2, t), 2.4*np.sin(t*1.5), 1.6+1.2*np.sin(t*1.9+1)], 1); a = ext(t*.94+.62, path, ts); S.cam(c, a+[0, 0, .6], keys(t, (0, 24), (3.2, 28)), roll=.16*np.sin(t*1.5+1.2), shake=.006, ground=S.g, clear=3, focus=14, ap=.05)
    p = along(S.T, path, ts, 520, 2, (7.5, 5), (-1.9, 1.5)); swarm('wasp', S, p, near=60, seed=1)
    h = ext(t+.30, path, ts)+np.stack([0*t, 1.7+1.1*np.sin(t*2.1), .9+.7*np.sin(t*2.7)], 1); S.add(Hero('wasp', fly_pose('wasp', h, flight_q(h), t, 4, tuck=.8, tilt=.7), lv='hi')); S.motes(240, (26, 26, 18), size=.02); S.ev = [(0, 'swarm')]

@shot('S02', 3.2, 5)
def s02(S):                                        # a bee at work; the light goes out
    S.light('day', dens=.5); S.g = props.forest(True); S.smc = ((60, 0, 0), 300); t = S.t; X0 = np.array([60., -2.]); z0 = float(fo_ground(*X0)); st = [flower(X0[0], X0[1], z0, 15, 3.4, (0, .10), seed=1)]; r = np.random.default_rng(4)
    for i in range(16): a = r.uniform(.2, 2.9); R = r.uniform(7, 34); x, y = X0[0]+R*np.cos(a), X0[1]+R*np.sin(a); st.append(flower(x, y, float(fo_ground(x, y)), r.uniform(9, 19), r.uniform(2.8, 4.2), (r.uniform(0, 6), r.uniform(.0, .3)), seed=i+2, col=[(.95, .92, .86), (.95, .70, .16), (.72, .45, .88)][i % 3]))
    add('stems', join(*[s[0] for s in st]), 'plain'); add('petals', join(*[s[1] for s in st]), 'petal'); add('discs', join(*[s[2] for s in st]), 'plain'); h = z0+15.42; g = lambda x, y: h+0*np.asarray(x)
    S.cam(spline(t, [(62.9, -4.6, h+.75), (62.6, -4.5, h+.85)], [0, 1.8]), spline(t, [(60.1, -1.9, h+.55), (60.1, -1.9, h+.95)], [0, 1.8]), 42, shake=.003, focus=3.7, ap=.06); up = sstep(.72, 1.05, t)
    hero(S, 'bee', (59.95, -2.05, 0), -.72, [(0, 'warm'), (.7, 'warm'), (1.0, 'fear')], g=g, head=np.c_[.15*np.sin(t*5)*(1-up), -.45+.10*np.sin(t*9)*(1-up)+.95*up, 0*t], sc=1.05, seed=.3, plant=True, thp=.05+.18*up, gaze=np.c_[.2*up, .3*up], jaw=.35*up, ant=antenna(t, 1, (.5, .5, .7), 1-.5*up)+np.array([0, .45, -.3])*up[:, None, None], sway=.8)
    b = along(S.T, [(74, 20, h+7), (64, 8, h+4), (52, 5, h+5), (40, 12, h+8)], [-1, .3, 1.6, 3], 9, 3, (4, 2.5), (-1, 1)); swarm('bee', S, b, near=9, seed=2, tuck=.4)
    w = along(S.T, [(-10, -34, h+36), (30, -14, h+20), (66, 4, h+15), (100, 20, h+15), (150, 40, h+30)], [-1.0, .2, 1.0, 1.7, 2.8], 700, 5, (13, 6), (-.75, .85)); swarm('wasp', S, w, near=30, seed=3); bl.area((63.5, -7.5, h+3.5), (60, -2, h+.6), 3, 260, (1, .9, .75)); ramp(S, .55, 1.0, 1., .10, 1., .38); S.motes(240, (8, 8, 6)); S.ev = [(.6, 'shadow')]

BR = (3., 10.4, 3.7)                               # where the wall gives: x, z, radius
def hive_set(S, breach=True, swap=None, mouth=1., fill=1., dens=1., warm=1., **look):
    S.light('hive', mouth, sky=.45, dens=dens, **look); S.smc = ((0, 0, 9), 70); rl = np.random.default_rng(5); nl = 420; add('outside', scatter([sets.fallen_leaf(i % 2, 1., .35, 40+i, 16, 9) for i in range(3)], rl.integers(0, 3, nl), np.c_[rl.uniform(62, 130, nl), rl.normal(0, 30, nl), rl.normal(14, 26, nl)], norm(rl.normal(size=(nl, 4))), rl.uniform(8, 18, nl), rl.uniform(.5, 1.1, (nl, 1))*np.ones(3)), 'leafgreen'); S.g = sets.hive(BR if breach else None)
    if swap is not None:                           # whole wall until `swap`, broken wall after
        A, B = [], [o for o in bl.bpy.data.objects if o.name in ('comb', 'honey', 'caps')]; sets.hive(None, A)
        def f(i):
            for o in A: o.hide_render = bool(S.t[i] >= swap)
            for o in B: o.hide_render = bool(S.t[i] < swap)
        S.extra = f
    bl.area((-6, 0, 17), (-6, 0, 0), 9, 1150*fill, (1, .60, .20)); bl.area((14, 0, 16.5), (14, 0, 0), 7, 700*fill, (1, .66, .26)); bl.area((-20, 0, 3), (-8, 0, 7), 5, 300*fill, (1, .5, .14))
    if breach: bl.area((BR[0], 17, BR[1]+3), (BR[0]-.5, 0, BR[1]-3), 5, 3600*warm, (.74, .88, 1.)); S.look['glows'] = [((BR[0], 12.8, BR[1]+.6), (.60, .78, 1.), .55*warm)]
def combchunks(n=7, seed=0):
    """broken pieces of comb, two-sided, same wax as the walls"""
    r = np.random.default_rng(seed); o = []
    for i in range(n):
        f = lambda u, v: (np.stack([u, v, 0*u], -1), np.tile([1., 0, 0, 0], (len(u), 1))); w = r.uniform(1.0, 2.0); c, h, k, _ = sets.comb(f, 6, 7, r, lambda u, v: (u/w)**2+(v/(w*r.uniform(.7, 1)))**2 > 1, .5, 0); c = join(c, xform(c, qx(np.pi), (0, 0, -1.4))); c['c'] = c['c']*.9; m0 = np.zeros(len(c['t']), 'i4')
        if h: h = {a: h[a] for a in ('v', 'n', 't', 'c', 'ao')}; c = join({a: c[a] for a in h}, h); m0 = np.r_[m0, np.ones(len(h['t']), 'i4')]
        c['m'] = m0; c['v'] = (c['v']/w*.8).astype('f4'); o.append(bl.to_mesh(f'chunk{i}', c, [sets.MAT['wax'](), sets.MAT['honey']()]))
    return o
def honeydrops(n=3): return [ibl(f'hdrop{i}', dict(paint(loft([(-1.3, 1e-3), (-.8, .16), (-.2, .42), (.25, .50), (.62, .36), (.8, 1e-3)], 14), (.90, .40, .03))), 'soft') for i in range(n)]
def bees_work(S, n, seed, near=20): # attendants on the terrace, tending
    r = np.random.default_rng(seed); p = np.array([(-18, -3), (22, -3), (22, 3), (-18, 3)], float); xy, yaw = stream(S.T, p, n, 1.6, 2, seed=seed, closed=True, width=1.6); crowd('beework', S, xy, yaw, near=near, seed=seed, mand=.3)

@shot('S03', 5, 7, rate=lambda t: keys(t, (0, 1), (.55, 1), (.75, .45), (1.3, .45), (1.7, 1), (2, 1)))
def s03(S):                                        # the wall of the hive bursts
    ti = .50; hive_set(S, swap=ti); t = S.t; T = S.T; r = np.random.default_rng(3); on = t >= ti
    S.cam(spline(t, [(-6.5, -5.6, 4.6), (-6.0, -5.4, 4.8), (-5.0, -5.6, 4.6)], [0, .8, t[-1]]), spline(t, [(1.4, 9, 8.2), (2.2, 9, 8.9), (2.6, 8, 8.3)], [0, .6, t[-1]]), 25, shake=.004, jolt=[(ti, .045), (ti+.3, .02)], focus=keys(t, (0, 9), (.6, 15), (t[-1], 12)))
    bees_work(S, 34, 1); g = S.g; ch = combchunks(); n = 190; a = r.uniform(0, 6.28, n); u = np.sqrt(r.random(n))*BR[2]*1.12; P = np.c_[BR[0]+np.cos(a)*u, np.full(n, 11.3)+r.uniform(-.4, .4, n), BR[1]+np.sin(a)*u]; V = np.c_[(P[:, 0]-BR[0])*2.6+r.normal(-2, 2.2, n), -r.uniform(7, 22, n), (P[:, 2]-BR[1])*1.8+r.uniform(0, 7, n)]; S.add(Rocks(ch, P, V, r.uniform(.45, 1.55, n)*np.where(r.random(n) < .22, 1.5, 1), T, g, ti+u*.012, 1, spin=5, bounce=.2)); q = 170; k = r.integers(0, n, q); S.add(Rocks(honeydrops(), P[k]+r.normal(0, .5, (q, 3)), V[k]*r.uniform(.5, 1.2, (q, 1)), r.uniform(.10, .5, q), T, g, ti+.02, 2, bounce=.03))
    pth = lambda s: [(BR[0]+1, 26, BR[1]+4), (BR[0]+.4, 14, BR[1]+1), (BR[0]-1, 6, BR[1]-1.2), (-3+9*s, 0, 8+2*s), (-16+34*s, -2, 9+3*s)]
    for s, m in ((0, 60), (1, 60)): x = along(T, pth(s), np.array([-.55, .0, .28, .55, 1.1])+ti+.16, m, 7+s, (1.5, 1.4), (0, 1.0), .8); swarm('wasp', S, x, near=28, seed=4+s, show=x[..., 1] < 21)
    b = along(T, [(-14, -4, 9), (-4, -1, 7), (6, 2, 9), (14, -3, 11), (24, 0, 12)], [-1, .1, .6, 1.4, 2], 26, 9, (4, 3), (-.8, 1)); swarm('beework', S, b, near=20, seed=6, tuck=.3)
    D = S.dust(); D.burst(ti+.01, P[::7]*[1, .97, 1], 4, 1.5, 5.5, 2., 1.4, (1.0, .72, .34), .5); S.motes(260, (12, 12, 8)); S.ev = [(ti, 'burst'), (ti+.7, 'fall'), (.9, 'swarm')]

@shot('S04', 7, 9.7)
def s04(S):                                        # Vex in the breach
    hive_set(S, warm=1.15); t = S.t; T = S.T; c = np.array([2.4, 7.0, 9.3]); p = c+np.c_[0*t, keys(t, (0, 2.6), (.8, .4), (2.7, -.6)), keys(t, (0, .9), (.8, .15), (2.7, 0))]
    S.cam(spline(t, [(.2, 1.7, 8.0), (.75, 2.4, 8.35), (1.0, 2.9, 8.6)], [0, 1.2, 2.7]), p*[1, 1, 1]+[0, -.3, .12], keys(t, (0, 34), (2.7, 44)), shake=.004, focus=np.linalg.norm(p-[.7, 2.3, 8.3], axis=1)-.5, ap=.055)
    arms = keys(t, (0, 0), (.45, 0), (.9, 1), (2.2, 1), (2.7, .6)); q = ypr(-np.pi/2-.22+.12*np.sin(t*1.1), .30+.10*arms, .05*np.sin(t*1.7)); H = lambda s: p+qrot(q, np.array([.42, s*.62, .02])*1.4)*arms[:, None]+qrot(q, np.array([.25, s*.22, -.30])*1.4)*(1-arms[:, None])
    flyer(S, 'vex', p, q=q, mood=[(0, 'stern'), (.5, 'smug'), (1.4, 'rage'), (2.7, 'smug')], line='vex1', at=7.12, seed=.4, drift=0, head=np.c_[.10*np.sin(t*2.2), -.32+.08*np.sin(t*3), .10*np.sin(t*1.6)], hands=(H(1), H(-1)), gaze=np.c_[0*t+.05, -.05+0*t], gas=np.c_[.05*np.sin(t*2), -.24+.06*np.sin(t*2.4)], glow=1.25)
    r = np.random.default_rng(4)
    for s in (0, 1): x = along(T, [(c[0]+.5, 27, c[2]+4), (c[0]+(-3.2 if s else 3.6), 13, c[2]+2.0), (c[0]+(-6 if s else 7), 5, c[2]+1), (-18 if s else 20, -2, 11)], np.array([-1, -.4, .1, .9]), 60, 11+s, (1.0, 1.2), (-.2, 3.2)); swarm('wasp', S, x, near=26, seed=8+s, show=x[..., 1] < 22)
    n = 60; P = np.c_[r.uniform(-3, 8, n), r.uniform(1.5, 10, n), r.uniform(13, 18, n)]; S.add(Rocks(combchunks(5, 3), P, np.c_[r.normal(0, .6, (n, 2)), np.zeros(n)], r.uniform(.12, .6, n), T, S.g, r.uniform(-1, 2.4, n), 5)); S.motes(300, (7, 7, 5), col=(1.4, 1.2, .9)); D = S.dust(); D.burst(np.linspace(-1, 2, 14), np.c_[r.uniform(-1, 6, 14), np.full(14, 9.5), r.uniform(7, 13, 14)], 3, 1.5, .8, .3, 2.6, (.8, .7, .55), .22); S.ev = [(0, 'hover'), (.6, 'fall')]

@shot('S05', 9.7, 12.6)
def s05(S):                                        # Aurelia commands; the nursery is carried away
    hive_set(S, warm=.5, fill=1.25); t = S.t; T = S.T; g = S.g; bl.area((-4, -7, 6), (-9, 0, 1), 3, 210, (1, .80, .50)); P = np.array([-9., -.4, 0]); S.cam(spline(t, [(-5.2, -2.4, 1.25), (-5.9, -2.2, 1.15), (-6.3, -1.9, 1.2)], [0, 1.4, 2.9]), spline(t, [(-8.9, -.3, .95), (-8.7, -.35, 1.0), (-8.6, -.35, 1.16)], [0, 1.4, 2.9]), 44, shake=.004, jolt=[(.35, .010), (2.2, .012)], focus=3.0, ap=.05)
    turn = keys(t, (0, 1.2), (.40, 1.0), (.75, -.35), (2.9, -.42)); rise = sstep(1.35, 1.75, t); wf = 1.05*np.sin(2*np.pi*(34*t[:, None]+np.arange(4)*.14))*rise[:, None]+.25*rise[:, None]
    hero(S, 'aurelia', P, turn, [(0, 'awe'), (.5, 'stern'), (1.4, 'rage'), (2.9, 'rage')], 'aur1', 9.85, head=np.c_[.25*bump(t, .2, .25)-.05, -.02+.20*rise, 0*t], thp=.16+.22*rise, seed=.2, wing=(wf, 1-rise), gaze=np.c_[0*t, .05+.18*rise], mand=.2)
    lanes = [np.array([(6, 2.6), (-4, 2.9), (-12, 2.4), (-24, .5)], float), np.array([(6, -2.8), (-6, -2.9), (-13, -2.0), (-24, -.4)], float)]; lar = bl.to_mesh('larva', I.larva(I.Q('lo'))['larva'] if isinstance(I.larva(I.Q('lo')), dict) and 'larva' in I.larva(I.Q('lo')) else I.larva(I.Q('lo')))
    for i, L in enumerate(lanes):
        xy, yaw = stream(T, L, 22, 5.4, 1, seed=i, width=.8, gap=1.8); xy = xy; W2 = crowd('beework', S, xy, yaw, near=22, seed=10+i, mand=.35, lids=(1., .9), tilt=-.4); z = g(xy[..., 0], xy[..., 1])+.62; S.add(Prop(f'larvae{i}', lar, np.concatenate([xy+np.stack([np.cos(yaw), np.sin(yaw)], -1)*.62, z[..., None]], -1), qmul(qz(yaw+1.57), qx(.3)), .62))
    b = along(T, [(-16, -5, 1.2), (-12, -3, 2.6), (-3, 0, 5.5), (10, 2, 10), (24, 0, 13)], np.array([1.35, 1.6, 2.1, 2.8, 3.5]), 44, 4, (3.4, 1.6), (-.2, .9)); swarm('bee', S, b, near=30, seed=5, show=t[:, None] > 1.25, tuck=.5); r = np.random.default_rng(6); n = 46
    S.add(Rocks(combchunks(5, 5)+honeydrops(), np.c_[r.uniform(-20, 0, n), r.uniform(-7, 7, n), r.uniform(12, 18, n)], np.zeros((n, 3)), r.uniform(.15, .75, n), T, g, r.uniform(-.6, 2.4, n), 7, bounce=.15)); S.motes(300, (7, 7, 5)); S.ev = [(.3, 'fall'), (1.4, 'wings'), (2.0, 'fall')]

@shot('S06', 12.6, 15)
def s06(S):                                        # the first dogfight, in the falling honey
    hive_set(S, warm=.9, fill=1.1); t = S.t; T = S.T; r = np.random.default_rng(2); pb = np.c_[r.uniform(-19, -6, 80), r.uniform(-6, 6, 80), r.uniform(3, 14, 80)]; pw = np.c_[r.uniform(-3, 15, 90), r.uniform(-6, 6, 90), r.uniform(4, 15, 90)]
    B, W2, dead, hits = dogfight(T, pw, pb, (-7, 0, 0), (9, 0, 1), ((-13, -7, 3), (13, 9, 15)), 3, (12, 12), S.g, kill=.10)
    tg = spline(t, [(-4, 0, 7.5), (1, 1.5, 8.3), (3, 5.5, 9.1), (2.7, 9, 9.6), (2.4, 11, 9.4)], [0, .6, 1.2, 1.8, 2.4]); c = spline(t, [(-15, -3.5, 5.0), (-10, -3.3, 6.0), (-5.6, -4.3, 6.8), (-2.4, -5.3, 7.1), (-.6, -5.7, 6.9)], [0, .6, 1.2, 1.8, 2.4]); S.cam(c, tg, 23, roll=.30*np.sin(t*2.2)*(1-.6*sstep(1.2, 2.2, t)), shake=.007, focus=keys(t, (0, 6), (1.2, 7), (2.4, 9))); key = bl.area((0, 0, 0), (0, 0, 0), 3.2, 780, (1, .80, .50)); fwd = norm(tg-c)
    def lamp(i): key.location = c[i]+np.array([0, 0, 2.6])-fwd[i]*1.5; key.rotation_mode = 'QUATERNION'; key.rotation_quaternion = bl.aim_q(c[i]+fwd[i]*9-np.array(key.location))
    def clear(x, R=3.1): d = x-c[:, None]; l = np.linalg.norm(d, axis=-1, keepdims=True)+1e-6; return x+d/l*R*np.exp(-(l/R)**2*1.2)
    S.extra = lamp; B, W2 = clear(B), clear(W2)
    x = along(T, [(2.9, 27, 13), (2.6, 13, 10.5), (1.8, 4, 9.0), (-1.5, -6, 8.6), (-9, -14, 10)], [-1.2, -.3, .5, 1.3, 2.1], 74, 31, (1.9, 1.7), (-.2, 3.2)); swarm('wasp', S, clear(x), near=34, seed=12, show=x[..., 1] < 22, sting=.6); x = along(T, [(-17, -7, 3), (-8, -5.5, 5), (-1, -1, 7.5), (2, 6, 9), (2.6, 14, 11)], [-.6, .3, 1.1, 1.8, 2.5], 30, 32, (2.6, 1.6), (-.6, 1.5)); swarm('bee', S, clear(x), near=30, seed=13, tuck=.7)
    swarm('wasp', S, B, tumble(flight_q(B), dead[0], 1), near=60, seed=1, sting=.8); swarm('bee', S, W2, tumble(flight_q(W2), dead[1], 2), near=60, seed=2)
    h = c+norm(tg-c)*4.4+np.stack([0*t, .5*np.sin(t*3), .3+.4*np.cos(t*2.6)], 1); S.add(Hero('bee', fly_pose('bee', h, flight_q(h), t, 4, tuck=.8, tilt=.7, mand=.4), lv='hi')); n = 80; S.add(Rocks(combchunks(5, 8)+honeydrops(), np.c_[r.uniform(-14, 22, n), r.uniform(-7, 7, n), r.uniform(11, 18, n)], np.c_[r.normal(0, .5, (n, 2)), np.zeros(n)], r.uniform(.12, .9, n), T, S.g, r.uniform(-1, 2.2, n), 9, bounce=.1))
    D = S.dust(); hh = np.array(hits) if hits else np.zeros((0, 4)); D.burst(hh[:, 0], hh[:, 1:], 5, .4, 1.5, .5, .9, (1.3, .9, .3), .45) if len(hh) else 0; S.motes(320, (12, 12, 9)); S.ev = [(x[0], *x[1:], 'aerial') for x in hits]+[(0, 'dogfight')]

# =============================================================== the ant city
CITY = [(0, 8.5, 6), (16, 7, 7), (5, -9.5, 6.5), (21, -5.5, 7), (-20, 2, 7), (-31.5, 1.6, 4.4), (-45, -4.6, 4.1), (30, 2, 8), (10, 18, 9), (-6, -14, 9), (26, 15, 10)]
def city(S, fill=1.):
    cave(S, 'city', CITY, 1500, amb=1.6, glow=.07); bl.area((8, 0, 19), (8, 0, 0), 12, 1500*fill, (1, .72, .42)); r = np.random.default_rng(8); piles = [seedpile(r, c, R, n, k) for c, R, n, k in (((9, 0, 0), 3.3, 520, 0), ((-4, 14, 0), 4.2, 420, 0), ((22, 15, 0), 4.6, 460, 1), ((29, -13, 0), 4., 380, 2), ((-8, -13, 0), 3.6, 320, 1), ((33, 6, 0), 3.4, 260, 0))]; add('seeds', join(*piles), 'plain'); sets.roots_hang(r, 60, ((-20, -18, 14), (34, 18, 19)), (2, 6))
def ledge_z(k, a): return 4+3.2*(k+0)
@shot('S07', 15, 18.6)
def s07(S):                                        # down the tunnel, out over the city of the ants
    city(S); t = S.t; T = S.T
    S.cam(spline(t, [(-46, -4.6, 2.5), (-38, -2.0, 2.4), (-28.5, 1.8, 3.0), (-18, 1, 5.4), (-10, -4, 9.0), (-5, -7, 11.0)], [0, .75, 1.45, 2.1, 2.9, 3.6]), spline(t, [(-37, -1.2, 1.5), (-27, 2., 1.6), (-14, 0, 2.0), (4, 1, 2.2), (12, 1, 1.6), (13, 1.5, 1.2)], [0, .75, 1.45, 2.1, 2.9, 3.6]), keys(t, (0, 22), (3.6, 25)), roll=.10*np.sin(t*2), shake=.004, focus=keys(t, (0, 8), (2., 14), (3.6, 20)), ground=g0)
    tun = [(-62, 5), (-44, -5), (-30, 2), (-18, 0), (-10, 0)]; seed = [ibl('seed0', paint(loft([(-.42, 1e-3), (-.32, .13), (-.05, .20), (.2, .17), (.42, 1e-3)], 12), (1, 1, 1)), 'wood')]; r = np.random.default_rng(1)
    for i, (pp, n, sp) in enumerate(((tun, 66, 3.2), (tun[::-1], 66, 3.6))): xy, yaw = stream(T, np.array(pp, float)+[0, 1.05*(1 if i else -1)], n, sp, 2, seed=i, width=.95); crowd('antwork', S, xy, yaw, near=36, seed=i+1, mand=.3); carry(S, xy, yaw, seed[0], .5, r)
    for i in range(7): R = 4.5+2.35*i; q = np.array([(9+R*np.cos(a)*1.12, R*np.sin(a)*.86) for a in np.arange(0, 6.28, .4)])[::(1 if i % 2 else -1)]; n = int(R*6.4); xy, yaw = stream(T, q, n, 2.8+.3*(i % 3), 2, seed=20+i, width=1.1, closed=True); crowd('antwork', S, xy, yaw, near=5, seed=30+i, mand=.3); carry(S, xy, yaw, seed[0], .42, r)
    q = ranks(6, 9, 1.7, 1.5, (17.5, -9.5), 2.4); xy, yaw, _, _ = still(T, q, 2.4); drill = np.maximum(np.sin(t[:, None]*5.2+0*q[None, :, 0]), 0)**3; S.add(Walkers('soldier', xy, yaw, 0*yaw, 0*yaw, g0, S.C[0], 20, 40, aim=1., guard=1., thrust=drill*np.ones((1, len(q))), crouch=.3*(1-drill)*np.ones((1, len(q)))))
    S.motes(220, (14, 14, 9)); D = S.dust(); D.burst(np.linspace(-1, 3, 30), np.c_[r.uniform(-14, 26, 30), r.uniform(-14, 14, 30), np.full(30, .4)], 3, 1.6, .5, .3, 3., (.6, .42, .28), .12); S.ev = [(0, 'march'), (2.1, 'reveal')]
def carry(S, xy, yaw, mesh, frac, r, size=1.):
    k = r.random(xy.shape[1]) < frac; p = xy[:, k]+np.stack([np.cos(yaw[:, k]), np.sin(yaw[:, k])], -1)*.60; n = k.sum(); c = np.array([(.46, .30, .14), (.36, .13, .05), (.22, .27, .07), (.52, .38, .18)], float)[r.integers(0, 4, n)]; P = Prop(f'load{len(bl.Instancer.all)}', mesh, np.concatenate([p, np.full(p.shape[:-1]+(1,), .62)], -1), qmul(qz(yaw[:, k]), qy(.35)), r.uniform(.8, 1.5, n)*size); P.t[:, :3] = c; S.add(P)

CMD = [(2.6, 4.6, 5.6), (-5, -4.4, 5.2), (6.4, -3.8, 5.0)]
def command(S, **k):
    cave(S, 'command', CMD, 720, amb=1.5, glow=.05, **k); add('table', xform(map_table(), ypr(0, 0), (3.1, 0, .62)), 'plain'); add('tleg', join(*[xform(dict(stone(i, 24), v=stone(i, 24)['v']*.42), qz(i), (3.1+1.3*np.cos(i*2.1+.6), .7*np.sin(i*2.1+.6), .16)) for i in range(4)]), 'rock'); r = np.random.default_rng(4); sets.roots_hang(r, 26, ((-8, -7, 9), (9, 8, 10.5)), (1.5, 4)); add('stock', seedpile(r, (5.5, 6.2, 0), 2.2, 150, 1), 'plain')
    m = sdf.paint(sdf.sphere(1., 14, 9), (1, 1, 1)); C_ = [(1.9+.35*i, -.45+.4*j, .72) for i in range(2) for j in range(3)]; add('tokens', scatter([m], np.zeros(6, int), C_, np.tile([1., 0, 0, 0], (6, 1)), np.full(6, .055), np.tile(A3(.55, .03, .02), (6, 1))), 'plain')
def guards(S, P, yaw, seed=5, **k): P = np.array(P, float); xy, y, _, _ = still(S.T, P, yaw); return S.add(Walkers('soldier', xy, y, 0*y, 0*y, S.g, S.C[0], 40, seed, aim=0., guard=.3, **k))

@shot('S08', 18.6, 21.6)
def s08(S):                                        # a wounded scout staggers in
    command(S); t = S.t; T = S.T; bl.area((3.5, -4, 3.2), (-1.5, 0, .7), 2.5, 150, (1, .72, .45)); bl.area((-6, 3.5, 3.5), (-1.7, 0, .8), 2, 330, (.5, .7, 1.)); x = keys(t, (0, -8.2), (.55, -4.6), (.95, -2.35), (1.3, -1.75), (3, -1.70)); y = keys(t, (0, -2.7), (.6, -1.4), (1.1, -.35), (1.4, -.25), (3, -.22)); fall = sstep(.78, 1.08, t); P = np.c_[x, y, -.20*fall+.03*np.sin(t*9)*fall]
    S.cam(spline(t, [(2.5, -2.15, 1.45), (2.15, -1.9, 1.20), (1.2, -1.75, .92)], [0, 1.1, 3.0]), spline(t, [(-4.4, -1.4, .75), (-1.7, -.35, .72), (-1.45, -.28, .72)], [0, .95, 3.0]), keys(t, (0, 32), (1.1, 38), (3, 46)), shake=.004, focus=keys(t, (0, 7), (1., 4.2), (3, 3.1)), ap=.05, jolt=[(.95, .006)])
    look_ = keys(t, (0, -.12), (.9, -.45), (1.35, .16), (3, .20)); hero(S, 'antwork', P, keys(t, (0, .42), (1.1, .30), (3, .22)), [(0, 'fear'), (1.0, 'sad'), (1.3, 'fear'), (3, 'fear')], 'sco1', 19.12, sc=.98, seed=.6, head=np.c_[0*t, look_, .14*fall], thp=.10-.10*fall, crouch=.55*fall, roll=.10*fall+.03*np.sin(t*7), drop=('spear', 'shield'), ant=antenna(t, .6, (.62, .45, .9), .8)*np.array([1, 1, 1]), mand=.22, gaze=(.1, .12), arms=False, nod=1.3)
    hero(S, 'rhex', (.55, .35, 0), np.pi+.30-.10*sstep(.8, 1.3, t), 'stern', seed=.1, drop=('spear', 'shield'), hR=np.array([.40, -.30, -.18]), hL=np.array([.40, .30, -.18]), head=np.c_[0*t, -.10-.12*sstep(.8, 1.2, t), 0*t])
    guards(S, [(-2.6, 3.2), (-.6, 4.0), (-4.8, 2.6), (-3.6, -5.0)], [-.9, -1.2, -.6, .8], tilt=.1, lids=(.95, .85)); S.dust().burst(.95, [(-1.6, -.3, .15)], 12, .5, 1.3, .5, 1.4, (.7, .5, .34), .4); S.motes(160, (6, 6, 4)); S.ev = [(.1, 'scurry'), (.95, 'thud')]
@shot('S09', 21.6, 24)
def s09(S):                                        # the General over the bark map
    command(S); t = S.t; bl.area((5.5, -3.4, 3.0), (1.4, 0, .9), 2.0, 125, (1, .70, .42)); bl.area((-1.2, 3.4, 2.6), (1.2, 0, 1.), 1.6, 210, (.55, .72, 1.)); x = keys(t, (0, .35), (.75, .82), (2.4, .86)); lean = sstep(.35, .9, t); S.cam(spline(t, [(4.35, -1.15, 2.35), (4.45, -1.25, 1.95), (4.2, -1.3, 1.50)], [0, .9, 2.4]), spline(t, [(3.0, .05, .62), (2.1, 0, .82), (1.3, 0, 1.0)], [0, .9, 2.4]), 40, shake=.0025, focus=keys(t, (0, 2.5), (1., 3.2), (2.4, 3.2)), ap=.045)
    hr = np.stack([.86+0*t, -.30+.22*np.sin(t*2.1), -.34+.05*np.sin(t*4)*np.exp(-t)], 1); hero(S, 'rhex', np.c_[x, 0*t, 0*t], 0.02, 'stern', 'rhe1', 22.75, seed=.1, drop=('spear', 'shield'), hR=hr, hL=np.array([.80, .34, -.36]), head=np.c_[-.10*sstep(1., 1.3, t), -.36+.24*sstep(.85, 1.2, t), 0*t], gaze=np.c_[0*t, -.18+.16*sstep(.85, 1.2, t)], lean=.16*lean, crouch=.10*lean)
    hero(S, 'antwork', (-1.9, 1.5, -.18), -.35, 'fear', sc=.98, seed=.6, arms=False, drop=('spear', 'shield'), lv='lo', crouch=.4); guards(S, [(-3.8, 3.4), (-4.6, -2.6), (-1.6, -4.4)], [-.6, .4, .9], tilt=.3); S.motes(160, (6, 6, 4)); S.ev = [(.2, 'scratch')]
@shot('S10', 24, 26)
def s10(S):                                        # enough to darken the sky
    command(S); t = S.t; bl.area((2.6, -2.6, 2.4), (-.6, .8, .7), 1.6, 80, (1, .70, .42)); bl.area((-3.4, 3.2, 2.6), (-.8, .8, .8), 1.6, 190, (.5, .68, 1.)); S.cam(spline(t, [(1.55, -.55, .74), (1.30, -.40, .74)], [0, 2.]), (-.62, .80, .64), 56, shake=.003, focus=keys(t, (0, 2.45), (2, 2.15)), ap=.07); up = sstep(.55, 1.2, t)
    hero(S, 'antwork', (-1.05, 1.0, -.16), -.38, [(0, 'sad'), (.5, 'fear'), (2, 'awe')], 'sco2', 24.3, sc=.98, seed=.6, arms=False, drop=('spear', 'shield'), crouch=.42, head=np.c_[0*t, .02+.22*up, .10-.06*up], gaze=np.c_[0*t, .05+.30*up], ant=antenna(t, .6, (.60, .50, .85), .8), nod=.8, roll=.05*np.sin(t*4)*.6)
    guards(S, [(-4.4, 3.2), (-3.4, 4.6), (-5.6, .6)], [-.6, -.9, -.2], tilt=-.3, lids=(1., .9)); S.motes(160, (4, 4, 3)); S.ev = []
@shot('S11', 26, 29.4)
def s11(S):                                        # the decision
    command(S); t = S.t; bl.area((5.2, -3.0, 2.6), (1.4, 0, 1.), 1.8, 110, (1, .70, .42)); bl.area((-1.4, 3.0, 2.6), (1.2, 0, 1.1), 1.6, 260, (.5, .7, 1.)); S.cam(spline(t, [(4.0, -1.3, 1.36), (3.3, -1.02, 1.26)], [0, 3.4]), spline(t, [(1.42, -.02, .97), (1.44, -.02, 1.0)], [0, 3.4]), 52, shake=.0025, focus=keys(t, (0, 2.65), (3.4, 1.95)), ap=.065); tap = bump(t, 2.15, .13)
    hero(S, 'rhex', (.86, 0, 0), -.02-.06*sstep(0, 2, t), [(0, 'stern'), (1.6, 'stern'), (2.6, 'smug'), (3.4, 'smug')], 'rhe2', 26.38, seed=.1, drop=('spear', 'shield'), hR=np.stack([.92+0*t, -.24-.06*sstep(1.6, 2.1, t), -.30+.30*bump(t, 1.85, .2)-.05*tap], 1), hL=np.array([.80, .34, -.36]), head=np.c_[-.12+.10*sstep(1., 1.6, t), -.10+.07*sstep(.2, .6, t)-.10*tap, .05*np.sin(t*1.7)], gaze=np.c_[0*t-.06, -.02+0*t], lean=.12, crouch=.06, glow=1.15)
    guards(S, [(-3.4, 2.4), (-4.2, 4.0), (-4.8, -1.6), (-3.2, -3.4)], [-.5, -.8, .2, .6], tilt=.6); S.motes(180, (5, 5, 4)); S.ev = [(2.15, 'tap')]

@shot('S12', 29.4, 32)
def s12(S):                                        # the armoury
    city(S, .7); t = S.t; T = S.T; r = np.random.default_rng(3); xs = np.arange(6)*2.35-1.5; y0 = -4.2; st = join(*[xform(stone(30+i, 40), qmul(qz(i*1.1), qx(.1)), (x+.92, y0+.02, .10)) for i, x in enumerate(xs)]); st['c'] = st['c']*.55; st['v'] = (st['v']*[1, 1, .8]).astype('f4'); add('grind', st, 'rock'); bl.area((4, -9.5, 5), (4, -4, .6), 5, 620, (1, .66, .36)); bl.area((3, 3, 4), (3, -4, .8), 5, 260, (.6, .75, 1.))
    S.cam(spline(t, [(-1.4, -7.6, 1.15), (6.4, -7.9, 1.25)], [0, 2.6]), spline(t, [(.3, -3.6, .80), (7.0, -3.6, .85)], [0, 2.6]), 30, shake=.003, focus=3.9, ap=.045); B = []
    for i, x in enumerate(xs):
        ph = t*(2.0+.17*i)+i*.37; s = np.sin(ph*2*np.pi); hand = np.stack([.72+.22*s, -.24+0*t, -.12-.03*np.cos(ph*2*np.pi)], 1); hero(S, 'soldier', (x, y0, 0), .02, 'stern', seed=.17*i, sc=1.02, lv='lo', drop=('shield',), hR=hand, qR=ypr(0*t+.12, -.30+0*t), hL=np.stack([1.02+.05*s, .22+0*t, -.18+0*t], 1), head=np.c_[-.1+0*t, -.30+.05*s, 0*t], crouch=.12, lean=.05*s)
        for k in np.arange(0, 2.7, .5/(2.0+.17*i)): B.append((k, (x+1.05, y0-.22, .60), (1.6, -.8, 1.4)))
    S.sparks(B, 9, 1.8, seed=2); q = np.c_[np.arange(7)*2.1-2, np.full(7, -.9)+r.normal(0, .15, 7)]; xy, yaw, _, _ = still(T, q, -np.pi/2); sh = np.maximum(np.sin(t[:, None]*6+np.arange(7)*1.3), 0); S.add(Walkers('soldier', xy, yaw, 0*yaw, 0*yaw, g0, S.C[0], 9, 7, aim=.0, guard=.2+.6*sh, crouch=.2*sh)); xy, yaw = stream(T, [(-8, 1.6), (0, 1.9), (10, 1.5), (20, 2)], 30, 3.2, 2, seed=5, width=1.1); crowd('antwork', S, xy, yaw, near=20, seed=6, mand=.3); carry(S, xy, yaw, bl.to_mesh('bshield', I.build('soldier', 'lo')['shield']), .6, r)
    S.motes(200, (8, 8, 5)); D = S.dust(); D.burst(np.linspace(-.5, 2.4, 16), np.c_[r.uniform(-2, 11, 16), np.full(16, -4.), np.full(16, .4)], 2, .7, .4, .5, 1.8, (.7, .5, .34), .18); S.ev = [(b[0], 'grind') for b in B[::3]]+[(0, 'march')]
@shot('S13', 32, 35)
def s13(S):                                        # the Legion marches out
    city(S, .6); t = S.t; T = S.T; pth = np.array([(4, 1), (-8, .2), (-18, 0), (-30, 2), (-44, -5), (-62, 5)], float); n = 150; xy, yaw = stream(T, pth, n, 3.3, 3, gap=1.55, width=1.05, seed=1); u = np.linspace(0, 1, 900); c = spline(u, pth); L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]; at = lambda s, o=0.: np.stack([np.interp(s, L, c[:, 0]), np.interp(s, L, c[:, 1])], -1)
    lead = 38.; f = lead+3.3*t; xy = xy+0; s = (np.arange(n)//3)*1.55; ln = np.arange(n) % 3; r = np.random.default_rng(3); sp = f[:, None]-1.9-s[None]-ln*.12; x = at(sp); d = at(sp+.3)-x; yaw = np.unwrap(np.arctan2(d[..., 1], d[..., 0]), axis=0); o = (ln-1)*1.12+r.uniform(-.07, .07, n); xy = x+np.stack([-np.sin(yaw)*o, np.cos(yaw)*o], -1)
    a = at(f+6.0-1.4*sstep(0, 3, t)); b = at(f+.1); S.cam(np.c_[a+[0, .75], keys(t, (0, .55), (3, .95))], np.c_[b, keys(t, (0, .95), (3, 1.0))], 27, shake=.006, focus=keys(t, (0, 5.2), (3, 3.8)), ground=g0, jolt=[(i*.5, .0035) for i in range(7)]); bl.area((*at(f[60]+4), 4.2), (*at(f[60]), .8), 3, 260, (1, .62, .34))
    ph = f*np.ones(1)/(.62*.62); R0 = at(f); dr = at(f+.3)-R0; yr = np.unwrap(np.arctan2(dr[:, 1], dr[:, 0])); hero(S, 'rhex', np.c_[R0, 0*t], yr, 'rage', plant=False, phase=ph/1.12, amp=.9, seed=.1, sway=.3, guard=.4, aim=0., head=np.c_[0*t, -.06+.02*np.sin(ph*12.57), 0*t])
    k = S.add(Walkers('soldier', xy, yaw, np.repeat((ph)[:, None], n, 1)+.0, .9*np.ones((T, n)), g0, S.C[0], 70, 2, 1.*np.ones(n), aim=0., guard=.45, tilt=.6)); D = S.dust(); D.trail(xy, g0, .05, size=.7, a=.22, life=1.6, col=(.7, .5, .34)); S.motes(200, (9, 9, 5)); S.ev = [(i*.5, 'step') for i in range(6)]

# =============================================================== the Earth Kingdom
@shot('S14', 35, 39.2)
def s14(S):                                        # the citadel rises over the grass
    g = field(S, 'day', holes=((14, -4, 13), (0, -6, 8), (6, 6, 7))); t = S.t; T = S.T; S.cam(spline(t, [(1.5, -15.5, 1.3), (1.0, -16, 2.4), (-1.0, -17.5, 7.5), (-3.0, -19, 12.5)], [0, 1.0, 2.6, 4.2]), spline(t, [(12, -5, 1.2), (18, -3, 3.4), (26, -1, 7.5), (30, 0, 9.0)], [0, 1.0, 2.6, 4.2]), keys(t, (0, 27), (4.2, 24)), shake=.003, ground=g, clear=.9, focus=keys(t, (0, 6), (1.6, 20), (4.2, 36)))
    for i, (gy, ty) in enumerate(((-10.2, -13), (1.8, 0), (13.8, 13))):
        for j in range(3): xy, yaw = stream(T, [(23, gy), (17, gy+(j-1)*1.2), (9, ty+(j-1)*4), (1+j, ty+(j-1)*6)], 40, 3.3, 2, seed=i*3+j, width=1.2); crowd('termite', S, xy, yaw, near=14, seed=i*3+j, mand=.35)
    q = np.r_[ranks(9, 9, 2.45, 2.15, (6, -7.6), np.pi, .16, 1), ranks(9, 8, 2.45, 2.15, (6, 12.), np.pi, .16, 2)]; q = q[(np.abs(q[:, 1]+0) > 1.5)]; xy, yaw, _, _ = still(T, q, np.pi); S.add(Walkers('termite', xy, yaw, 0*yaw, 0*yaw, g, S.C[0], 60, 5, mand=.3+.25*np.maximum(np.sin(t[:, None]*2+q[None, :, 0]*.8), 0)))
    h = keys(t, (0, 3.2), (1.6, 6.5), (4.2, 9)); xy, yaw = stream(T, [(8, -13.4), (4, -13.0), (-3, -11.6), (-9, -9)], 9, 3.0, 1, seed=8, gap=1.7); S.add(Walkers('termite', xy, yaw, *[a for a in phase_of(xy, 1.15*np.ones(9))], g, S.C[0], 9, 6, 1.15, lv='hi' if S.W > 1200 else 'lo', mand=.4))
    S.dust().trail(q[None]+0, g, 0) if False else None; S.motes(260, (14, 14, 9)); S.ev = [(0, 'march'), (1.2, 'reveal')]
TUN = [(-30, 1.2, 4.2), (-14, -1.4, 4.2), (2, 1.3, 4.3), (18, -.8, 4.2), (32, 1., 4.3)]
def gallery(S, power=520, **k):
    cave(S, 'tunnel', TUN, power, amb=1.3, hang=1.2, glow=.05, **k); e = sdf.paint(sdf.sphere(1., 24, 16), (.5, .36, .24)); w = [xform(dict(e, v=e['v']*[2., 5, 4.5]), qz(0.), (x, 0, 2)) for x in (-41.5, 45.5)]; add('caps', join(*w), 'cave'); r = np.random.default_rng(2); sets.roots_hang(r, 50, ((-34, -3, 4.2), (36, 3, 4.9)), (.8, 2.2))
@shot('S15', 39.2, 41.6)
def s15(S):                                        # engineers undermine the field above
    gallery(S, 620); t = S.t; T = S.T; bl.area((4, -3.2, 3.6), (4, 1.6, .8), 2.2, 180, (1, .64, .36)); S.cam(spline(t, [(-4.4, -2.0, 1.75), (3.6, -1.9, 1.85)], [0, 2.4]), spline(t, [(-1.2, .9, .55), (6.2, 1.2, .65)], [0, 2.4]), 25, shake=.005, focus=4.2, ap=.04, ground=g0); r = np.random.default_rng(5); ms = [bl.to_mesh(f'clod{i}', clod(i)) for i in range(4)]; E = []; P0 = []; V0 = []; T0 = []
    for i in range(9):
        x = -2.4+1.35*i; y = 1.55+.12*np.sin(i*2.); f = 2.3+.3*(i % 3); s = np.sin(2*np.pi*(f*t+i*.31)); dig = np.maximum(s, 0)**1.5; hero(S, 'termwork', (x, y, 0), np.pi/2+.35*np.sin(i*1.7), 'stern', lv='lo', seed=.13*i, sc=.92, mand=.15+.75*np.maximum(-s, 0), pitch=.10+.10*s, head=np.c_[.15*np.sin(t*3+i), .15*dig-.05, 0*t], lean=.12*dig, jaw=.3)
        for k in np.arange(0, 2.5, 1/f): E.append(k); P0 += [(x+r.normal(0, .15), y+.55, r.uniform(.5, 1.1)) for _ in range(6)]; V0 += [(r.normal(0, 1.2), -r.uniform(1.5, 4.5), r.uniform(1., 3.5)) for _ in range(6)]; T0 += [k-(i*.31 % 1)/f+.2/f]*6
    S.add(Rocks(ms, P0, V0, r.uniform(.05, .22, len(P0)), T, g0, np.array(T0), 3, spin=9)); xy, yaw = stream(T, [(16, -.5), (4, .15), (-6, -.1), (-22, .6)], 20, 3.4, 1, gap=1.5, seed=4); xy2 = xy; crowd('termwork', S, xy2, yaw, near=16, seed=3, mand=.4); carry(S, xy2, yaw, ms[0], .8, r, .5); D = S.dust(); D.burst(np.array(T0[::6]), np.array(P0)[::6], 2, .45, 1., .5, 1.3, (.75, .52, .34), .30); S.motes(180, (6, 6, 4)); S.ev = [(e, 'dig') for e in sorted(E)[::3]]
@shot('S16', 41.6, 47)
def s16(S):                                        # Torr on the platform
    field(S, 'day', holes=((0, 0, 14), (25, -3, 9), (12, -4, 7)), grass=1100); g = dais(); t = S.t; T = S.T; bl.area((20.5, -7.5, 13.4), (25, -3.2, 11.), 2.5, 260, (1, .86, .68)); S.cam(spline(t, [(20.4, -7.0, 12.1), (21.2, -6.2, 11.9), (22.2, -5.4, 11.65), (22.55, -5.05, 11.55)], [0, 1.8, 4., 5.4]), spline(t, [(25.1, -3.3, 10.85), (24.8, -3.3, 11.0), (24.6, -3.3, 11.05)], [0, 2.5, 5.4]), keys(t, (0, 33), (5.4, 44)), shake=.0025, focus=keys(t, (0, 4.6), (5.4, 2.25)), ap=.05)
    turn = np.pi+keys(t, (0, .20), (1.3, .10), (2.6, .42), (5.4, .38)); hd = np.c_[keys(t, (0, -.2), (1.2, .0), (2.2, .05), (5.4, .12)), keys(t, (0, -.05), (1.6, .06), (2.3, -.24), (3.6, -.02), (5.4, 0)), .05*np.sin(t*1.4)]; st = bump(t, 3.85, .16); lift = keys(t, (0, 0), (.5, 1), (1.7, 1), (2.2, 0), (5.4, 0))
    hero(S, 'torr', (25.3, -3.25, 0), turn, [(0, 'calm'), (1.5, 'stern'), (2.5, 'smug'), (3.8, 'rage'), (5.4, 'smug')], 'tor1', 42.02, g=g, seed=.5, arms=True, thp=.20+.08*lift, hR=np.stack([.60+.12*lift, -.42+.0*t, -.62+.66*lift], 1), hL=np.stack([.58+0*t, .42+0*t, -.62+.0*t], 1), head=hd, gaze=np.c_[0*t, .02-.16*bump(t, 2.4, .5)], pitch=-.05*st, glow=1.1, sway=1.2, drop=('spear', 'shield'))
    guards_t(S, [(27.6, -1.6), (27.8, -4.6), (26.0, -.9)], [np.pi-.1, np.pi+.1, np.pi-.3], g); S.motes(220, (8, 8, 6)); S.dust().burst(3.9, [(24.6, -3.6, 10.4)], 8, .4, 1.2, .4, 1.4, a=.35); S.ev = [(3.85, 'thud'), (0, 'wind')]

PIT = np.array([-3., -1.]); PR = 7.0
def cracks(center, R, n=9, seed=0):
    """dark fissures that race outward; returns (mesh, reveal radius) segments"""
    r = np.random.default_rng(seed); seg = []
    def walk(p, a, l, w, d):
        while l > 0 and np.hypot(*(p-center)) < R:
            q = p+np.array([np.cos(a), np.sin(a)])*.42; seg.append((p, q, w)); a += r.normal(0, .42); w *= .965; l -= .42; p = q
            if d < 2 and r.random() < .13: walk(p, a+r.choice([-1, 1])*r.uniform(.5, 1.), l*.6, w*.7, d+1)
    for i in range(n): walk(np.array(center, float), 6.283*i/n+r.uniform(-.2, .2), R*1.6, .17, 0)
    return seg
@shot('S17', 47, 50.2)
def s17(S):                                        # the ground begins to give
    g = field(S, 'warn', holes=((-3, -1, 14), (-16, 0, 8))); t = S.t; T = S.T; p0 = ranks(20, 13, 1.65, 1.6, (-21.5, .8), 0, .08, 2); stopd = lambda now, p: 1-sstep(1.75, 2.2, now)*.92; xy, yaw = march(T, p0, None, 3.6, 1.0, 3, dirv=(1, 0), wander=.06, stop=stopd)
    S.cam(spline(t, [(7.0, -6.6, .95), (6.6, -6.6, .80), (5.8, -7.0, 1.2)], [0, 1.6, 3.2]), spline(t, [(-3, -1.2, .95), (-1.8, -2.4, .35), (-3.0, -1.6, .8)], [0, 1.8, 3.2]), 27, shake=.0045, ground=g, clear=.4, jolt=[(1.45, .010), (2.1, .018), (2.7, .026)], focus=keys(t, (0, 9), (1.7, 7.5), (3.2, 8.)))
    al = sstep(1.7, 2.3, t)[:, None]; crowd('soldier', S, xy, yaw, near=90, seed=3, aim=.1*np.ones((1, 1)), guard=.4+.4*al*np.ones((1, len(p0))), head=np.stack([.3*np.sin(t[:, None]*5+np.arange(len(p0)))*al, -.05-.38*al*np.ones((1, len(p0))), 0*al*np.ones((1, len(p0)))], -1), lids=(1., .9), tilt=.2); seg = cracks(PIT, 8.5, 9, 4); d = np.array([np.hypot(*(s[0]-PIT)) for s in seg]); m = grid(np.linspace(0, 1, 5), np.array([-1, -.4, 0, .4, 1.]), lambda u, v: (u, v*.5*(1+.25*np.sin(u*9+v*3)), .012*(1-abs(v)*0)+0*u)); m['c'][:] = A3(.035, .022, .014); me = setmesh('crackseg', m, 'plain'); A = np.array([s[0] for s in seg]); B = np.array([s[1] for s in seg]); e = B-A; n = len(seg); pos = np.c_[A, g(A[:, 0], A[:, 1])+.055]; show = (t[:, None]-1.35)*5.4 > d[None]
    class C:
        ins = bl.Instancer('cracks', [me], n); w = np.array([s[2] for s in seg])
        def update(s, f): s.ins.put(np.zeros(n, int), pos, qz(np.arctan2(e[:, 1], e[:, 0])), np.c_[np.linalg.norm(e, axis=1)*1.12, s.w*2.6*np.clip((t[f]-1.35-d/5.4)*1.6+.15, .15, 1), np.ones(n)], None, show[f])
    S.add(C()); r = np.random.default_rng(1); k = r.integers(0, n, 130); S.add(Rocks([bl.to_mesh(f'clod{i}', clod(i)) for i in range(3)], np.c_[A[k]+r.normal(0, .12, (130, 2)), g(A[k, 0], A[k, 1])+.05], np.c_[r.normal(0, .8, (130, 2)), r.uniform(1.5, 4.5, 130)], r.uniform(.05, .2, 130), T, g, 1.4+d[k]/5.4, 2)); D = S.dust(); D.trail(xy, g, .03); D.burst(1.38+d[::3]/5.4, np.c_[A[::3], g(A[::3, 0], A[::3, 1])+.05], 2, .5, .5, 1.6, 1.4, a=.35); S.motes(200, (10, 10, 6)); S.ev = [(0, 'march'), (1.4, 'crack'), (2.1, 'crack'), (2.7, 'rumble')]
def pit_hole(X_, Y_, Z_):
    d = np.hypot(X_-PIT[0], Y_-PIT[1]); e = PR*(1+.10*np.sin(np.arctan2(Y_-PIT[1], X_-PIT[0])*5)+.06*np.sin(np.arctan2(Y_-PIT[1], X_-PIT[0])*11)); return Z_-(5.6+.6*fbm2(X_*.4, Y_*.4, 3))*sstep(e+.35, e-.7, d)-.35*sstep(e+2.2, e, d)
@shot('S18', 50.2, 53, rate=lambda t: keys(t, (0, 1), (.5, 1), (.8, .55), (1.9, .55), (2.4, 1), (2.8, 1)))
def s18(S):                                        # the field falls in
    g = field(S, 'warn', hole=pit_hole, holes=((-3, -1, 15), (-16, 0, 8)), clear=((PIT[0], PIT[1], PR+1.),), step=.24); t = S.t; T = S.T; M_, C_ = crust(PIT, PR*1.06, 110, 2); n = len(C_); r = np.random.default_rng(3); d = np.linalg.norm(C_-PIT, axis=1); ti = .12+d/PR*.75+r.uniform(-.06, .10, n); z0 = g(C_[:, 0], C_[:, 1]); u = np.maximum(t[:, None]-ti, 0); fall = np.minimum(8.5*u**2+.25*u, 4.9+r.uniform(-.5, .4, n)); ax = norm(np.c_[r.normal(size=(n, 2)), .2*r.normal(size=n)]); an = np.minimum(u*r.uniform(1.2, 3.2, n), r.uniform(.3, 1.3, n)); jit = .03*np.sin(t[:, None]*60+np.arange(n))*np.clip((t[:, None]-ti+.3)*4, 0, 1)*(u <= 0)
    pos = np.stack([np.broadcast_to(C_[:, 0], (T, n)), np.broadcast_to(C_[:, 1], (T, n)), z0-fall+jit+.02], -1); q = qaxis(ax[None], an)
    class Pl:
        ins = bl.Instancer('crust', M_, n)
        def update(s, f): s.ins.put(np.arange(n), pos[f], q[f], np.ones(n))
    S.add(Pl()); S.cam(spline(t, [(-3.5, -13.2, 5.2), (-3.0, -11.6, 6.6), (-2.6, -9.6, 7.4)], [0, 1., t[-1]]), spline(t, [(-3, -1, .6), (-3, -.8, -.8), (-3, -.6, -2.2)], [0, .9, t[-1]]), 24, shake=.006, ground=lambda x, y: bf_ground(x, y), clear=1., jolt=[(.15, .03), (.5, .03), (.95, .03)], focus=12)
    p = ranks(22, 15, 1.35, 1.4, (-7.5, -1), 0, .12, 5); N = len(p); k = cKDTree(C_).query(p)[1]; on = np.linalg.norm(p-PIT, axis=1) < PR*.98; L = np.c_[p-C_[k], np.zeros(N)]; W2 = pos[:, k]+qrot(q[:, k], L[None]); lag = np.maximum(t[:, None]-ti[k]-r.uniform(0, .12, N), 0)*on; ex = np.minimum(4.5*lag**2, fall[:, k])*0; xy = np.where(on[None, :, None], W2[..., :2], p[None]); flee = np.maximum(t[:, None]-.35, 0)*~on; e = norm(p-PIT); xy = xy+e[None]*(flee*3.4*np.exp(-np.maximum(np.linalg.norm(p-PIT, axis=1)-PR, 0)*.35))[..., None]; z = np.where(on[None], W2[..., 2]-g(xy[..., 0], xy[..., 1])+.05, 0); yaw = np.broadcast_to(r.normal(0, .25, N), (T, N))+on*lag*r.normal(0, 1.2, N)+np.where(on, 0, 1)*sstep(.35, .7, t)[:, None]*((np.arctan2(e[:, 1], e[:, 0])+np.pi) % (2*np.pi)-np.pi); ph, am = phase_of(np.where(on[None, :, None], p[None]+(t*3)[:, None, None]*[1, 0], xy), 1.)
    S.add(Walkers('soldier', xy, yaw, ph+r.random(N), np.where(on, np.minimum(lag*6, 1.1), am), g, S.C[0], 130, 4, None, z=z, die=np.clip(lag*1.3-.35, 0, .75), roll=lag*0+np.where(on, np.sin(lag*3+np.arange(N))*.5*np.minimum(lag*2, 1), 0), lids=(1.05, 1.), tilt=-.4, mand=.5))
    j = r.integers(0, n, 260); S.add(Rocks([bl.to_mesh(f'clod{i}', clod(i)) for i in range(4)], np.c_[C_[j]+r.normal(0, .6, (260, 2)), z0[j]-.3], np.c_[r.normal(0, 1.4, (260, 2)), r.uniform(-1, 3.5, 260)], r.uniform(.12, .75, 260), T, lambda x, y: pit_hole(x, y, g(x, y)), ti[j]+.05, 5)); D = S.dust(); D.burst(ti[::2]+.05, np.c_[C_[::2], z0[::2]-.6], 5, 1.5, 2.2, 1.6, 2.4, a=.34); D.burst(ti[::3]+.75, np.c_[C_[::3], z0[::3]-3.5], 4, 2.2, 2.4, 3.4, 2.4, a=.40); S.motes(200, (12, 12, 8)); S.ev = [(.12, 'collapse'), (.6, 'rumble'), (.9, 'collapse')]
@shot('S19', 53, 55)
def s19(S):                                        # eyes in the dust
    S.light('cave', sky=1.2, exp=1.12); add('cave', sets.cave_mesh('hall'), 'cave'); S.g = g0; t = S.t; T = S.T; bl.area((0, 0, 15.2), (0, 0, 0), 5.2, 5200, (1, .84, .62)); bl.area((9, -6, 5), (0, 0, 1), 3, 420, (1, .5, .2)); bl.area((-6.5, -6.5, 3.2), (0, 0, .8), 3, 560, (.72, .82, 1.)); S.look['glows'] = [((0, 0, 15.5), (1, .84, .6), .9)]; r = np.random.default_rng(6); n = 80; P_ = np.c_[r.normal(0, 3.4, (n, 2)), r.uniform(-.1, .1, n)]; P_ = P_[np.hypot(P_[:, 0]+2.2, P_[:, 1]+2.6) > 2.9]; n = len(P_); add('rubble', scatter([xform(stone(40+i, 26), qz(0.)) for i in range(4)], r.integers(0, 4, n), P_, norm(r.normal(size=(n, 4))), r.uniform(.08, .42, n), np.tile(A3(1.35, .95, .62), (n, 1))), 'cave')
    S.cam(spline(t, [(-3.6, -3.4, .8), (-2.6, -3.9, .95)], [0, 2]), spline(t, [(1.2, .8, .9), (1.5, 1.8, 1.1)], [0, 2]), 26, shake=.006, focus=3., ap=.036, ground=g0, jolt=[(.1, .01)]); P = blob(18, (.4, .1), 3.4, 2.8, 1.35, 3); P = P[np.linalg.norm(P-[-3.2, -3.6], axis=1) > 2.2]; N = len(P); up = np.clip((t[:, None]-r.uniform(.1, .8, N))*1.6, 0, 1); a = r.uniform(0, 6.28, N); aim = np.arctan2(P[:, 1]-0, P[:, 0]-0); yaw = a+((aim-a+np.pi) % (2*np.pi)-np.pi)*sstep(.5, 1.2, t)[:, None]; S.add(Walkers('soldier', np.broadcast_to(P, (T, N, 2)), yaw, 0*yaw, 0*yaw, g0, S.C[0], 30, 2, None, lv='hi' if S.W > 1200 else 'lo', die=.8*(1-up), aim=up, guard=up, lids=(1.05, .95), tilt=-.3, roll=0*up))
    d = np.linalg.norm(P-S.C[0][60, :2], axis=1); k = int(np.argmin(d+9*(((P-S.C[0][60, :2])@np.array([.62, .78]))/d < .8))); e = np.r_[P[k]+.86*norm(P[k]), 1.0]; S.focus = np.linalg.norm(e-S.C[0], axis=1)
    for i, (sx, sy, tx, ty) in enumerate(((7, 20, 2.2, 4.0), (7, -20, 3.0, -3.8), (-22, 1.5, -5.2, 1.6), (17, 8, 5.4, 2.0))):
        q = np.array([(sx, sy)], float)+r.normal(0, .8, (9, 2))+np.arange(9)[:, None]*norm(np.array([sx-tx, sy-ty]))*1.1*.5; q = separate(q, 1.3, 9); go = (np.array([(tx, ty)])-q); xy, y2 = march(T, q-norm(np.array([sx-tx, sy-ty]))*(-6.5), np.array([(tx, ty)])+r.normal(0, 1.4, (9, 2)), 5.2, 1.3, 7+i); crowd('termite', S, xy, y2, near=9, seed=i, mand=.65, tilt=.9)
    for i, (x, y) in enumerate(((5.6, 9.6), (6.2, 10.4), (4.6, 10.2))): pass
    D = S.dust(light=(1.1, .9, .65)); D.burst(np.linspace(-1.4, .6, 16), np.c_[r.normal(0, 3, (16, 2)), np.full(16, .6)], 5, 1.7, 1.2, .8, 3., (.6, .45, .3), .34); S.motes(300, (9, 9, 7), col=(1.6, 1.1, .6)); m = [bl.to_mesh(f'clod{i}', clod(i)) for i in range(3)]; S.add(Rocks(m, np.c_[r.normal(0, 2.6, (70, 2)), r.uniform(9, 16, 70)], np.zeros((70, 3)), r.uniform(.06, .32, 70), T, g0, r.uniform(-.8, 1.4, 70), 4)); S.ev = [(0, 'debris'), (.7, 'hiss')]
