"""export.py takes <out.pkl>                 record the leaders' performances from their film shots
export.py blend <out_dir> <takes.pkl>      one .blend per civilisation: armatures, IK handles, actions, film materials
export.py glb <out_dir> <takes.pkl>        one animated .glb per character
export.py scene <out_dir> <sid> [frame]    an editable shot: set, lamps, animated camera, animated heroes, posed crowds"""
import sys, os, pickle; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, bpy, bl, rig, acts, insects as I
from mathutils import Matrix, Quaternion, Vector
from mathx import *
TEAM = {'crimson_legion': ('rhex', 'soldier', 'antwork'), 'earth_kingdom': ('torr', 'termite', 'termwork'), 'black_swarm': ('vex', 'wasp'), 'golden_hive': ('aurelia', 'bee', 'beework')}
TAKES = {'rhex': ('S09', 'S11', 'S38', 'S52'), 'torr': ('S16',), 'vex': ('S04', 'S32', 'S51'), 'aurelia': ('S05', 'S34', 'S37')}
FLY = ('wasp', 'bee')

# ------------------------------------------------------------------ skeleton
def parent(n, has):
    s = n[-2:] if n[-2:] in rig.LEGS else ''; b = n[:-2] if s else n; k = n[-1]
    if n == 'thorax': return 'root'
    if s and b in ('coxa', 'femur', 'tibia', 'tarsus'): return {'coxa': 'thorax', 'femur': 'coxa'+s, 'tibia': 'femur'+s, 'tarsus': 'tibia'+s}[b]
    if n.startswith('fun'): j = int(n[3]); return f'fun{j-1}{k}' if j else 'scape'+k
    if n in ('helm', 'crest', 'crown', 'jaw') or n[:-1] in ('eye', 'lidU', 'lidL', 'mand', 'scape'): return 'head'
    if n[0] == 'g' and n[1:].isdigit(): return f'g{int(n[1:])-1}' if n != 'g1' else 'petiole' if 'petiole' in has else 'thorax'
    return {'sting': max((x for x in has if x[0] == 'g' and x[1:].isdigit()), default='thorax'), 'pollenL': 'tibiaL3', 'pollenR': 'tibiaR3', 'spear': 'tarsusR1', 'shield': 'tarsusL1'}.get(n, 'thorax')
C_ = np.array([[0, 1, 0], [-1, 0, 0], [0, 0, 1.]])                  # bones run along Y, parts along X
def mat(p, q, bone=True): M = np.zeros(p.shape[:-1]+(4, 4)); R = qmat(np.broadcast_to(q, p.shape[:-1]+(4,))); M[..., :3, :3] = R@C_ if bone else R; M[..., :3, 3] = p; M[..., 3, 3] = 1; return M
def quat(R):
    """rotation matrices (...,3,3) -> quaternions wxyz, continuous along the first axis"""
    from scipy.spatial.transform import Rotation; q = Rotation.from_matrix(R.reshape(-1, 3, 3)).as_quat().reshape(R.shape[:-2]+(4,))[..., [3, 0, 1, 2]]; s = np.where((q[1:]*q[:-1]).sum(-1) < 0, -1, 1); return np.concatenate([q[:1], q[1:]*np.cumprod(s, 0)[..., None]])
def wing1(o, kit, fold): o['wing'] = (np.zeros(np.shape(o['pos'])[:-1]+(1,))+.12, fold); return o
def rest(kit): p = acts.ground_pose(kit, np.zeros((1, 3)), np.zeros(1), np.zeros(1), np.zeros(1), acts.flat0, blink=np.zeros(1)); return wing1(p, kit, 0.) if I.KITS[kit][0] in FLY else p
def names(kit, R): return acts.part_list(kit, rig.solve(kit, rest(kit)), R)
def order(P, par):
    o = []
    while len(o) < len(P): o += [n for n in P if n not in o and (par[n] in o or par[n] == 'root')]
    return o

