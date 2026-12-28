"""Vectorised math: quaternions (w,x,y,z), easing, splines, value noise. All functions broadcast."""
import numpy as np

def norm(v, eps=1e-9):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), eps)

def qmul(a, b):
    aw, ax, ay, az = np.moveaxis(np.asarray(a), -1, 0); bw, bx, by, bz = np.moveaxis(np.asarray(b), -1, 0)
    return np.stack([aw*bw-ax*bx-ay*by-az*bz, aw*bx+ax*bw+ay*bz-az*by,
                     aw*by-ax*bz+ay*bw+az*bx, aw*bz+ax*by-ay*bx+az*bw], -1)

def qconj(q): return np.asarray(q) * np.array([1, -1, -1, -1])

def qrot(q, v):
    q = np.asarray(q); v = np.asarray(v); u = q[..., 1:]; w = q[..., :1]
    u, v = np.broadcast_arrays(u, v); t = 2 * np.cross(u, v)
    return v + w * t + np.cross(u, t)

def qaxis(axis, ang):
    ang = np.asarray(ang, float)[..., None] * .5; axis = np.asarray(axis, float)
    s = np.sin(ang); return np.concatenate(np.broadcast_arrays(np.cos(ang), s * axis[..., :1], s * axis[..., 1:2], s * axis[..., 2:3]), -1)

X, Y, Z = np.eye(3)
def qx(a): return qaxis(X, a)
def qy(a): return qaxis(Y, a)
def qz(a): return qaxis(Z, a)
def ypr(yaw, pitch, roll=0.0):
    """yaw about +Z, pitch up positive (nose up), roll about +X"""
    yaw, pitch, roll = np.broadcast_arrays(yaw, pitch, roll)
    return qmul(qmul(qz(yaw), qy(-pitch)), qx(roll))

def qfrom_mat(m):
    m = np.asarray(m); xx, yy, zz = m[..., 0, 0], m[..., 1, 1], m[..., 2, 2]
    q = np.stack([1+xx+yy+zz, 1+xx-yy-zz, 1-xx+yy-zz, 1-xx-yy+zz], -1); i = np.argmax(q, -1)
    s = np.sqrt(np.maximum(np.take_along_axis(q, i[..., None], -1)[..., 0], 1e-12)) * 2
    a = m[..., 2, 1] - m[..., 1, 2]; b = m[..., 0, 2] - m[..., 2, 0]; c = m[..., 1, 0] - m[..., 0, 1]
    d = m[..., 0, 1] + m[..., 1, 0]; e = m[..., 0, 2] + m[..., 2, 0]; f = m[..., 1, 2] + m[..., 2, 1]
    o = np.stack([np.stack([s*s/4, a, b, c], -1), np.stack([a, s*s/4, d, e], -1),
                  np.stack([b, d, s*s/4, f], -1), np.stack([c, e, f, s*s/4], -1)], -2) / s[..., None, None]
    return np.take_along_axis(o, i[..., None, None], -2)[..., 0, :]

def qmat(q):
    q = np.asarray(q, float); return np.stack([qrot(q, X), qrot(q, Y), qrot(q, Z)], -1)

def look(fwd, up=Z):
    """quaternion whose +X points along fwd and +Z is close to up"""
    f = norm(np.asarray(fwd, float)); u = np.broadcast_to(np.asarray(up, float), f.shape)
    l = np.cross(u, f); bad = np.linalg.norm(l, axis=-1, keepdims=True) < 1e-5
    l = norm(np.where(bad, np.array([0., 1, 0]), l)); return qfrom_mat(np.stack([f, l, np.cross(f, l)], -1))

def slerp(a, b, t):
    d = np.sum(a * b, -1, keepdims=True); b = np.where(d < 0, -b, b); t = np.asarray(t)[..., None]
    return norm(a * (1 - t) + b * t)

