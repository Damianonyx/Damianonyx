"""Frame finishing, all in linear light: temporal accumulation along exact per-part motion,
shadowed volumetric light, soft dust, motion blur, bloom, grade."""
import os, numpy as np, struct, cv2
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
    aux = 'Denoising Albedo.R' in out; I = np.stack([out['Combined.'+c] for c in 'RGB']+([out['Denoising Albedo.'+c] for c in 'RGB']+[out['Denoising Normal.'+c] for c in 'XYZ'] if aux else []), -1); return I, out['Depth.Z'], out['pid.X'], out['phash.X']

@njit(parallel=True, fastmath=True, cache=True)
def motion(Z, pid, ph, cam, pcam, A, B, has, H_, W_, fx, vel, s, jx, jy, Zo, Po, Zd):
    """vel = previous-frame pixel position of what each output pixel shows. cam: 3x4 camera->world rows (right, up, back | origin).
    Z/pid/ph come from the render grid: s render pixels per output pixel, offset by this frame's sub-pixel jitter."""
    h, w = Z.shape
    for y in prange(H_):
        for x in range(W_):
            ii = min(max(int((x+.5)*s-jx), 0), w-1); jj = min(max(int((y+.5)*s-jy), 0), h-1); z = Z[jj, ii]; Zo[y, x] = min(z, 5e5); i0 = ii; j0 = jj     # silhouettes move with the nearer surface
            for v_ in range(max(j0-1, 0), min(j0+2, h)):
                for u_ in range(max(i0-1, 0), min(i0+2, w)):
                    if Z[v_, u_] < z*.985: z = Z[v_, u_]; ii = u_; jj = v_
            z = min(z, 5e5); Zd[y, x] = z; dx = (x+.5-W_*.5)/fx; dy = -(y+.5-H_*.5)/fx
            wx = cam[0,3]+z*(cam[0,0]*dx+cam[0,1]*dy-cam[0,2]); wy = cam[1,3]+z*(cam[1,0]*dx+cam[1,1]*dy-cam[1,2]); wz = cam[2,3]+z*(cam[2,0]*dx+cam[2,1]*dy-cam[2,2]); tag = 0.
            pp = pid[jj, ii]; i = int(pp+.5); Po[y, x] = 0
            if i > 0:
                if i < has.shape[0] and has[i] > 0 and abs(pp-i) < .02 and abs(ph[jj, ii]-A[i, 12]) < .004:
                    lx = wx-A[i,9]; ly = wy-A[i,10]; lz = wz-A[i,11]           # world -> part (now) -> world (then)
                    a = A[i,0]*lx+A[i,3]*ly+A[i,6]*lz; b = A[i,1]*lx+A[i,4]*ly+A[i,7]*lz; c = A[i,2]*lx+A[i,5]*ly+A[i,8]*lz
                    wx = B[i,0]*a+B[i,1]*b+B[i,2]*c+B[i,9]; wy = B[i,3]*a+B[i,4]*b+B[i,5]*c+B[i,10]; wz = B[i,6]*a+B[i,7]*b+B[i,8]*c+B[i,11]; tag = 1.; Po[y, x] = i
                else: tag = -1.; Po[y, x] = -1
            qx = wx-pcam[0,3]; qy = wy-pcam[1,3]; qz = wz-pcam[2,3]
            cx = pcam[0,0]*qx+pcam[1,0]*qy+pcam[2,0]*qz; cy = pcam[0,1]*qx+pcam[1,1]*qy+pcam[2,1]*qz; cz = -(pcam[0,2]*qx+pcam[1,2]*qy+pcam[2,2]*qz)
            if cz < 1e-3: vel[y, x, 0] = -9999.; vel[y, x, 1] = -9999.
            else: vel[y, x, 0] = cx/cz*pcam[3,0]+W_*.5; vel[y, x, 1] = -cy/cz*pcam[3,0]+H_*.5
            vel[y, x, 2] = tag; vel[y, x, 3] = cz

