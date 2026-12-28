"""Rig solver. solve(layout, pose) turns pose parameters into a world transform for every
exoskeleton part. Everything broadcasts over a leading shape S, so the same code animates one
hero over T frames or N soldiers in one frame. Legs use analytic two-bone IK to world targets."""
import numpy as np
from mathx import *
from insects import RIG, SCALE, KITS

LEGS = ['L1', 'L2', 'L3', 'R1', 'R2', 'R3']
def _b(v, S, tail=()): return np.broadcast_to(np.asarray(v, float), S + tail)

def rest_feet(kit, spread=1.0):
    """neutral foot offsets in the (level) body frame, z measured from ground"""
    L = RIG[KITS[kit][0]]; h = np.array(L['hips']); a = np.array((.62, -.08, -.80)); r = np.array(L['reach'])*np.asarray(spread, float)[..., None]
    x = h[:, 0]+np.sin(a)*r; y = h[:, 1]+np.cos(a)*r; f = lambda s: np.stack([x, s*y, 0*x], -1)
    return np.concatenate([f(1), f(-1)], -2)

def solve(kit, pose, scale=None):
    """pose keys (all optional but pos, rot, feet):
      pos, rot      thorax centre and body orientation (world)
      thp           thorax pitch-up on top of rot          thr thorax roll
      head          yaw, pitch, roll relative to rot       hx  neck push (forward, up)
      gas           yaw, pitch curl per abdomen joint
      feet          (6,3) world toe targets                flat (6,) 1 = foot on ground, 0 = hand
      mand, jaw     opening; lids (upper, lower) 0 closed 1 wide; tilt brow anger; gaze yaw, pitch
      ant           (2,3) left/right: spread, raise, curl
      wing          (flap angle list K, fold 0..1)  -> K ghost copies per wing
      spear, shield (pos, quat)"""
    sp = KITS[kit][0]; L = RIG[sp]; sc = SCALE[kit] if scale is None else scale
    pos = np.asarray(pose['pos'], float); S = pos.shape[:-1]; rot = _b(pose['rot'], S, (4,)); out = {}
    sc = _b(sc, S); s1 = sc[..., None]
    def put(n, p, q): out[n] = (p, _b(q, S, (4,)))
    thp = _b(pose.get('thp', 0.), S); tq = qmul(rot, ypr(0*thp, thp, _b(pose.get('thr', 0.), S))); put('thorax', pos, tq)
    at = lambda q, p, v: p + qrot(q, np.asarray(v, float)*s1)
    for n in ('cuirass',): put(n, pos, tq)
    # head -------------------------------------------------------------
    h = _b(pose.get('head', (0., 0., 0.)), S, (3,)); hx = _b(pose.get('hx', (0., 0.)), S, (2,))
    hp = at(tq, pos, L['neck']) + qrot(rot, np.stack([hx[..., 0], 0*hx[..., 0], hx[..., 1]], -1)*s1)
    hq = qmul(rot, ypr(h[..., 0], h[..., 1], h[..., 2])); put('head', hp, hq)
    for n in ('helm', 'crest', 'crown'): put(n, hp, hq)
    lids = _b(pose.get('lids', (.8, .8)), S, (2,)); tilt = _b(pose.get('tilt', 0.), S); gz = _b(pose.get('gaze', (0., 0.)), S, (2,)); blink = _b(pose.get('blink', 0.), S)
    asym = _b(pose.get('asym', 0.), S)
    for k, s in (('L', 1), ('R', -1)):
        e = np.array(L['eye'])*[1, s, 1]; ep = at(hq, hp, e); base = qmul(hq, ypr(s*L['eyeyaw'], L['eyepitch']))
        conv = np.clip(gz[..., 0]-s*L['eyeyaw']*.55, -.75, .75); put('eye'+k, ep, qmul(base, ypr(conv, gz[..., 1]+0*conv)))
        up = (lids[..., 0]+s*asym*.5)*(1-blink)*L['lidopen'][0]*1.45-.04; lo = lids[..., 1]*(1-.6*blink)*L['lidopen'][1]*1.45-.04
        put('lidU'+k, ep, qmul(base, qmul(qx(s*tilt*.55), qy(-up-gz[..., 1]*.35)))); put('lidL'+k, ep, qmul(base, qmul(qx(-s*tilt*.12), qy(lo-gz[..., 1]*.2))))
        mo = _b(pose.get('mand', .1), S); put('mand'+k, at(hq, hp, np.array(L['mand'])*[1, s, 1]), qmul(hq, qmul(qz(s*(L['mandrest']+mo)), qx(0*mo))))
        an = _b(pose.get('ant', ((.45, .7, .5), (.45, .7, .5))), S, (2, 3))[..., 0 if s > 0 else 1, :]
        q = qmul(hq, ypr(s*an[..., 0], an[..., 1])); p = at(hq, hp, np.array(L['ant'])*[1, s, 1]); put('scape'+k, p, q); ln = L['antL']
        p = at(q, p, (ln[0], 0, 0)); el = .9 if sp in ('ant', 'bee') else .15; q = qmul(q, ypr(s*.10+0*an[..., 0], -el*(1-.75*np.clip(an[..., 1]-.7, 0, 1))-an[..., 2]*.5))
        for j in range(3):
            put(f'fun{j}{k}', p, q); p = at(q, p, (ln[j+1], 0, 0)); q = qmul(q, ypr(s*.05+0*an[..., 0], -an[..., 2]*.42))
    put('jaw', at(hq, hp, L['jaw']), qmul(hq, qy(.10+.50*_b(pose.get('jaw', 0.), S))))
    # abdomen ----------------------------------------------------------
    g = _b(pose.get('gas', (0., 0.)), S, (2,)); q = tq; p = at(tq, pos, L['pet'])
    droop = -.5*thp; q = qmul(q, ypr(g[..., 0]*.6, droop+0*thp))          # pitch>0 lifts the nose, so the tail end is counter-rotated
    if L['petL']: put('petiole', p, q); p = at(q, p, (-L['petL'], 0, 0))
    for j, d in enumerate(L['gst']):
        if j: p = at(q, p, (-d, 0, 0))
        q = qmul(q, ypr(g[..., 0], g[..., 1])); put(f'g{j+1}', p, q)
    out['_tail'] = (at(q, p, (-.20, 0, 0)), q); put('sting', at(q, p, (-.235, 0, 0)), q)
    # legs -------------------------------------------------------------
    feet = _b(pose['feet'], S, (6, 3)); flat = _b(pose.get('flat', 1.), S, (6,)); lc, lf, lt, ls = L['seg']; upv = qrot(rot, Z)
    for i, n in enumerate(LEGS):
        s = 1 if i < 3 else -1; hip = at(tq, pos, np.array(L['hips'][i % 3])*[1, s, 1]); F = feet[..., i, :]; fl = flat[..., i, None]
        d = F-hip; side = qrot(rot, np.array([(.35, 0, -.35)[i % 3], s, 0.])); u = np.sum(d*upv, -1, keepdims=True); hor = norm(d-u*upv+side*.12*s1)
        cd = norm(hor*.75+norm(d)*.45-upv*.10); C = hip+cd*lc*s1
        tdir = norm(np.where(fl > .5, hor*.86-upv*.50, norm(d)*.75+upv*.12)); An = F-tdir*ls*s1*.92
        v = An-C; D = np.linalg.norm(v, axis=-1, keepdims=True); mx = (lf+lt)*s1*.985; dd = np.clip(D, .12*s1, mx); vn = v/np.maximum(D, 1e-6); An = C+vn*dd
        pole = norm(np.where(fl > .5, upv+hor*.18, pose.get('elbow', 1.)*(side*.85-upv*.35)-vn*0)); pp = norm(pole-np.sum(pole*vn, -1, keepdims=True)*vn)
        a = (dd**2+(lf*s1)**2-(lt*s1)**2)/(2*dd); hh = np.sqrt(np.maximum((lf*s1)**2-a*a, 0)); K = C+vn*a+pp*hh
        put('coxa'+n, hip, look(cd, upv)); put('femur'+n, C, look(K-C, pp)); put('tibia'+n, K, look(An-K, pp)); put('tarsus'+n, An, look(tdir, upv))
        if i in (2, 5) and sp == 'bee': tq2 = look(An-K, pp); put('pollen'+('L' if s > 0 else 'R'), K+qrot(tq2, np.array([.16, 0, .03])*s1), tq2)
    # wings: K ghosts per wing give a real shutter smear --------------
    if L['wing']:
        fl, fold = pose.get('wing', (np.zeros(S+(1,)), 1.)); fl = np.asarray(fl, float); fold = _b(fold, S); K = fl.shape[-1]
        for wi, (nm, w) in enumerate((('wingF', L['wing'][0]), ('wingH', L['wing'][1]))):
            for k, s in (('L', 1), ('R', -1)):
                p = at(tq, pos, np.array(w)*[1, s, 1])
                for j in range(K):
                    a = fl[..., j]*(1-fold); feather = .55*np.cos(np.arcsin(np.clip(fl[..., j]/1.15, -1, 1)))*(1-fold)
                    sw = (.10+wi*.42)*(1-fold)+(1.28+.10*wi)*fold
                    put(f'{nm}{k}{j}', p, qmul(tq, qmul(qz(s*sw), qmul(qx(s*(a+.10*fold-.18*wi*(1-fold))), qy(feather*.4+.12*fold)))))
    # plates that ride on the body --------------------------------------
    for k, s in (('L', 1), ('R', -1)):
        put('pauld'+k, at(tq, pos, (.15, s*.165, .055) if sp != 'wasp' else (.13, s*.17, .10)), qmul(tq, qx(-s*.10)))
    cs = _b(pose.get('cape', (0., 0.)), S, (2,)); put('cape', at(tq, pos, (.02, 0, .185)), qmul(tq, ypr(cs[..., 0], cs[..., 1]-.55*thp)))
    for w in ('spear', 'shield', 'larva', 'banner'):
        if w in pose: out[w] = tuple(np.asarray(a, float) for a in pose[w])
    return out

