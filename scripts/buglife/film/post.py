"""Frame finishing, all in linear light: temporal accumulation along exact per-part motion,
shadowed volumetric light, soft dust, motion blur, bloom, grade."""
import numpy as np, struct, cv2
from numba import njit, prange
from mathx import qmat, qconj, qrot

def read_exr(path):
    b = open(path, 'rb').read(); p = 8; ch = []
    while b[p] != 0:
        e = b.index(0, p); name = b[p:e].decode(); p = e+1; e = b.index(0, p); p = e+1; sz = struct.unpack('<i', b[p:p+4])[0]; p += 4; d = b[p:p+sz]; p += sz
        if name == 'channels':
            q = 0
            while d[q] != 0: e = d.index(0, q); ch.append((d[q:e].decode(), struct.unpack('<i', d[e+1:e+5])[0])); q = e+17
        elif name == 'dataWindow': x0, y0, x1, y1 = struct.unpack('<4i', d); W, H = x1-x0+1, y1-y0+1
        elif name == 'compression': assert d[0] == 0, 'expected uncompressed EXR'
    p += 1+8*H; bpp = [2 if t == 1 else 4 for _, t in ch]; row = 8+W*sum(bpp); a = np.frombuffer(b, 'u1', row*H, p).reshape(H, row); out = {}; o = 8
    for (cn, t), n in zip(ch, bpp):
        k = cn.split('.', 1)[1] if '.' in cn else cn
        if not k.startswith('Noisy'): out[k] = np.ascontiguousarray(a[:, o:o+W*n]).view({0: 'u4', 1: 'f2', 2: 'f4'}[t]).astype('f4')
        o += W*n
    return np.stack([out['Combined.'+c] for c in 'RGB'], -1), out['Depth.Z'], out['pid.X'], out['phash.X']

@njit(parallel=True, fastmath=True, cache=True)
def motion(Z, pid, ph, cam, pcam, A, B, has, H_, W_, fx, vel):
    """vel = previous-frame pixel position of what this pixel shows. cam: 3x4 camera->world rows (right, up, back | origin)"""
    for y in prange(H_):
        for x in range(W_):
            z = Z[y, x]; far = z > 5e5
            if far: z = 5e5
            dx = (x+.5-W_*.5)/fx; dy = -(y+.5-H_*.5)/fx
            wx = cam[0,3]+z*(cam[0,0]*dx+cam[0,1]*dy-cam[0,2]); wy = cam[1,3]+z*(cam[1,0]*dx+cam[1,1]*dy-cam[1,2]); wz = cam[2,3]+z*(cam[2,0]*dx+cam[2,1]*dy-cam[2,2]); tag = 0.
            i = int(pid[y, x]+.5)
            if i > 0:
                if i < has.shape[0] and has[i] > 0 and abs(pid[y, x]-i) < .02 and abs(ph[y, x]-A[i, 12]) < .004:
                    lx = wx-A[i,9]; ly = wy-A[i,10]; lz = wz-A[i,11]           # world -> part (now) -> world (then)
                    a = A[i,0]*lx+A[i,3]*ly+A[i,6]*lz; b = A[i,1]*lx+A[i,4]*ly+A[i,7]*lz; c = A[i,2]*lx+A[i,5]*ly+A[i,8]*lz
                    wx = B[i,0]*a+B[i,1]*b+B[i,2]*c+B[i,9]; wy = B[i,3]*a+B[i,4]*b+B[i,5]*c+B[i,10]; wz = B[i,6]*a+B[i,7]*b+B[i,8]*c+B[i,11]; tag = 1.
                else: tag = -1.
            qx = wx-pcam[0,3]; qy = wy-pcam[1,3]; qz = wz-pcam[2,3]
            cx = pcam[0,0]*qx+pcam[1,0]*qy+pcam[2,0]*qz; cy = pcam[0,1]*qx+pcam[1,1]*qy+pcam[2,1]*qz; cz = -(pcam[0,2]*qx+pcam[1,2]*qy+pcam[2,2]*qz)
            if cz < 1e-3: vel[y, x, 0] = -9999.; vel[y, x, 1] = -9999.
            else: vel[y, x, 0] = cx/cz*pcam[3,0]+W_*.5; vel[y, x, 1] = -cy/cz*pcam[3,0]+H_*.5
            vel[y, x, 2] = tag

