"""Mesh reduction for the light versions (browser film, scene files)."""
import ctypes as C, numpy as np, meshoptimizer as mo
_U, _F, _Z = C.POINTER(C.c_uint), C.POINTER(C.c_float), C.c_size_t; _l = mo.simplifier.lib
_l.meshopt_simplifyWithAttributes.argtypes = [_U, _U, _Z, _F, _Z, _Z, _F, _Z, _F, _Z, C.POINTER(C.c_ubyte), _Z, C.c_float, C.c_uint, _F]; _l.meshopt_simplifyWithAttributes.restype = _Z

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