@njit(parallel=True, fastmath=True, cache=True)
def stats(cur, mu, sd):
    """3x3 mean and deviation of the new samples' colour"""
    h, w, _ = cur.shape
    for y in prange(h):
        y0 = max(y-1, 0); y1 = min(y+2, h)
        for x in range(w):
            x0 = max(x-1, 0); x1 = min(x+2, w); k = 1./((y1-y0)*(x1-x0))
            for c in range(3):
                a = 0.; b = 0.
                for yy in range(y0, y1):
                    for xx in range(x0, x1): q = cur[yy, xx, c]; a += q; b += q*q
                a *= k; mu[y, x, c] = a; sd[y, x, c] = np.sqrt(max(b*k-a*a, 0.))

@njit(parallel=True, fastmath=True, cache=True)
def resolve(cur, mu, sd, hist, hlen, vel, out, olen, maxn, s, jx, jy, Po, Pp, Zp, clamp):
    """temporal super-resolution of raw samples (colour, albedo, normal): each is weighted by its distance to the output pixel
    and added to the reprojected history, which is read bicubically, dropped where another surface was, and clamped to the local range"""
    H, W, C = hist.shape; h, w, _ = cur.shape; si = 1./s
    for y in prange(H):
        hv = np.zeros(C, np.float32); cv = np.zeros(C, np.float32); wx = np.zeros(4, np.float32); wy = np.zeros(4, np.float32)
        for x in range(W):
            X = (x+.5)*s-jx-.5; Y = (y+.5)*s-jy-.5; ic = min(max(int(X+.5), 0), w-1); jc = min(max(int(Y+.5), 0), h-1); tw = 1e-6; best = 0.
            for c in range(C): cv[c] = 0.; hv[c] = 0.
            for jj in range(max(jc-1, 0), min(jc+2, h)):
                for ii in range(max(ic-1, 0), min(ic+2, w)):
                    dx = (ii-X)*si; dy = (jj-Y)*si; k = np.exp(-1.9*(dx*dx+dy*dy)); tw += k; best = max(best, k)
                    for c in range(C): cv[c] += cur[jj, ii, c]*k
            for c in range(C): cv[c] /= tw
            u = vel[y, x, 0]-.5; v = vel[y, x, 1]-.5; n = 0.
            if u >= 0 and v >= 0 and u < W-1 and v < H-1:
                i = int(u); j = int(v); f = u-i; g = v-j
                n = (hlen[j, i]*(1-f)+hlen[j, i+1]*f)*(1-g)+(hlen[j+1, i]*(1-f)+hlen[j+1, i+1]*f)*g
                if vel[y, x, 2] < 0: n = min(n, 1.)
                else:                                                          # was the same surface somewhere next to where this one came from?
                    me = Po[y, x]; ok = False; zz = vel[y, x, 3]; tol = .05*zz+.05
                    for jj in range(max(j-1, 0), min(j+3, H)):
                        for ii in range(max(i-1, 0), min(i+3, W)):
                            if Pp[jj, ii] == me and abs(Zp[jj, ii]-zz) < tol: ok = True; break
                        if ok: break
                    if not ok: n = 0.
            if n < .2:
                for c in range(C): out[y, x, c] = cv[c]
                olen[y, x] = best; continue
            f2 = f*f; f3 = f2*f; wx[0] = -.5*f+f2-.5*f3; wx[1] = 1-2.5*f2+1.5*f3; wx[2] = .5*f+2*f2-1.5*f3; wx[3] = -.5*f2+.5*f3
            f2 = g*g; f3 = f2*g; wy[0] = -.5*g+f2-.5*f3; wy[1] = 1-2.5*f2+1.5*f3; wy[2] = .5*g+2*f2-1.5*f3; wy[3] = -.5*f2+.5*f3
            for q in range(4):
                jj = min(max(j+q-1, 0), H-1)
                for p in range(4):
                    ii = min(max(i+p-1, 0), W-1); k = wx[p]*wy[q]
                    for c in range(C): hv[c] += hist[jj, ii, c]*k
            if clamp:
                for c in range(3): m = mu[jc, ic, c]; r = 1.3*sd[jc, ic, c]+.08*m+.003; hv[c] = max(min(max(hv[c], m-r), m+r), 0.)
            a = best/(n+best)
            for c in range(C): out[y, x, c] = hv[c]*(1-a)+cv[c]*a
            olen[y, x] = min(n+best, maxn)