@njit(parallel=True, fastmath=True, cache=True)
def resolve(cur, hist, hlen, vel, out, olen, maxn):
    """blend reprojected history; clamp it to the local colour range so nothing ghosts"""
    H, W, _ = cur.shape
    for y in prange(H):
        for x in range(W):
            u = vel[y, x, 0]-.5; v = vel[y, x, 1]-.5; n = 0.
            if u >= 0 and v >= 0 and u < W-1 and v < H-1:
                i = int(u); j = int(v); f = u-i; g = v-j; w0 = (1-f)*(1-g); w1 = f*(1-g); w2 = (1-f)*g; w3 = f*g
                n = min(min(hlen[j, i], hlen[j, i+1]), min(hlen[j+1, i], hlen[j+1, i+1]))
                if vel[y, x, 2] < 0: n = min(n, 1.)
            if n < .5:
                for c in range(3): out[y, x, c] = cur[y, x, c]
                olen[y, x] = 1.; continue
            y0 = max(y-1, 0); y1 = min(y+2, H); x0 = max(x-1, 0); x1 = min(x+2, W); m = 0.; clip = 0.; hv = np.zeros(3, np.float32)
            for c in range(3):
                s = 0.; s2 = 0.; k = 0
                for yy in range(y0, y1):
                    for xx in range(x0, x1): q = cur[yy, xx, c]; s += q; s2 += q*q; k += 1
                mu = s/k; sd = np.sqrt(max(s2/k-mu*mu, 0.)); h = hist[j, i, c]*w0+hist[j, i+1, c]*w1+hist[j+1, i, c]*w2+hist[j+1, i+1, c]*w3
                r = 1.6*sd+.055*mu+.002; lo = mu-r; hi = mu+r; hc = min(max(h, lo), hi); clip += abs(hc-h)/(mu+.02); hv[c] = hc
            n = min(n+1., maxn); n = max(1., n/(1.+3.*clip)); a = 1./n if n > 1 else 1.
            a = max(a, 1./maxn)
            for c in range(3): out[y, x, c] = hv[c]*(1-a)+cur[y, x, c]*a
            olen[y, x] = n

@njit(parallel=True, fastmath=True, cache=True)
def march(Z, cam, fx, W, H, sm, L, S0, SS, sund, dens, hfall, z0, steps, jit, out, far, g):
    """single scattering through the sun's shadow map (quarter resolution)"""
    h, w = Z.shape; sh, sw = sm.shape
    for y in prange(h):
        for x in range(w):
            dx = ((x+.5)*W/w-W*.5)/fx; dy = -((y+.5)*H/h-H*.5)/fx; ln = np.sqrt(dx*dx+dy*dy+1); z = min(Z[y, x], far)
            rx = cam[0,0]*dx+cam[0,1]*dy-cam[0,2]; ry = cam[1,0]*dx+cam[1,1]*dy-cam[1,2]; rz = cam[2,0]*dx+cam[2,1]*dy-cam[2,2]
            mu = -(rx*sund[0]+ry*sund[1]+rz*sund[2])/ln; ph = .32*(1-g*g)/(1+g*g-2*g*mu)**1.5+.18; acc = 0.; T = 1.; tp = 0.; tot = 0.
            for s in range(steps):
                u = (s+jit[y % 64, x % 64])/steps; t = z*u**1.6; dt = (t-tp)*ln; tp = t; px = cam[0,3]+rx*t; py = cam[1,3]+ry*t; pz = cam[2,3]+rz*t; d = dens*np.exp(-max(pz-z0, 0.)*hfall); tau = d*dt; T *= np.exp(-tau)
                a = (px-S0[0])*L[0,0]+(py-S0[1])*L[0,1]+(pz-S0[2])*L[0,2]; b = (px-S0[0])*L[1,0]+(py-S0[1])*L[1,1]+(pz-S0[2])*L[1,2]; c = (px-S0[0])*L[2,0]+(py-S0[1])*L[2,1]+(pz-S0[2])*L[2,2]
                i = int((a/SS+.5)*sw); j = int((b/SS+.5)*sh); lit = 1.
                if i >= 0 and j >= 0 and i < sw and j < sh and c > sm[j, i]+.05: lit = 0.
                acc += T*tau*lit; tot += T*tau
            out[y, x, 0] = acc*ph; out[y, x, 1] = tot; out[y, x, 2] = T