# ------------------------------------------------------------------ clips (60 fps)
def clips(kit):
    sp = I.KITS[kit][0]; out = {}; Z3 = lambda n: np.zeros((n, 3)); lim = lambda n: np.arange(n)/60
    def ground(n, phase, amp, **k): t = lim(n); o = acts.ground_pose(kit, Z3(n), np.zeros(n), phase, np.broadcast_to(amp, (n,)).astype(float), acts.flat0, t=t, **k); return wing1(o, kit, 1.) if sp in FLY else o
    w = lambda n, f, a=1., p=0.: a*np.sin(2*np.pi*(f*np.arange(n)/n+p)); talk = lambda n: np.clip(.45+.40*np.sin(np.arange(n)/60*21)+.25*np.sin(np.arange(n)/60*34+1), 0, 1)*(np.sin(np.arange(n)/60*5.2) > -.75)
    n = 240; out['idle'] = ground(n, np.zeros(n), 0., head=np.stack([w(n, 1, .10), -.03+w(n, 2, .03), w(n, 1, .03, .3)], -1), mand=.12+w(n, 2, .05), gas=np.stack([w(n, 1, .03), -.04+w(n, 3, .025)], -1), ant=np.stack([np.stack([.50+w(n, 3, .10), .72+w(n, 4, .10), .5+w(n, 5, .12)], -1), np.stack([.50+w(n, 4, .10, .4), .72+w(n, 3, .10, .2), .5+w(n, 5, .12, .6)], -1)], -2))
    n = 48; out['walk'] = ground(n, np.arange(n)/n, .7); n = 24; out['run'] = ground(n, np.arange(n)/n, 1.15, lean=.35, mand=.25)
    n = 150; t = np.arange(n)/60; out['talk'] = ground(n, np.zeros(n), 0., jaw=talk(n), mand=.12+.25*talk(n), head=np.stack([.14*np.sin(t*2.1), -.05+.08*np.sin(t*4.7), .06*np.sin(t*1.6)], -1), tilt=.35+.2*np.sin(t*2.3), lids=np.stack([.78+.12*np.sin(t*1.9), .7+0*t], -1))
    n = 54; u = np.arange(n)/n; hit = bump(u, .45, .10); wind = bump(u, .22, .10)
    out['attack'] = ground(n, np.zeros(n), 0., mand=.15+.75*wind+.05*hit-.10*hit, head=np.stack([0*u, .16*wind-.22*hit, 0*u], -1), hx=np.stack([-.05*wind+.14*hit, .02*wind], -1), tilt=.7+0*u, aim=sstep(0, .2, u)*sstep(1, .85, u), thrust=hit, guard=.5+.5*sstep(0, .2, u)*sstep(1, .85, u), lean=.5*hit, jaw=.5*hit)
    n = 72; u = np.arange(n)/n; out['fall'] = ground(n, np.zeros(n), 0., die=sstep(.05, .7, u))
    if sp in FLY:
        def air(n, pit, freq, **k):
            t = lim(n); q = ypr(0*t, pit+0*t, k.pop('bank', 0*t)); o = acts.fly_pose(kit, np.stack([0*t, 0*t, 2.+0*t], -1), q, t, ghosts=1, freq=freq, **k); return o
        n = 60; out['hover'] = air(n, .30, 15., tuck=.35); out['fly'] = air(n, -.05, 20., tuck=.75); n = 60; u = np.arange(n)/n; out['dive'] = air(n, -.75*bump(u, .5, .22), 20., tuck=.8, sting=bump(u, .55, .12))
    return out
def recorded(kit, takes):
    return {f'film_{s}': A for (k, s), A in takes.items() if k == kit}

