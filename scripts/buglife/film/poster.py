"""poster.py <poster|thumb> <out.jpg> [passes=40] [scale=1]   the four leaders before the citadel, rendered as one long exposure"""
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
import stage, cv2
from stage import Stage, LIGHT
from PIL import Image, ImageDraw, ImageFont
def letters(W, H, rows):
    """rows: (text, size, tracking, weight, y, x centre) in pixels -> coverage"""
    k = 2; fp = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'font', 'Cinzel.ttf'); im = Image.new('L', (W*k, H*k), 0); d = ImageDraw.Draw(im)
    for txt, size, tr, wt, y, xc in rows:
        f = ImageFont.truetype(fp, int(size*k)); f.set_variation_by_axes([wt]); w = [f.getlength(c) for c in txt]; x = xc*k-(sum(w)+tr*k*(len(txt)-1))/2
        for c, cw in zip(txt, w): d.text((x, y*k), c, font=f, fill=255, anchor='lm'); x += cw+tr*k
    return np.asarray(im.resize((W, H), Image.LANCZOS), 'f4')/255
def gild(img, big, small, y0, y1, s):
    """engraved gold for the name, pale gold for the line under it"""
    H, W = big.shape; yy, xx = np.mgrid[0:H, 0:W].astype('f4'); m = np.maximum(big, small); em = cv2.GaussianBlur(big, (0, 0), 2.8*s); g = np.clip(.66+np.gradient(em, axis=0)*3.6*s*6+np.gradient(em, axis=1)*2.*s*2, .14, 1.7); v = np.clip((yy-y0)/(y1-y0), 0, 1); col = (np.array([1., .87, .54], 'f4')*(1-v)[..., None]+np.array([.88, .55, .17], 'f4')*v[..., None])*g[..., None]; q = (small > .02)[..., None]; col = np.where(q, np.array([1.05, .90, .62], 'f4'), col)
    sh = cv2.GaussianBlur(np.roll(m, (int(6*s), int(3*s)), (0, 1)), (0, 0), 10*s); scrim = np.clip(cv2.GaussianBlur(cv2.dilate(m, np.ones((int(40*s)|1, int(80*s)|1))), (0, 0), 60*s), 0, 1)*.62; x = img.astype('f4')/255; x = x*(1-scrim[..., None])*(1-.7*np.minimum(sh*1.5, 1)[..., None]); x = x*(1-m[..., None])+np.minimum(col, 1.2)*m[..., None]+cv2.GaussianBlur(m, (0, 0), 30*s)[..., None]*np.array([1., .62, .2], 'f4')*.22; return (np.clip(x, 0, 1)*255+.5).astype('u1')