@njit(fastmath=True, cache=True)
def _splat(img, Z, spr, X, Y, D, R, rot, col, al, k, y0b, y1b, soft):
    H, W, _ = img.shape; n = spr.shape[1]
    for i in range(len(X)):
        r = R[i]; ya = max(int(Y[i]-r), y0b); yb = min(int(Y[i]+r)+1, y1b)
        if ya >= yb: continue
        xa = max(int(X[i]-r), 0); xb = min(int(X[i]+r)+1, W); c = np.cos(rot[i]); s = np.sin(rot[i]); sp = spr[k[i]]; sc = n*.5/r*.98; dz = soft*D[i]*r*.002+.05
        for y in range(ya, yb):
            for x in range(xa, xb):
                z = Z[y, x]-D[i]
                if z <= 0: continue
                fx = (x-X[i])*sc; fy = (y-Y[i])*sc; u = c*fx-s*fy+n*.5; v = s*fx+c*fy+n*.5
                if u < 0 or v < 0 or u >= n-1 or v >= n-1: continue
                a = sp[int(v), int(u)]*al[i]*min(z/dz, 1.)
                if a <= .002: continue
                sh = .72+.45*(-fy/n+.5*fx/n)
                for q in range(3): img[y, x, q] = img[y, x, q]*(1-a)+col[i, q]*sh*a