# ------------------------------------------------------------------ build one character
def character(kit, lv, takes, col, simple=False, x=0., only=False, f0=1, P=None, sc=None, tag=''):
    R = acts.Lib.raw(kit, lv); sc = I.SCALE[kit] if sc is None else sc; A0 = rig.solve(kit, rest(kit), sc); P = names(kit, R) if P is None else [n for n in P if n in A0 and rig.part_mesh(n) in R]; par = {n: parent(n, P) for n in P}; O = order(P, par); M0 = {n: mat(A0[n][0][0], A0[n][1][0] if np.ndim(A0[n][1]) > 1 else A0[n][1]) for n in P}; M0['root'] = np.eye(4)
    ad = bpy.data.armatures.new(kit+tag+'_rig'); ob = bpy.data.objects.new(kit+tag+'_rig', ad); col.objects.link(ob); ob.location = (x, 0, 0); ad.display_type = 'STICK'; ob.show_in_front = True; bpy.context.view_layer.objects.active = ob; bpy.ops.object.mode_set(mode='EDIT'); L = {}
    e = ad.edit_bones.new('root'); e.head = (0, 0, 0); e.tail = (0, .5, 0)
    for n in O:
        ext = float(np.ptp(R[rig.part_mesh(n)]['v'][:, 0])) if rig.part_mesh(n) in R else .2; e = ad.edit_bones.new(n); e.head = (0, 0, 0); e.tail = (0, max(.05, min(ext, .6))*sc, 0); e.matrix = Matrix(M0[n].tolist()); e.parent = ad.edit_bones[par[n]]; L[n] = e.length
    for s in rig.LEGS: h = A0['tarsus'+s][0][0]; e = ad.edit_bones.new('ik_'+s); e.head = h; e.tail = h+np.array([0, 0, .18*sc]); e.parent = ad.edit_bones['root']; e.use_deform = False
    bpy.ops.object.mode_set(mode='OBJECT')
    for s in rig.LEGS: c = ob.pose.bones['tibia'+s].constraints.new('IK'); c.target = ob; c.subtarget = 'ik_'+s; c.chain_count = 2; c.influence = 0.; c.name = 'foot IK (raise influence to pose by hand)'
    for b in ob.pose.bones: b.rotation_mode = 'QUATERNION'
    # skin: every plate follows exactly one bone -----------------------
    V, N, T, Cc, U, Mi, W, Ti, L0 = ([] for _ in range(9)); k = 0; tint = acts.tints(kit, P)[0]
    for i, n in enumerate(P):
        m = R[rig.part_mesh(n)]; q = A0[n][1][0] if np.ndim(A0[n][1]) > 1 else A0[n][1]; v = m['v']; c = np.asarray(m.get('c', np.ones((len(v), 3), 'f4')), 'f4').copy()
        if simple and n.startswith('eye'):
            a = np.arccos(np.clip(v[:, 0]/np.linalg.norm(v, axis=1), -1, 1))[:, None]; ir = tint[i, :3]*(1-.94*sstep(.46, 1.12, a))*(1+.6*sstep(.30, .42, a)*sstep(.80, .44, a)); c = np.where(a < .33, .004, ir).astype('f4')
        elif simple: c = c*tint[i, :3]
        V.append(qrot(q, v*sc)+A0[n][0][0]); N.append(qrot(q, m['n'])); T.append(m['t']+k); Cc.append(c); U.append(m['uv'] if 'uv' in m and len(m['uv']) == len(v) else np.zeros((len(v), 2), 'f4')); Mi.append(m.get('m', np.zeros(len(m['t']), 'i4'))); W.append(np.full(len(v), i)); Ti.append(np.tile(tint[i], (len(v), 1))); L0.append(v); k += len(v)
    m = dict(v=np.concatenate(V).astype('f4'), n=np.concatenate(N).astype('f4'), t=np.concatenate(T).astype('i4'), c=np.concatenate(Cc).astype('f4'), uv=np.concatenate(U).astype('f4'), m=np.concatenate(Mi).astype('i4')); W = np.concatenate(W); me = bl.to_mesh(kit+'_body', m, simple_mats() if simple else None)
    if not simple:
        a = me.attributes.new('tint', 'FLOAT_COLOR', 'POINT'); a.data.foreach_set('color', np.concatenate(Ti).astype('f4').ravel()); a = me.attributes.new('part_co', 'FLOAT_VECTOR', 'POINT'); a.data.foreach_set('vector', np.concatenate(L0).astype('f4').ravel())
    body = bpy.data.objects.new(kit+'_body', me); col.objects.link(body); body.parent = ob; body.modifiers.new('rig', 'ARMATURE').object = ob
    for i, n in enumerate(P): body.vertex_groups.new(name=n).add(np.flatnonzero(W == i).tolist(), 1., 'REPLACE')
    # actions ----------------------------------------------------------
    A_ = {**({} if only else {n: rig.solve(kit, p) for n, p in clips(kit).items()}), **recorded(kit, takes)}; inv0 = {n: np.linalg.inv(np.linalg.inv(M0[par[n]])@M0[n]) for n in P}; ob.animation_data_create(); first = None
    for name, A in A_.items():
        T_ = len(A['thorax'][0]); W_ = {'root': np.broadcast_to(np.eye(4), (T_, 4, 4))}; W_.update({n: mat(A[n][0], A[n][1]) for n in P if n in A}); act = bpy.data.actions.new(f'{kit}_{name}'); act.use_fake_user = True; ob.animation_data.action = act; fr = np.arange(T_, dtype='f4')+f0
        loop = name in ('idle', 'walk', 'run', 'hover', 'fly')
        for n in P:
            if n not in W_: continue
            B = inv0[n]@np.linalg.inv(W_[par[n]] if par[n] in W_ else W_['root'])@W_[n]; keys(act, ob, f'pose.bones["{n}"].location', B[:, :3, 3], fr, 2e-4, loop); keys(act, ob, f'pose.bones["{n}"].rotation_quaternion', quat(B[:, :3, :3]), fr, 1e-4, loop, (1, 0, 0, 0))
        act.frame_range = (f0, f0+T_-1); act.use_cyclic = loop; tr = ob.animation_data.nla_tracks.new(); tr.name = name; st = tr.strips.new(name, int(f0), act); tr.mute = name != 'idle' and not only; first = first or act
    ob.animation_data.action = first; return ob, body, sorted(A_)