def scene(kind, W, H):
    wide = kind == 'thumb'; LIGHT['dusk'] = dict(LIGHT['dusk'], d=norm(np.array([-.72, .42, -.40])), e=6.4); S = Stage('POSTER', 24, 1., W, H, 1, 1.); S.a = 0; g = field(S, 'dusk', holes=((-3, 0, 9), (6, 6, 12), (2, -8, 9)), exp=1.06, dens=.7, con=1.20, sat=1.12, extra_keep=lambda x, y, p: np.hypot(x+3.2, y) > 4.6, step=.2); t = S.t; T = S.T; S.camo.data.sensor_fit = 'HORIZONTAL'
    if wide: C, A, lens = (-8.0, .10, .92), (-2.4, 0, 1.62), 36
    else: C, A, lens = (-7.3, .05, .80), (-2.4, 0, 2.02), 47
    S.cam(np.tile(np.array(C, float), (T, 1)), np.tile(np.array(A, float), (T, 1)), lens, shake=0, ground=g, focus=np.full(T, np.linalg.norm(np.array(C)-[-3.9, 0, 1.2])), ap=.010); p = {k: np.array(v, float) for k, v in (dict(rhex=(-3.35, .10, 0), torr=(-2.5, -1.45, 0), aur=(-3.0, 1.95, 1.75), vex=(-2.9, -1.95, 1.98)) if wide else dict(rhex=(-3.5, .22, 0), torr=(-2.15, -.98, 0), aur=(-3.0, .92, 2.42), vex=(-2.75, -.82, 3.30))).items()}
    L = np.array(C); bl.area(L+[1.2, 2.6, 2.6], (-3.2, .2, 1.2), 2.2, 330, (1, .82, .62)); bl.area(L+[.6, -3.4, 1.2], (-3.0, -.6, 1.4), 2.4, 130, (.62, .74, 1.))
    hero(S, 'rhex', p['rhex'], np.pi+.10, 'rage', g=g, seed=.1, aim=0., guard=.55, hR=np.array([.50, -.40, .42]), qR=ypr(-1.95, 1.16), head=(-.05, .10, .02), jaw=.10, mand=.42, crouch=.05, glow=1.2, sway=.2, thp=.62)
    hero(S, 'torr', p['torr'], np.pi-.30, 'stern', g=g, seed=.6, head=(.12, .05, 0), mand=.55, jaw=.10, glow=1.1, sway=.2)
    flyer(S, 'aurelia', p['aur'], face=np.pi+.42, mood='stern', seed=.2, pitch=.30, roll=-.10, head=(-.15, -.16, 0), freq=1.0, tuck=.30, drift=.2, glow=1.1, wing=.8)
    flyer(S, 'vex', p['vex'], face=np.pi-.40, mood='rage', seed=.45, pitch=-.12, roll=.22, head=(.18, .02, 0), freq=1.0, tuck=.22, drift=.2, glow=1.35, wing=.8, mand=.6, jaw=.25)
    q = np.array([(x, y) for x in np.arange(-1.2, 16, 1.75) for y in np.arange(.9 if x > 1 else 1.7, 13, 1.55)]); r = np.random.default_rng(4); q += r.normal(0, .16, q.shape); xy, yaw, _, _ = still(T, q, np.pi); S.add(Walkers('soldier', xy, yaw, 0*yaw, 0*yaw, g, S.C[0], 60, 5, lv='lo', aim=.55, guard=1., tilt=.8, jaw=.3))
    q = np.array([(x, y) for x in np.arange(.4, 16, 1.95) for y in np.arange(-13, -.8, 1.7)]); q += r.normal(0, .18, q.shape); xy, yaw, _, _ = still(T, q, np.pi); S.add(Walkers('termite', xy, yaw, 0*yaw, 0*yaw, g, S.C[0], 50, 6, mand=.6, tilt=.8))
    n = 150; o = np.c_[r.uniform(2, 26, n), r.uniform(1.2, 15, n), r.uniform(4.2, 17, n)]; o[:, 1] *= .4+o[:, 0]/18; swarm('bee', S, np.tile(o, (T, 1, 1)), q=ypr(np.full((T, n), np.pi+.3)+r.normal(0, .3, n), r.normal(.1, .15, (1, n))+np.zeros((T, n)), np.zeros((T, n))), near=60, seed=3)
    n = 190; o = np.c_[r.uniform(2, 26, n), -r.uniform(1.2, 15, n), r.uniform(4.6, 19, n)]; o[:, 1] *= .4+o[:, 0]/18; swarm('wasp', S, np.tile(o, (T, 1, 1)), q=ypr(np.full((T, n), np.pi-.3)+r.normal(0, .3, n), r.normal(-.15, .2, (1, n))+np.zeros((T, n)), np.zeros((T, n))), near=60, seed=4)
    D = S.dust(); D.burst(np.linspace(-1.5, 0, 12), np.c_[r.uniform(-1, 9, 12), r.uniform(-8, 8, 12), np.full(12, .5)], 8, .9, 2.0, .8, 3., a=.22); S.motes(260, (7, 7, 6)); return S
if __name__ == '__main__':
    kind, out = sys.argv[1:3]; n = int(sys.argv[3]) if len(sys.argv) > 3 else 40; k = float(sys.argv[4]) if len(sys.argv) > 4 else 1.; W, H = ((1920, 1080) if kind == 'thumb' else (1600, 2400)); W, H = int(W*k)//8*8, int(H*k)//8*8; S = scene(kind, W, H); S.begin(); S.post.maxn = 400; f = 12; lk = dict(S.look, dof=(float(S.focus[f]), S.ap), mblur=0., grain=.006, vig=.30); 
    for a in S.actors: a.update(f)
    if S.extra: S.extra(f)
    S.camo.location = S.C[0][f]; S.camo.rotation_quaternion = S.C[1][f]; S.camo.data.lens = S.lensv[f]
    for a in bl.Instancer.all: a.prev = a.cur
    for i in range(n): S.shoot(f, i+1, i == 0, lk)
    im = S.post.finish(bl.Instancer.all, lk, lambda P, x: [e(f, P, x) for e in S.fx], f, False); s = W/1920; cv2.imwrite(out.replace('.jpg', '_clean.png'), im[..., ::-1])
    if kind == 'thumb': big = letters(W, H, [('BUG LIFE', 158*s, 22*s, 800, 112*s, W/2)]); small = letters(W, H, [('WAR OF THE FOUR COLONIES', 50*s, 13*s, 600, 1010*s, W/2)]); im = gild(im, big, small, 50*s, 190*s, s)
    else: s = W/1600; big = letters(W, H, [('BUG LIFE', 250*s, 30*s, 800, 2075*s, W/2)]); small = letters(W, H, [('WAR OF THE FOUR COLONIES', 66*s, 13*s, 600, 2262*s, W/2)]); im = gild(im, big, small, 1970*s, 2180*s, s)
    cv2.imwrite(out, im[..., ::-1], [1, 95]); print('done', out, im.shape)