# mesh that each solved part draws ------------------------------------
def part_mesh(name):
    for p in ('coxa', 'femur', 'tibia', 'tarsus', 'scape', 'eye', 'lidU', 'lidL', 'pollen'):
        if name.startswith(p): return p
    if name.startswith('fun'): return 'fun'
    if name.startswith('wing'): return name[:-1]
    return name

# ---------------------------------------------------------------- walking
def gait(kit, phase, amp, heading_q, body_xy, ground, spread=1.0, duty=.62, lift=.16, stride=.62, arms=False, scale=None, turn=0.0):
    """tripod gait: phase in cycles; feet stay planted because stance motion cancels body travel.
    ground(x, y) -> z. returns feet (S,6,3)"""
    sc = np.asarray(SCALE[kit] if scale is None else scale, float); S = np.shape(phase); rf = rest_feet(kit, spread); off = np.array([0, .5, 0, .5, 0, .5]) if not arms else np.array([0, .0, .5, 0, .5, .0])
    ph = (np.asarray(phase)[..., None]+off) % 1; st = ph < duty; u = np.where(st, ph/duty, (ph-duty)/(1-duty)); amp = _b(amp, S)[..., None]
    x = np.where(st, .5-u, -.5+sstep(0, 1, u))*stride*duty*amp*_b(sc, S)[..., None]
    z = np.where(st, 0, np.sin(np.pi*u)**.8*lift)*np.minimum(amp*1.4, 1)*_b(sc, S)[..., None]
    loc = np.broadcast_to(rf, S+(6, 3))*_b(sc, S)[..., None, None]; loc = loc+np.stack([x, 0*x, 0*x], -1)
    w = qrot(_b(heading_q, S, (4,))[..., None, :], loc)+np.concatenate([_b(body_xy, S, (2,)), np.zeros(S+(1,))], -1)[..., None, :]
    w[..., 2] = ground(w[..., 0], w[..., 1])+z; return w