def keys(act, ob, path, v, fr, tol, loop, base=None):
    base = np.zeros(v.shape[1]) if base is None else np.asarray(base, float); d = np.abs(v-v[:1]).max()
    if np.abs(v-base).max() < tol: return
    if d < tol: v, fr = v[:1], fr[:1]
    elif len(fr) > 60 and not loop: ix = np.unique(np.r_[np.arange(0, len(fr), 2), len(fr)-1]); v, fr = v[ix], fr[ix]       # 30 keys a second is plenty for long takes
    for i in range(v.shape[1]):
        f = act.fcurve_ensure_for_datablock(ob, path, index=i); k = f.keyframe_points; k.add(len(fr)); co = np.empty(len(fr)*2, 'f4'); co[::2] = fr; co[1::2] = v[:, i]; k.foreach_set('co', co); k.foreach_set('interpolation', np.full(len(fr), 1, 'i4')); f.update()
_sm = {}
def simple_mats():
    """plain metal/rough materials with painted colour, for game engines"""
    if _sm: return list(_sm.values())
    P_ = dict(chitin=(.33, 0), hair=(.8, 0), shell=(.30, .5), leaf=(.55, 0), wood=(.72, 0), eye=(.14, 0), wing=(.2, 0), soft=(.45, 0), gold=(.28, .92), clay=(.9, 0), glow=(.8, 0), fur=(.85, 0))
    for k in I.MATS:
        m = bpy.data.materials.new('bug_'+k); m.use_nodes = True; n = m.node_tree; b = next(x for x in n.nodes if x.type == 'BSDF_PRINCIPLED'); c = n.nodes.new('ShaderNodeVertexColor'); c.layer_name = 'Col'; r, me = P_[k]; b.inputs['Roughness'].default_value = r; b.inputs['Metallic'].default_value = me; n.links.new(c.outputs[0], b.inputs['Base Color'])
        if k == 'wing':
            tx = n.nodes.new('ShaderNodeTexImage'); tx.image = wing_image(); mx = n.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'; mx.inputs[0].default_value = 1; n.links.new(tx.outputs[0], mx.inputs[6]); n.links.new(c.outputs[0], mx.inputs[7]); n.links.new(mx.outputs[2], b.inputs['Base Color']); n.links.new(tx.outputs[1], b.inputs['Alpha']); m.surface_render_method = 'BLENDED'
        _sm[k] = m
    return list(_sm.values())
def wing_image():
    import cv2; f = f'{os.environ["BL_CACHE"]}/wing_rgba.png'
    if not os.path.exists(f): a = cv2.resize(cv2.imread(f'{os.environ["BL_TEX"]}/wing.png', 0), (512, 512), interpolation=cv2.INTER_AREA)/255.; v = np.clip((a-.25)/.55, 0, 1)[..., None]; cv2.imwrite(f, (np.concatenate([1-.82*v]*3+[.34+.62*v], 2)*255).astype('u1'))
    return bpy.data.images.load(f, check_existing=True)
