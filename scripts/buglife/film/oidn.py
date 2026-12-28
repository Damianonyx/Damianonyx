"""Direct use of the Open Image Denoise library that ships with Blender: denoises the temporally accumulated picture."""
import ctypes as C, glob, os, numpy as np
import importlib.util
_d = os.path.dirname(importlib.util.find_spec('bpy').origin); _L = C.CDLL(next(p for p in sorted(glob.glob(_d+'/lib/libOpenImageDenoise.so.*')+glob.glob(_d+'/**/libOpenImageDenoise.so*', recursive=True)))); P = C.c_void_p; S = C.c_size_t
for f, r, a in (('NewDevice', P, [C.c_int]), ('CommitDevice', None, [P]), ('NewFilter', P, [P, C.c_char_p]), ('SetSharedFilterImage', None, [P, C.c_char_p, P, C.c_int, S, S, S, S, S]), ('SetFilterBool', None, [P, C.c_char_p, C.c_bool]), ('SetFilterInt', None, [P, C.c_char_p, C.c_int]), ('CommitFilter', None, [P]), ('ExecuteFilter', None, [P]), ('GetDeviceError', C.c_int, [P, C.POINTER(C.c_char_p)]), ('SetDeviceInt', None, [P, C.c_char_p, C.c_int])): x = getattr(_L, 'oidn'+f); x.restype = r; x.argtypes = a
Q = dict(high=6, balanced=5, fast=4)
class Denoiser:
    """planes = one (H, W, 9) float32 buffer: colour, albedo, normal"""
    def __init__(s, W, H, quality='balanced', clean=True):
        s.W, s.H = W, H; s.dev = _L.oidnNewDevice(1); _L.oidnCommitDevice(s.dev); s.q, s.clean, s.f, s.buf = quality, clean, None, np.empty((H, W, 9), 'f4'); s.out = np.empty((H, W, 3), 'f4'); s.f = _L.oidnNewFilter(s.dev, b'RT')
        for i, n in enumerate((b'color', b'albedo', b'normal')): _L.oidnSetSharedFilterImage(s.f, n, s.buf.ctypes.data+12*i, 3, W, H, 0, 36, 36*W)
        _L.oidnSetSharedFilterImage(s.f, b'output', s.out.ctypes.data, 3, W, H, 0, 12, 12*W); _L.oidnSetFilterBool(s.f, b'hdr', True); _L.oidnSetFilterBool(s.f, b'cleanAux', clean); _L.oidnSetFilterInt(s.f, b'quality', Q[quality]); _L.oidnCommitFilter(s.f); s.check()
    def check(s):
        m = C.c_char_p(); e = _L.oidnGetDeviceError(s.dev, C.byref(m))
        if e: raise RuntimeError(f'OIDN {e}: {m.value}')
    def __call__(s): _L.oidnExecuteFilter(s.f); s.check(); return s.out.copy()