@njit(parallel=True, fastmath=True, cache=True)
def splat(img, Z, spr, X, Y, D, R, rot, col, al, k, soft):
    H = img.shape[0]; nb = 24
    for b in prange(nb): _splat(img, Z, spr, X, Y, D, R, rot, col, al, k, H*b//nb, H*(b+1)//nb, soft)
@njit(parallel=True, fastmath=True, cache=True)
def motes(img, Z, X, Y, D, R, col):
    """small additive discs: pollen, embers, floating dust, already defocused by R"""
    H, W, _ = img.shape
    for b in prange(24):
        y0b = H*b//24; y1b = H*(b+1)//24
        for i in range(len(X)):
            r = R[i]; ya = max(int(Y[i]-r-1), y0b); yb = min(int(Y[i]+r+2), y1b); xa = max(int(X[i]-r-1), 0); xb = min(int(X[i]+r+2), W)
            for y in range(ya, yb):
                for x in range(xa, xb):
                    if Z[y, x] < D[i]: continue
                    d = np.hypot(x-X[i], y-Y[i]); a = min(max((r+.8-d)/(1.+.5*r), 0.), 1.)
                    if a > 0:
                        for q in range(3): img[y, x, q] += col[i, q]*a

@njit(parallel=True, fastmath=True, cache=True)
def mblur(img, vel, amt, out, taps):
    H, W, _ = img.shape
    for y in prange(H):
        for x in range(W):
            vx = (x+.5-vel[y, x, 0])*amt; vy = (y+.5-vel[y, x, 1])*amt; l = np.hypot(vx, vy)
            if l < .6 or l > 4000: out[y, x, 0] = img[y, x, 0]; out[y, x, 1] = img[y, x, 1]; out[y, x, 2] = img[y, x, 2]; continue
            if l > 70: vx *= 70/l; vy *= 70/l
            r = 0.; g = 0.; b = 0.; w = 0.; jt = ((x*13+y*7) % 8)/8.-.5
            for t in range(taps):
                f = (t+.5+jt*.8)/taps-.5; i = min(max(int(x+vx*f+.5), 0), W-1); j = min(max(int(y+vy*f+.5), 0), H-1); r += img[j, i, 0]; g += img[j, i, 1]; b += img[j, i, 2]; w += 1.
            out[y, x, 0] = r/w; out[y, x, 1] = g/w; out[y, x, 2] = b/w

@njit(parallel=True, fastmath=True, cache=True)
def coc_(Z, foc, k, mx, out):
    for y in prange(Z.shape[0]):
        for x in range(Z.shape[1]): c = k*(1/foc-1/max(Z[y, x], 1e-3)); out[y, x] = min(max(c, -mx), mx)
@njit(parallel=True, fastmath=True, cache=True)
def dof_(img, C, Z, ox, oy, od, out, wout):
    """half-resolution disc gather; near blur spreads over sharp edges, far blur never bleeds forward"""
    H, W, _ = img.shape; n = len(ox)
    for y in prange(H):
        for x in range(W):
            c0 = C[y, x]; a0 = abs(c0); z0 = Z[y, x]; r = 0.; g = 0.; b = 0.; w = 0.; hit = 0.
            for i in range(n):
                xx = min(max(int(x+ox[i]+.5), 0), W-1); yy = min(max(int(y+oy[i]+.5), 0), H-1); c = C[yy, xx]; a = abs(c)
                if Z[yy, xx] > z0*1.02: a = min(a, a0)
                k = min(max(a-od[i]+.8, 0.), 1.)/(1.+.02*a*a)
                if k <= 0: continue
                r += img[yy, xx, 0]*k; g += img[yy, xx, 1]*k; b += img[yy, xx, 2]*k; w += k
                if c < -1.: hit += k
            if w < 1e-4: out[y, x, 0] = img[y, x, 0]; out[y, x, 1] = img[y, x, 1]; out[y, x, 2] = img[y, x, 2]; wout[y, x] = 0.; continue
            out[y, x, 0] = r/w; out[y, x, 1] = g/w; out[y, x, 2] = b/w; wout[y, x] = min(1., max(min(max(a0-.35, 0.)*1.1, 1.), min(hit/w*1.6, 1.)))
def dof(img, Z, foc, ap, fx, mx=11.):
    H, W, _ = img.shape; h = cv2.resize(img, (W//2, H//2), interpolation=cv2.INTER_AREA); z = cv2.resize(Z, (W//2, H//2), interpolation=cv2.INTER_NEAREST); C = np.empty_like(z); mx = mx*W/1920; coc_(z, foc, ap*fx*.5, mx, C)
    if np.abs(C).max() < .5: return img
    i = np.arange(56); d = np.sqrt((i+.5)/56)*mx; a = i*2.39996; o = np.empty_like(h); w = np.empty_like(z); dof_(h, C, z, (d*np.cos(a)).astype('f4'), (d*np.sin(a)).astype('f4'), d.astype('f4'), o, w); o = cv2.resize(o, (W, H), interpolation=cv2.INTER_LINEAR); w = cv2.resize(w, (W, H), interpolation=cv2.INTER_LINEAR)[..., None]; return img*(1-w)+o*w

@njit(parallel=True, fastmath=True, cache=True)
def grade(img, gl, exp, tint, sat, con, vig, lift, grain, seed, fade, out):
    H, W, _ = img.shape
    for y in prange(H):
        st = np.uint32(seed*7919+y*104729+1)
        for x in range(W):
            nx = (x-W*.5)/(W*.5); ny = (y-H*.5)/(H*.5); vg = 1-vig*min((nx*nx*.75+ny*ny*.55), 1.4)**1.25
            r = (img[y, x, 0]+gl[y, x, 0])*exp*tint[0]*vg; g = (img[y, x, 1]+gl[y, x, 1])*exp*tint[1]*vg; b = (img[y, x, 2]+gl[y, x, 2])*exp*tint[2]*vg
            m = .06*(r+g+b)/3; r = r*.94+m; g = g*.94+m; b = b*.94+m; l = .2126*r+.7152*g+.0722*b                    # slight crosstalk keeps highlights filmic
            k0 = (r, g, b); st = np.uint32((st*np.uint32(1664525)+np.uint32(1013904223))); nz = (float(st >> np.uint32(16))/65536.-.5)
            for q in range(3):
                v = max(l+(k0[q]-l)*sat, 0.); v = (v/.18)**con*.18; v = v*(2.51*v+.03)/(v*(2.43*v+.59)+.14); v = min(max(v, 0.), 1.); s = 12.92*v if v < .0031308 else 1.055*v**(1/2.4)-.055
                s = lift[q]*(1-s)**3+s; s = (s+nz*grain*(1.1-s))*fade; out[y, x, q] = np.uint8(min(max(s*255+.5+nz*.6, 0.), 255.))

class Post:
    def __init__(s, W=1920, H=1080, tex=None, maxn=9):
        s.W, s.H, s.maxn = W, H, maxn; s.hist = None; s.len = np.zeros((H, W), 'f4'); s.vel = np.zeros((H, W, 3), 'f4'); s.pc = None; s.jit = np.random.default_rng(0).random((64, 64)).astype('f4'); s.smoke = (np.load(tex+'/smoke.npy')/255.).astype('f4') if tex else None; s.A = None
    @staticmethod
    def cam34(loc, q, fx): m = np.zeros((4, 4)); m[:3, :3] = qmat(q); m[:3, 3] = loc; m[3, 0] = fx; return m
    def tables(s, instancers):
        n = max([i.pid0+i.N for i in instancers]+[1]); A = np.zeros((n, 13), 'f4'); B = np.zeros((n, 13), 'f4'); h = np.zeros(n, 'i4')
        for i in instancers:
            if i.cur is None: continue
            sl = slice(i.pid0, i.pid0+i.N); p, q, sc, sh = i.cur; A[sl, :9] = qmat(q).reshape(-1, 9); A[sl, 9:12] = p; A[sl, 12] = i.hash
            pp, pq, psc, psh = i.prev if i.prev is not None else i.cur; B[sl, :9] = qmat(pq).reshape(-1, 9); B[sl, 9:12] = pp; h[sl] = sh & psh
        return A, B, h
    def frame(s, exr, cam, fx, instancers, look, fx_draw=None, seed=0, cut=False):
        img, Z, pid, ph = read_exr(exr) if isinstance(exr, str) else exr; H, W = s.H, s.W; c = s.cam34(*cam, fx); pc = s.pc if s.pc is not None and not cut else c; A, B, h = s.tables(instancers)
        img = np.minimum(np.nan_to_num(img), 40.); motion(Z, pid, ph, c.astype('f4'), pc.astype('f4'), A, B, h, H, W, fx, s.vel); s.pc = c
        if s.hist is None or cut: s.len[:] = 0; s.hist = img.copy()
        o = np.empty_like(img); ol = np.empty_like(s.len); resolve(img, s.hist, s.len, s.vel, o, ol, float(s.maxn)); s.hist, s.len = o, ol; x = o.copy(); s.Z = Z; s.cam = c; s.fx = fx
        v = look.get('vol')
        if v:                                        # aerial perspective + god rays
            q = cv2.resize(Z, (W//4, H//4), interpolation=cv2.INTER_NEAREST); r = np.empty((H//4, W//4, 3), 'f4'); sm = v['sm']
            march(q, c.astype('f4'), fx, W, H, sm['map'], sm['L'], sm['S0'], sm['size'], np.asarray(v['sun'], 'f4'), v['dens'], v.get('hfall', .05), v.get('z0', 0.), v.get('steps', 22), s.jit, r, v.get('far', 260.), v.get('g', .62))
            r = cv2.GaussianBlur(r, (0, 0), 1.7); r = cv2.resize(r, (W, H), interpolation=cv2.INTER_LINEAR); x = x*r[..., 2:3]+r[..., 0:1]*np.asarray(v['col'], 'f4')+r[..., 1:2]*np.asarray(v['amb'], 'f4')
        for p, col, k in look.get('glows', ()):      # unshadowed airlight of small lamps
            d = np.asarray(p, float)-c[:3, 3]; e = c[:3, :3].T@d
            if e[2] < 0:
                X, Y = W/2-e[0]/e[2]*fx, H/2+e[1]/e[2]*fx; yy, xx = np.ogrid[0:H//4, 0:W//4]; rr = np.hypot((xx+.5)*4-X, (yy+.5)*4-Y)/fx*(-e[2]); a = k/(rr+.12)*np.clip((cv2.resize(Z, (W//4, H//4), interpolation=cv2.INTER_NEAREST)+e[2])*.6+1, 0, 1); x += cv2.resize(cv2.GaussianBlur(a.astype('f4'), (0, 0), 3), (W, H))[..., None]*np.asarray(col, 'f4')
        if fx_draw: fx_draw(s, x)
        if look.get('dof') and look['dof'][1] > 0: x = dof(x, Z, look['dof'][0], look['dof'][1], fx)
        mb = look.get('mblur', .5)
        if mb > 0 and not cut: o = np.empty_like(x); mblur(x, s.vel, mb, o, 9); x = o
        d = cv2.resize(x, (W//2, H//2), interpolation=cv2.INTER_AREA); th = look.get('bloom_t', 1.1); br = np.maximum(d-th, 0)*np.minimum(1, 6/np.maximum(d, 1e-3)); gl = np.zeros_like(d); y = br
        for k, w in enumerate((.35, .30, .22, .16, .12)):
            y = cv2.GaussianBlur(y, (0, 0), 1.6); gl += cv2.resize(y, (W//2, H//2), interpolation=cv2.INTER_LINEAR)*w; y = cv2.resize(y, (max(1, y.shape[1]//2), max(1, y.shape[0]//2)), interpolation=cv2.INTER_AREA)
        gl = cv2.resize(gl, (W, H), interpolation=cv2.INTER_LINEAR)*look.get('bloom', .55); out = np.empty((H, W, 3), 'u1')
        grade(x, gl, look.get('exp', 1.), np.asarray(look.get('tint', (1, 1, 1)), 'f4'), look.get('sat', 1.12), look.get('con', 1.12), look.get('vig', .34), np.asarray(look.get('lift', (.012, .010, .014)), 'f4'), look.get('grain', .016), int(seed), look.get('fade', 1.), out); return out
    # helpers for effect drawing -------------------------------------------
    def project(s, P):
        d = np.asarray(P, float)-s.cam[:3, 3]; e = d@s.cam[:3, :3]; z = -e[:, 2]; zz = np.maximum(z, 1e-3); return s.W/2+e[:, 0]/zz*s.fx, s.H/2-e[:, 1]/zz*s.fx, z
    def puffs(s, img, P, R, col, al, kind, rot, soft=1.):
        X, Y, z = s.project(P); r = np.asarray(R)/np.maximum(z, 1e-3)*s.fx; k = (z > .12) & (r > .7) & (r < 1500) & (al > .003) & (X > -r) & (X < s.W+r) & (Y > -r) & (Y < s.H+r)
        if not k.any(): return
        o = np.argsort(-z[k]); f = lambda a, t='f4': np.asarray(a)[k][o].astype(t); near = np.clip((z-.3)/1.2, 0, 1); splat(img, s.Z, s.smoke, f(X), f(Y), f(z), f(r), f(rot), f(np.broadcast_to(col, (len(P), 3))), f(al*near), f(kind, 'i4'), float(soft))
    def dots(s, img, P, size, col, focus=6., ap=.012):
        X, Y, z = s.project(P); zz = np.maximum(z, 1e-3); r = np.asarray(size)/zz*s.fx; coc = ap*np.abs(zz-focus)/zz/focus*s.fx; R = np.sqrt(np.maximum(r, .8)**2+coc**2); k = (z > .15) & (X > -40) & (X < s.W+40) & (Y > -40) & (Y < s.H+40) & (R < s.W*.0085)
        c = np.broadcast_to(col, (len(P), 3))*np.minimum(1, (np.maximum(r, .35)/R)**2)[:, None]; motes(img, s.Z, X[k].astype('f4'), Y[k].astype('f4'), z[k].astype('f4'), R[k].astype('f4'), c[k].astype('f4'))