def local_materials(mats=None):
    """film materials read colour tint and part coordinates from the instancer; on a rig they come from the mesh"""
    for m in (bpy.data.materials if mats is None else mats):
        if not m.node_tree: continue
        nt = m.node_tree
        for n in list(nt.nodes):
            if n.type == 'ATTRIBUTE' and n.attribute_name == 'tint': n.attribute_type = 'GEOMETRY'
            if n.type == 'TEX_COORD' and n.outputs['Object'].is_linked:
                a = nt.nodes.new('ShaderNodeAttribute'); a.attribute_name = 'part_co'; a.location = n.location
                for l in list(n.outputs['Object'].links): nt.links.new(a.outputs['Vector'], l.to_socket)

# ------------------------------------------------------------------ commands
def fresh(): bpy.ops.wm.read_factory_settings(use_empty=True); acts.Lib.clear(); bl._mats.clear(); _sm.clear(); s = bpy.context.scene; s.render.fps = 60; return s
def takes(out):
    import render; render.load(); got = {}; H0 = acts.Hero.__init__; rec = []
    def init(s, *a, **k): H0(s, *a, **k); rec.append(s)
    acts.Hero.__init__ = init
    for kit, shots in TAKES.items():
        for sid in shots:
            rec.clear(); S, a = render.build(sid, 960, 540); b = [h for h in rec if h.kit == kit and not h.many]
            if not b: print('no take of', kit, 'in', sid); continue
            A = {n: (np.asarray(p, 'f4'), np.broadcast_to(q, p.shape[:-1]+(4,)).astype('f4')) for n, (p, q) in b[0].A.items() if n != '_tail' and np.ndim(p) == 2 and len(p) > 1}; o = A['thorax'][0][0]*[1, 1, 0]
            for w in list(A):                       # keep one of the shutter ghosts per wing
                if w.startswith('wing') and w[-1] != '0': A.pop(w)
            got[kit, sid] = {n: ((p-o).astype('f4'), q) for n, (p, q) in A.items()}; print(kit, sid, len(A['thorax'][0]), 'frames', flush=True)
    pickle.dump(got, open(out, 'wb'), 5)
def dress(s):
    w = bpy.data.worlds.new('studio'); s.world = w; w.use_nodes = True; b = next(n for n in w.node_tree.nodes if n.type == 'BACKGROUND'); b.inputs[0].default_value = (.55, .62, .70, 1); b.inputs[1].default_value = .6
    bl.sun((-.5, .6, -.75), 4.0, (1, .86, .66), .03); c = bpy.data.cameras.new('camera'); c.lens = 50; o = bpy.data.objects.new('camera', c); s.collection.objects.link(o); o.location = (9.5, -7.5, 3.4); o.rotation_euler = (Vector((0, 0, .6))-o.location).to_track_quat('-Z', 'Y').to_euler(); s.camera = o; s.render.engine = 'CYCLES'; s.cycles.samples = 64; s.cycles.use_denoising = True; s.render.resolution_x, s.render.resolution_y = 1920, 1080; s.frame_start, s.frame_end = 1, 240
    me = bpy.data.meshes.new('floor'); me.from_pydata([(-40, -40, 0), (40, -40, 0), (40, 40, 0), (-40, 40, 0)], [], [(0, 1, 2, 3)]); f = bpy.data.objects.new('floor', me); s.collection.objects.link(f)