def sstep(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def smoother(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1); return t**3 * (t * (6*t - 15) + 10)
def lerp(a, b, t): return a + (b - a) * t
def bump(t, c, w): return np.exp(-((np.asarray(t, float) - c) / w) ** 2)
def ease_out(t, p=3): return 1 - (1 - np.clip(t, 0, 1)) ** p
def ease_in(t, p=3): return np.clip(t, 0, 1) ** p

def keys(t, *kv, mode='smooth'):
    """keys(t, (t0,v0), (t1,v1)...): eased interpolation; values may be vectors"""
    ts = np.array([k[0] for k in kv], float); vs = np.array([k[1] for k in kv], float)
    t = np.asarray(t, float); i = np.clip(np.searchsorted(ts, t, 'right') - 1, 0, len(ts) - 2)
    u = np.clip((t - ts[i]) / np.maximum(ts[i+1] - ts[i], 1e-9), 0, 1)
    if mode == 'smooth': u = u * u * (3 - 2 * u)
    if vs.ndim > 1: u = u[..., None]
    return vs[i] * (1 - u) + vs[i+1] * u

def spline(t, pts, ts=None):
    """Catmull-Rom through pts at times ts (default 0..1)"""
    p = np.asarray(pts, float)
    if p.ndim == 1: return spline(t, p[:, None], ts)[..., 0]
    n = len(p); ts = np.linspace(0, 1, n) if ts is None else np.asarray(ts, float)
    t = np.clip(np.asarray(t, float), ts[0], ts[-1]); i = np.clip(np.searchsorted(ts, t, 'right') - 1, 0, n - 2)
    m = np.empty_like(p); m[1:-1] = (p[2:] - p[:-2]) / (ts[2:] - ts[:-2])[:, None]
    m[0] = (p[1]-p[0]) / (ts[1]-ts[0]); m[-1] = (p[-1]-p[-2]) / (ts[-1]-ts[-2])
    h = (ts[i+1] - ts[i])[..., None]; u = (t - ts[i])[..., None] / h
    return (2*u**3-3*u**2+1)*p[i] + (u**3-2*u**2+u)*h*m[i] + (-2*u**3+3*u**2)*p[i+1] + (u**3-u**2)*h*m[i+1]

def _h(i, s): # hash ints to [-1,1]
    x = np.sin(i * 127.1 + s * 311.7) * 43758.5453; return (x - np.floor(x)) * 2 - 1
def noise1(t, seed=0.0):
    t = np.asarray(t, float); i = np.floor(t); f = t - i; f = f*f*(3-2*f); return _h(i, seed)*(1-f) + _h(i+1, seed)*f
def fbm1(t, seed=0.0, oct=3):
    return sum(noise1(np.asarray(t) * 2**k, seed + 17.3*k) / 2**k for k in range(oct)) / 1.6

def noise2(x, y, seed=0.0):
    x = np.asarray(x, float); y = np.asarray(y, float); i, j = np.floor(x), np.floor(y); fx, fy = x-i, y-j
    fx = fx*fx*(3-2*fx); fy = fy*fy*(3-2*fy)
    def h(a, b): v = np.sin(a*127.1 + b*269.5 + seed*74.7) * 43758.5453; return (v - np.floor(v)) * 2 - 1
    return (h(i,j)*(1-fx)+h(i+1,j)*fx)*(1-fy) + (h(i,j+1)*(1-fx)+h(i+1,j+1)*fx)*fy
def fbm2(x, y, seed=0.0, oct=4, gain=.5):
    s = 0; a = 1; n = 0
    for k in range(oct): s = s + a*noise2(x*2.03**k+k*5.1, y*2.03**k-k*3.7, seed+k); n += a; a *= gain
    return s / n

def spring(x, freq, damp, dt=1/60):
    """second-order follow-through filter along axis 0"""
    x = np.asarray(x, float); y = x[0].copy() if x.ndim > 1 else float(x[0]); v = np.zeros_like(y); o = np.empty_like(x)
    w = 2*np.pi*freq; sub = 4; h = dt/sub
    for i in range(len(x)):
        for _ in range(sub): v = v + h*(w*w*(x[i]-y) - 2*damp*w*v); y = y + h*v
        o[i] = y
    return o