@njit(parallel=True, fastmath=True, cache=True)
def guides(aux, s, jx, jy, buf):
    """converged albedo + normal, read back at this frame's jittered render pixels"""
    H, W, _ = aux.shape; h, w, _ = buf.shape; si = 1./s
    for y in prange(h):
        for x in range(w):
            u = min(max((x+.5+jx)*si-.5, 0.), W-1.001); v = min(max((y+.5+jy)*si-.5, 0.), H-1.001); i = int(u); j = int(v); f = u-i; g = v-j; a = (1-f)*(1-g); b = f*(1-g); c = (1-f)*g; d = f*g
            for k in range(6): buf[y, x, 3+k] = aux[j, i, k]*a+aux[j, i+1, k]*b+aux[j+1, i, k]*c+aux[j+1, i+1, k]*d

@njit(parallel=True, fastmath=True, cache=True)
def sharpen(img, out, k):
    """contrast-adaptive sharpening; leaves flat areas and hard edges alone"""
    H, W, _ = img.shape
    for y in prange(H):
        u = max(y-1, 0); d = min(y+1, H-1)
        for x in range(W):
            l = max(x-1, 0); r = min(x+1, W-1)
            for c in range(3):
                e = img[y, x, c]; a = img[u, x, c]; b = img[d, x, c]; f = img[y, l, c]; g = img[y, r, c]; mn = min(min(min(a, b), min(f, g)), e); mx = max(max(max(a, b), max(f, g)), e)
                w_ = -k*np.sqrt(max(min(mn, 1.2-mx), 0.)/max(mx, 1e-4)) if mx < 1.2 else 0.
                out[y, x, c] = min(max((e+w_*(a+b+f+g))/(1+4*w_), mn), mx)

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
def tilemax(vel, amt, T, out):
    """longest screen motion in each tile and its neighbours"""
    H, W, _ = vel.shape; h, w, _ = out.shape; tmp = np.zeros((h, w, 2), np.float32)
    for j in prange(h):
        for i in range(w):
            m = 0.
            for y in range(j*T, min(j*T+T, H), 2):
                for x in range(i*T, min(i*T+T, W), 2):
                    if vel[y, x, 0] < -9000: continue
                    vx = (x+.5-vel[y, x, 0])*amt; vy = (y+.5-vel[y, x, 1])*amt; l = vx*vx+vy*vy
                    if l > m and l < 1e6: m = l; tmp[j, i, 0] = vx; tmp[j, i, 1] = vy
    for j in prange(h):
        for i in range(w):
            m = -1.
            for y in range(max(j-1, 0), min(j+2, h)):
                for x in range(max(i-1, 0), min(i+2, w)):
                    l = tmp[y, x, 0]**2+tmp[y, x, 1]**2
                    if l > m: m = l; out[j, i, 0] = tmp[y, x, 0]; out[j, i, 1] = tmp[y, x, 1]
            l = np.sqrt(m)
            if l > T*1.6: out[j, i, 0] *= T*1.6/l; out[j, i, 1] *= T*1.6/l