def pack():
    for im in bpy.data.images:
        if im.filepath and not im.packed_file and im.source == 'FILE':
            if max(im.size) > 1024 and '_h' not in im.name: im.scale(im.size[0]*1024//max(im.size), im.size[1]*1024//max(im.size))
            im.pack()
def save(f): bpy.ops.outliner.orphans_purge(do_recursive=True); pack(); bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(f), compress=True); b = os.path.abspath(f)+'1'; os.path.exists(b) and os.remove(b); print(f, f'{os.path.getsize(f)/1e6:.1f} MB', flush=True)
if __name__ == '__main__':
    cmd, out = sys.argv[1:3]
    if cmd == 'takes': takes(out); sys.exit()
    os.makedirs(out, exist_ok=True)
    if cmd in ('blend', 'glb'):
        T = pickle.load(open(sys.argv[3], 'rb')); only = sys.argv[4].split(',') if len(sys.argv) > 4 else None
    if cmd == 'blend':
        for team, kits in TEAM.items():
            if only and team not in only: continue
            s = fresh(); dress(s)
            for i, k in enumerate(kits): c = bpy.data.collections.new(k); s.collection.children.link(c); _, _, a = character(k, 'hi' if k in TAKES else 'lo', T, c, x=0.); bpy.data.objects[k+'_rig'].location = (0, (i-(len(kits)-1)/2)*3.2, 0); print(k, a, flush=True)
            local_materials(); save(f'{out}/{team}.blend')
    if cmd == 'glb':
        for k in (only or I.KITS):
            s = fresh(); ob, body, a = character(k, 'lo', T, s.collection, simple=True); f = f'{out}/{k}.glb'
            for tr in ob.animation_data.nla_tracks: tr.mute = False
            ob.animation_data.action = None; bpy.ops.export_scene.gltf(filepath=f, export_format='GLB', export_animation_mode='NLA_TRACKS', export_force_sampling=False, export_optimize_animation_size=True, export_vertex_color='MATERIAL', export_yup=True, export_apply=False, export_def_bones=True); print(k, a, f'{os.path.getsize(f)/1e6:.1f} MB', flush=True)
    if cmd == 'scene':
        import render; render.load(); sid = sys.argv[3]; H0 = acts.Hero.__init__; rec = []
        def init(s, *a, **k): H0(s, *a, **k); rec.append((s, k.get('lv', a[2] if len(a) > 2 else 'hi'), k.get('sc', a[3] if len(a) > 3 else None)))
        acts.Hero.__init__ = init; import sets; from lite import simplify; add0 = sets.add
        def add(name, m, mat, col=None): n = len(m['t']); return add0(name, simplify(m, int(n*.38)) if n > 60000 and name != 'ground' else m, mat, col)      # litter at a third of film density of triangles
        sets.add = add; S, a = render.build(sid, 1920, 1080); f = int(sys.argv[4]) if len(sys.argv) > 4 else S.T//2; s = bpy.context.scene
        for x in S.actors: x.update(f)
        if S.extra: S.extra(f)
        for i in bl.Instancer.all:                      # crowds stand still in this file: keep only the poses they use
            used = set(np.unique(i.pm.attributes['idx'].data.foreach_get('value', b_ := np.zeros(i.N, 'i4')) or b_).tolist()); none = bpy.data.meshes.new('unused')
            for j, o in enumerate(sorted(i.lib.objects, key=lambda o: o.name)):
                if j not in used: o.data = none
        heroes = bpy.data.collections.new('heroes'); s.collection.children.link(heroes); lm = {}
        for n, (h, lv, sc) in enumerate(rec):           # leaders become real rigs that replay the whole take
            if h.many or h.T < 2: continue
            A = {k: (np.asarray(p, float), np.broadcast_to(q, p.shape[:-1]+(4,))) for k, (p, q) in h.A.items() if k != '_tail' and np.ndim(p) == 2 and not (k.startswith('wing') and k[-1] != '0')}
            ob, body, _ = character(h.kit, 'lo', {(h.kit, sid): A}, heroes, only=True, f0=a, P=[k for k in h.parts if k in A], sc=None if sc is None or np.ndim(sc) else sc, tag=f'_{n}'); h.ins.ob.hide_render = h.ins.ob.hide_viewport = True
            for sl in body.material_slots: k = sl.material.name; lm[k] = lm.get(k) or sl.material.copy(); sl.material = lm[k]
            for k, o in enumerate(h.ins.lib.objects): o.data = bpy.data.meshes.new('unused')
        local_materials(lm.values())
        for m in bpy.data.meshes:                       # smooth plates do not need stored normals
            if 'custom_normal' in m.attributes and not m.name.endswith('_body') and len(m.polygons) > 3000: m.attributes.remove(m.attributes['custom_normal'])
        C, q = S.C; cam = S.camo; cam.rotation_mode = 'QUATERNION'; cam.animation_data_clear(); act = bpy.data.actions.new(sid+'_camera'); cam.animation_data_create().action = act; fr = np.arange(S.T, dtype='f4')+a; keys(act, cam, 'location', C, fr, 1e-6, True); keys(act, cam, 'rotation_quaternion', q, fr, 1e-6, True, (1, 0, 0, 0)); s.frame_start, s.frame_end = a, a+S.T-1; s.frame_set(a+f); s.render.fps = 60; s.name = sid; im = s.render.image_settings; im.media_type = 'IMAGE'; im.file_format = 'PNG'; s.render.filepath = '//'+sid+'_'; s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = 1920, 1080, 100; s.cycles.samples = 64; s.cycles.use_denoising = True; save(f'{out}/{sid}.blend')