def plant(kit, pos, yaw, ground, dt=None, spread=1.0, arms=False, thr=.20, tstep=.14, lift=.15, scale=None):
    """foot planting for hero motion: feet hold their world spot and step only when they must.
    pos (T,3), yaw (T,) -> feet (T,6,3)"""
    sc = SCALE[kit] if scale is None else scale; T = len(pos); rf = rest_feet(kit, spread)*sc; q = qz(yaw)
    home = qrot(q[:, None], rf[None])+pos[:, None]*[1, 1, 0]; home[..., 2] = ground(home[..., 0], home[..., 1])
    import acts; DTs = np.broadcast_to(acts.CLK.dt if dt is None else dt, (T,)); vel = np.gradient(home, np.cumsum(DTs), axis=0); F = np.empty((T, 6, 3)); cur = home[0].copy(); sw = np.full(6, -1.); a = cur.copy(); b = cur.copy(); grp = [0, 1, 0, 1, 0, 1]; thr = thr*sc
    for t in range(T):
        dt = DTs[t]; sp = np.linalg.norm(vel[t].mean(0)[:2]); ts = np.clip(tstep*min(1, .9/max(sp/sc, .9))**.8, .055, .2); active = {grp[i] for i in range(6) if sw[i] >= 0}
        need = np.linalg.norm((home[t]-cur)[:, :2], axis=1)
        for g in sorted((0, 1), key=lambda g: -max(need[i] for i in range(6) if grp[i] == g)):
            if (not active or active == {g}) and max(need[i] for i in range(6) if grp[i] == g) > thr:
                for i in range(6):
                    if grp[i] == g and sw[i] < 0 and need[i] > thr*.35: sw[i] = 0; a[i] = cur[i]; active.add(g)
        for i in range(6):
            if sw[i] >= 0:
                sw[i] += dt/ts; k = min(int(t+ts*(1-min(sw[i], 1))/dt), T-1); tgt = home[k, i]+vel[k, i]*ts*.55; tgt[2] = ground(tgt[0], tgt[1]); b[i] = tgt; u = min(sw[i], 1); e = u*u*(3-2*u)
                cur[i] = a[i]*(1-e)+b[i]*e; cur[i, 2] += np.sin(np.pi*u)*lift*sc*min(1, .5+need[i])
                if sw[i] >= 1: sw[i] = -1; cur[i] = b[i]
        F[t] = cur
    return F