@njit(parallel=True, fastmath=True, cache=True)
def mblur(img, vel, Z, tm, T, amt, out, taps):
    """shutter blur along the dominant local motion: fast things smear over what is behind them, sharp things stay sharp"""
    H, W, _ = img.shape; h, w, _ = tm.shape
    for y in prange(H):
        for x in range(W):
            nz = 52.9829189*((.06711056*x+.00583715*y) % 1.); nz -= int(nz); jt = nz-.5
            vx = tm[min(max(int(y/T+jt*.6), 0), h-1), min(max(int(x/T+(jt*7.13 % 1.)*.6), 0), w-1), 0]; vy = tm[min(max(int(y/T+jt*.6), 0), h-1), min(max(int(x/T+(jt*7.13 % 1.)*.6), 0), w-1), 1]; l = np.sqrt(vx*vx+vy*vy)
            if l < .8: out[y, x, 0] = img[y, x, 0]; out[y, x, 1] = img[y, x, 1]; out[y, x, 2] = img[y, x, 2]; continue
            z0 = Z[y, x]; a = (x+.5-vel[y, x, 0])*amt; b = (y+.5-vel[y, x, 1])*amt; l0 = min(np.sqrt(a*a+b*b), l)*.5+.01; ws = 1./max(l0*2, 1.); r = img[y, x, 0]*ws; g = img[y, x, 1]*ws; bl = img[y, x, 2]*ws
            for t in range(taps):
                f = (t+.5+jt*.95)/taps-.5; i = min(max(int(x+vx*f+.5), 0), W-1); j = min(max(int(y+vy*f+.5), 0), H-1); d = abs(f)*l; z = Z[j, i]; a = (i+.5-vel[j, i, 0])*amt; b = (j+.5-vel[j, i, 1])*amt; l1 = min(np.sqrt(a*a+b*b), l)*.5+.01
                e = .04*min(z, z0)+.02; fg = min(max(1-(z-z0)/e, 0.), 1.); bg = min(max(1-(z0-z)/e, 0.), 1.); k = fg*max(1-d/(l1+.5), 0.)+bg*max(1-d/(l0+.5), 0.)+2*(d < l0+.5)*(d < l1+.5)
                r += img[j, i, 0]*k; g += img[j, i, 1]*k; bl += img[j, i, 2]*k; ws += k
            out[y, x, 0] = r/ws; out[y, x, 1] = g/ws; out[y, x, 2] = bl/ws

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
    def __init__(s, W=1920, H=1080, tex=None, maxn=7):
        s.W, s.H, s.maxn = W, H, maxn; s.hist = None; s.len = np.zeros((H, W), 'f4'); s.vel = np.zeros((H, W, 4), 'f4'); s.Zp = np.zeros((H, W), 'f4'); s.Zd = np.zeros((H, W), 'f4'); s.Zo = np.zeros((H, W), 'f4'); s.P = np.zeros((H, W), 'i4'); s.Pp = np.zeros((H, W), 'i4'); s.pc = None; s.jit = np.random.default_rng(0).random((64, 64)).astype('f4'); s.dn = None; s.smoke = (np.load(tex+'/smoke.npy')/255.).astype('f4') if tex else None; s.A = None
    @staticmethod
    def cam34(loc, q, fx): m = np.zeros((4, 4)); m[:3, :3] = qmat(q); m[:3, 3] = loc; m[3, 0] = fx; return m
    def tables(s, instancers):
        n = max([i.pid0+i.N for i in instancers]+[1]); A = np.zeros((n, 13), 'f4'); B = np.zeros((n, 13), 'f4'); h = np.zeros(n, 'i4')
        for i in instancers:
            if i.cur is None: continue
            sl = slice(i.pid0, i.pid0+i.N); p, q, sc, sh = i.cur; A[sl, :9] = qmat(q).reshape(-1, 9); A[sl, 9:12] = p; A[sl, 12] = i.hash
            pp, pq, psc, psh = i.prev if i.prev is not None else i.cur; B[sl, :9] = qmat(pq).reshape(-1, 9); B[sl, 9:12] = pp; h[sl] = sh & psh
        return A, B, h
    def absorb(s, exr, cam, fx, instancers, jit=(0., 0.), cut=False, look=None, fx_draw=None):
        """fold one rendered frame into the history"""
        img, Z, pid, ph = read_exr(exr) if isinstance(exr, str) else exr; H, W = s.H, s.W; c = s.cam34(*cam, fx); pc = s.pc if s.pc is not None and not cut else c; A, B, h = s.tables(instancers); r = Z.shape[1]/W
        if cut: B[:, :12] = A[:, :12]
        full = np.nan_to_num(img); full[..., :3] = np.minimum(full[..., :3], 40.); h_, w_ = Z.shape
        s.P, s.Pp = s.Pp, s.P; s.Zd, s.Zp = s.Zp, s.Zd; motion(Z, pid, ph, c.astype('f4'), pc.astype('f4'), A, B, h, H, W, fx, s.vel, r, *jit, s.Zo, s.P, s.Zd); s.pc = c
        if s.hist is None or cut: s.len[:] = 0; s.hist = np.zeros((H, W, 3), 'f4'); s.aux = np.zeros((H, W, 6), 'f4')
        if s.dn is None: from oidn import Denoiser; s.dn = Denoiser(w_, h_, os.environ.get('BL_DN', 'balanced')); s.mu = np.empty((h_, w_, 3), 'f4'); s.sd = np.empty((h_, w_, 3), 'f4')
        ax = np.empty_like(s.aux); ol = np.empty((H, W), 'f4'); resolve(full[..., 3:], s.mu, s.sd, s.aux, s.len, s.vel, ax, ol, float(s.maxn), r, *jit, s.P, s.Pp, s.Zp, False); s.aux = ax
        s.dn.buf[..., :3] = full[..., :3]; guides(s.aux, r, *jit, s.dn.buf); img = s.dn()
        v = (look or {}).get('vol')
        if v:                                        # aerial perspective + god rays
            q = cv2.resize(Z, (w_//3, h_//3), interpolation=cv2.INTER_NEAREST); f_ = np.empty((h_//3, w_//3, 3), 'f4'); sm = v['sm']
            march(q, c.astype('f4'), fx*r, w_, h_, sm['map'], sm['L'], sm['S0'], sm['size'], np.asarray(v['sun'], 'f4'), v['dens'], v.get('hfall', .05), v.get('z0', 0.), v.get('steps', 22), s.jit, f_, v.get('far', 260.), v.get('g', .62))
            f_ = cv2.GaussianBlur(f_, (0, 0), 1.7); f_ = cv2.resize(f_, (w_, h_), interpolation=cv2.INTER_LINEAR); img = img*f_[..., 2:3]+f_[..., 0:1]*np.asarray(v['col'], 'f4')+f_[..., 1:2]*np.asarray(v['amb'], 'f4')
        if fx_draw: s.Z = Z; s.phase = 0; s.rs = r; s.off = jit; s.cam = c; s.fx = fx; fx_draw(s, img)
        stats(img, s.mu, s.sd); o = np.empty_like(s.hist); resolve(img, s.mu, s.sd, s.hist, s.len, s.vel, o, ol, float(s.maxn), r, *jit, s.P, s.Pp, s.Zp, True); s.hist, s.len = o, ol; s.cam = c; s.fx = fx; s.Z = s.Zo
    def finish(s, instancers, look, fx_draw=None, seed=0, cut=False):
        """light, dust, lens and grade on the accumulated picture"""
        H, W, Z, c, fx = s.H, s.W, s.Z, s.cam, s.fx; x = np.empty((H, W, 3), 'f4')
        s.pic = s.hist
        sharpen(s.pic, x, .14)
        for p, col, k in look.get('glows', ()):      # unshadowed airlight of small lamps
            d = np.asarray(p, float)-c[:3, 3]; e = c[:3, :3].T@d
            if e[2] < 0:
                X, Y = W/2-e[0]/e[2]*fx, H/2+e[1]/e[2]*fx; yy, xx = np.ogrid[0:H//4, 0:W//4]; rr = np.hypot((xx+.5)*4-X, (yy+.5)*4-Y)/fx*(-e[2]); a = k/(rr+.12)*np.clip((cv2.resize(Z, (W//4, H//4), interpolation=cv2.INTER_NEAREST)+e[2])*.6+1, 0, 1); x += cv2.resize(cv2.GaussianBlur(a.astype('f4'), (0, 0), 3), (W, H))[..., None]*np.asarray(col, 'f4')
        if fx_draw: s.phase = 1; s.rs = 1.; s.off = (0, 0); fx_draw(s, x)
        if look.get('dof') and look['dof'][1] > 0: x = dof(x, Z, look['dof'][0], look['dof'][1], fx)
        mb = look.get('mblur', .5)
        if mb > 0 and not cut: T_ = 32*W//1920+4; tm = np.zeros((-(-H//T_), -(-W//T_), 2), 'f4'); tilemax(s.vel, mb, T_, tm); o = np.empty_like(x); mblur(x, s.vel, Z, tm, T_, mb, o, 11); x = o
        d = cv2.resize(x, (W//2, H//2), interpolation=cv2.INTER_AREA); th = look.get('bloom_t', 1.1); br = np.maximum(d-th, 0)*np.minimum(1, 6/np.maximum(d, 1e-3)); gl = np.zeros_like(d); y = br
        for k, w in enumerate((.35, .30, .22, .16, .12)):
            y = cv2.GaussianBlur(y, (0, 0), 1.6); gl += cv2.resize(y, (W//2, H//2), interpolation=cv2.INTER_LINEAR)*w; y = cv2.resize(y, (max(1, y.shape[1]//2), max(1, y.shape[0]//2)), interpolation=cv2.INTER_AREA)
        gl = cv2.resize(gl, (W, H), interpolation=cv2.INTER_LINEAR)*look.get('bloom', .55); out = np.empty((H, W, 3), 'u1')
        grade(x, gl, look.get('exp', 1.), np.asarray(look.get('tint', (1, 1, 1)), 'f4'), look.get('sat', 1.12), look.get('con', 1.12), look.get('vig', .34), np.asarray(look.get('lift', (.012, .010, .014)), 'f4'), look.get('grain', .016), int(seed), look.get('fade', 1.), out); return out
    # helpers for effect drawing -------------------------------------------
    def project(s, P):
        d = np.asarray(P, float)-s.cam[:3, 3]; e = d@s.cam[:3, :3]; z = -e[:, 2]; zz = np.maximum(z, 1e-3); return (s.W/2+e[:, 0]/zz*s.fx)*s.rs-s.off[0], (s.H/2-e[:, 1]/zz*s.fx)*s.rs-s.off[1], z
    def puffs(s, img, P, R, col, al, kind, rot, soft=1.):
        if s.phase: return                          # soft puffs belong to the accumulated layers, points to the final frame
        X, Y, z = s.project(P); r = np.asarray(R)/np.maximum(z, 1e-3)*s.fx*s.rs; k = (z > .12) & (r > .7) & (r < 1500) & (al > .003) & (X > -r) & (X < s.W+r) & (Y > -r) & (Y < s.H+r)
        if not k.any(): return
        o = np.argsort(-z[k]); f = lambda a, t='f4': np.asarray(a)[k][o].astype(t); near = np.clip((z-.3)/1.2, 0, 1); splat(img, s.Z, s.smoke, f(X), f(Y), f(z), f(r), f(rot), f(np.broadcast_to(col, (len(P), 3))), f(al*near), f(kind, 'i4'), float(soft))
    def dots(s, img, P, size, col, focus=6., ap=.012):
        if not s.phase: return
        X, Y, z = s.project(P); zz = np.maximum(z, 1e-3); r = np.asarray(size)/zz*s.fx; coc = ap*np.abs(zz-focus)/zz/focus*s.fx; R = np.sqrt(np.maximum(r, .8)**2+coc**2); k = (z > .15) & (X > -40) & (X < s.W+40) & (Y > -40) & (Y < s.H+40) & (R < s.W*.0085)
        c = np.broadcast_to(col, (len(P), 3))*np.minimum(1, (np.maximum(r, .35)/R)**2)[:, None]; motes(img, s.Z, X[k].astype('f4'), Y[k].astype('f4'), z[k].astype('f4'), R[k].astype('f4'), c[k].astype('f4'))
