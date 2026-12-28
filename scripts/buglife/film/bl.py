"""Blender layer: meshes, materials, numpy-driven instancers and Cycles set-up."""
import bpy, numpy as np, os, warnings
warnings.filterwarnings('ignore', category=DeprecationWarning)
import insects

TEX = os.environ.get('BL_TEX', '/tmp/bltex')
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True); _mats.clear(); Instancer.all.clear(); Instancer.next_pid = 1
_mats = {}

# ---------------------------------------------------------------- node sugar
class N:
    def __init__(s, nt): s.nt = nt
    def new(s, t, **k):
        n = s.nt.nodes.new(t)
        for a, v in k.items(): setattr(n, a, v)
        return n
    def link(s, a, b): s.nt.links.new(a, b); return b
    def set(s, sock, v):
        if hasattr(v, 'links'): s.nt.links.new(v, sock)
        else: sock.default_value = v
    def math(s, op, a, b=None, c=None, clamp=False):
        n = s.new('ShaderNodeMath', operation=op, use_clamp=clamp); s.set(n.inputs[0], a)
        if b is not None: s.set(n.inputs[1], b)
        if c is not None: s.set(n.inputs[2], c)
        return n.outputs[0]
    def mix(s, a, b, f, mode='MIX'):
        n = s.new('ShaderNodeMix', data_type='RGBA', blend_type=mode); s.set(n.inputs[0], f); s.set(n.inputs[6], a); s.set(n.inputs[7], b); return n.outputs[2]
    def rng(s, v, a, b, c=0., d=1., smooth=True):
        n = s.new('ShaderNodeMapRange', interpolation_type='SMOOTHSTEP' if smooth else 'LINEAR')
        for i, x in enumerate((v, a, b, c, d)): s.set(n.inputs[i], x)
        return n.outputs[0]
    def attr(s, name, kind='GEOMETRY'): return s.new('ShaderNodeAttribute', attribute_type=kind, attribute_name=name)
    def img(s, name, vec=None, noncol=False, ext='REPEAT', box=False):
        n = s.new('ShaderNodeTexImage', extension=ext); p = name if os.path.isabs(name) else f'{TEX}/{name}'; n.image = bpy.data.images.load(p, check_existing=True)
        if noncol: n.image.colorspace_settings.name = 'Non-Color'
        if box: n.projection = 'BOX'; n.projection_blend = .3
        if vec is not None: s.set(n.inputs[0], vec)
        return n
    def noise(s, vec, scale, detail=2., rough=.55, dist=0.):
        n = s.new('ShaderNodeTexNoise'); s.set(n.inputs['Vector'], vec); n.inputs['Scale'].default_value = scale; n.inputs['Detail'].default_value = detail; n.inputs['Roughness'].default_value = rough; n.inputs['Distortion'].default_value = dist; return n.outputs[0]
    def bump(s, h, strength=.3, dist=.02): n = s.new('ShaderNodeBump'); n.inputs['Strength'].default_value = strength; n.inputs['Distance'].default_value = dist; s.set(n.inputs['Height'], h); return n.outputs[0]

def new_mat(name, displacement=False):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear(); n = N(nt)
    out = n.new('ShaderNodeOutputMaterial'); n.out = out
    for a in ('pid', 'phash'):
        o = n.new('ShaderNodeOutputAOV'); o.aov_name = a; n.link(n.attr(a, 'INSTANCER').outputs['Fac'], o.inputs['Value'])
    m.use_backface_culling = False
    try: m.cycles.use_bump_map_correction = False
    except Exception: pass
    return m, n
def principled(n, **k):
    p = n.new('ShaderNodeBsdfPrincipled')
    for a, v in k.items():
        a = {'color': 'Base Color', 'rough': 'Roughness', 'metal': 'Metallic', 'spec': 'Specular IOR Level', 'normal': 'Normal', 'coat': 'Coat Weight', 'coat_rough': 'Coat Roughness', 'sss': 'Subsurface Weight', 'emit': 'Emission Color', 'emit_s': 'Emission Strength', 'sheen': 'Sheen Weight', 'alpha': 'Alpha', 'trans': 'Transmission Weight', 'sheen_tint': 'Sheen Tint', 'sheen_rough': 'Sheen Roughness'}[a]
        n.set(p.inputs[a], v)
    return p

def finish(n, sh, col, trans=0., opaque=None):
    """camera rays see the full material; bounce rays get a plain one of the same average colour (half the cost)"""
    lp = n.new('ShaderNodeLightPath'); d = n.new('ShaderNodeBsdfDiffuse'); n.set(d.inputs[0], col); a = d
    if trans: t = n.new('ShaderNodeBsdfTranslucent'); n.set(t.inputs[0], col); a = n.new('ShaderNodeMixShader'); a.inputs[0].default_value = trans; n.link(d.outputs[0], a.inputs[1]); n.link(t.outputs[0], a.inputs[2])
    if opaque is not None: tp = n.new('ShaderNodeBsdfTransparent'); b = n.new('ShaderNodeMixShader'); n.set(b.inputs[0], opaque); n.link(tp.outputs[0], b.inputs[1]); n.link(a.outputs[0], b.inputs[2]); a = b
    mx = n.new('ShaderNodeMixShader'); n.link(lp.outputs['Is Camera Ray'], mx.inputs[0]); n.link(a.outputs[0], mx.inputs[1]); n.link(sh.outputs[0], mx.inputs[2]); n.link(mx.outputs[0], n.out.inputs[0])
_avg = {}
def avgcol(name):
    """mean linear colour of a texture"""
    if name not in _avg: import cv2; x = cv2.imread(f'{TEX}/{name}')[::4, ::4, ::-1]/255.; _avg[name] = tuple(np.where(x < .04045, x/12.92, ((x+.055)/1.055)**2.4).mean((0, 1)))
    return _avg[name]
def slopemap(name):
    """height map -> tileable slope map (d/du, d/dv per texture width, scaled to 8 bit), cached beside it"""
    import cv2; p = f'{TEX}/{name[:-4]}_s.png'; q = p[:-4]+'.npy'
    if not os.path.exists(q):
        h = cv2.imread(f'{TEX}/{name}', 0).astype('f4')/255; h = cv2.GaussianBlur(np.pad(h, 8, 'wrap'), (0, 0), .7)[8:-8, 8:-8]; W = h.shape[1]; gx = (np.roll(h, -1, 1)-np.roll(h, 1, 1))*W/2; gy = -(np.roll(h, -1, 0)-np.roll(h, 1, 0))*W/2; k = float(np.percentile(np.abs(np.stack([gx, gy])), 99.8)); im = np.stack([np.full_like(gx, .5), gy/k*.5+.5, gx/k*.5+.5], -1); t = f'{p}.{os.getpid()}.png'; cv2.imwrite(t, (np.clip(im, 0, 1)*255+.5).astype('u1')); os.replace(t, p); np.save(q[:-4]+f'.{os.getpid()}.npy', k); os.replace(q[:-4]+f'.{os.getpid()}.npy', q)
    return os.path.basename(p), float(np.load(q))
def insect_mats(lod=False):
    """lod: crowd versions without the microscopic relief that only close-ups resolve"""
    sfx = '_far' if lod else ''
    if 'chitin'+sfx in _mats: return [_mats[k+sfx] for k in insects.MATS]
    for k in insects.MATS:
        m, n = new_mat(k+sfx); col = n.attr('Col').outputs['Color']; tint = n.attr('tint', 'INSTANCER'); c = n.mix(col, tint.outputs['Color'], 1., 'MULTIPLY'); ob = n.new('ShaderNodeTexCoord').outputs['Object']; simple = dict(col=c)
        if lod and k in ('chitin', 'shell', 'wood', 'clay', 'gold', 'soft'):
            q = dict(chitin=dict(rough=.34, spec=.5, coat=.2, coat_rough=.16), shell=dict(metal=.5, rough=.32, coat=.6, coat_rough=.1), wood=dict(rough=.72, spec=.3), clay=dict(rough=.88, spec=.2), gold=dict(metal=.92, rough=.3), soft=dict(rough=.42, spec=.4, coat=.2, coat_rough=.2))[k]; sh = principled(n, color=c, **q)
        elif k == 'chitin':
            h = n.noise(ob, 85., 2.); sh = principled(n, color=c, rough=n.rng(h, .3, .75, .24, .46), spec=.5, coat=.22, coat_rough=.16, normal=n.bump(h, .22, .010))
        elif k in ('hair', 'fur'):
            d = n.new('ShaderNodeBsdfDiffuse'); n.set(d.inputs[0], c); t = n.new('ShaderNodeBsdfTranslucent'); n.set(t.inputs[0], c); sh = n.new('ShaderNodeMixShader'); sh.inputs[0].default_value = .38; n.link(d.outputs[0], sh.inputs[1]); n.link(t.outputs[0], sh.inputs[2])
        elif k == 'shell':
            lw = n.new('ShaderNodeLayerWeight'); lw.inputs[0].default_value = .35; f = lw.outputs['Facing']; h = n.noise(ob, 48., 2.); irid = n.mix(c, n.mix(c, (2.6, 1.2, 3.4, 1), 1., 'MULTIPLY'), f)
            sh = principled(n, color=irid, metal=.55, rough=n.rng(h, .3, .8, .22, .42), coat=.7, coat_rough=.08, normal=n.bump(h, .18, .010))
        elif k == 'leaf':
            p = principled(n, color=c, rough=.55, spec=.35); t = n.new('ShaderNodeBsdfTranslucent'); n.set(t.inputs[0], n.mix(c, (1.7, 1.25, .8, 1), 1., 'MULTIPLY')); sh = n.new('ShaderNodeMixShader'); sh.inputs[0].default_value = .32; n.link(p.outputs[0], sh.inputs[1]); n.link(t.outputs[0], sh.inputs[2])
        elif k == 'wood':
            h = n.noise(ob, 40., 3.); sh = principled(n, color=c, rough=.72, spec=.3, normal=n.bump(h, .5, .012))
        elif k == 'clay':
            h = n.noise(ob, 38., 3.); sh = principled(n, color=c, rough=.88, spec=.2, normal=n.bump(h, .6, .016))
        elif k == 'soft':
            sh = principled(n, color=c, rough=.42, spec=.4, emit=c, emit_s=.05, coat=.25, coat_rough=.2)
        elif k == 'gold':
            h = n.noise(ob, 60., 2.); sh = principled(n, color=c, metal=.92, rough=n.rng(h, .3, .7, .20, .40), normal=n.bump(h, .15, .008))
        elif k == 'glow':
            sh = n.new('ShaderNodeEmission'); n.set(sh.inputs[0], c); n.set(sh.inputs[1], tint.outputs['Alpha'])
        elif k == 'eye':                          # compound eye: faceted lens, iris glow and pseudopupil
            nv = n.new('ShaderNodeVectorMath', operation='NORMALIZE'); n.link(ob, nv.inputs[0]); sx = n.new('ShaderNodeSeparateXYZ'); n.link(nv.outputs[0], sx.inputs[0]); ang = n.math('ARCCOSINE', n.math('MINIMUM', sx.outputs[0], .9999))
            v = n.new('ShaderNodeTexVoronoi', feature='DISTANCE_TO_EDGE'); n.link(nv.outputs[0], v.inputs['Vector']); v.inputs['Scale'].default_value = 13.; v.inputs['Randomness'].default_value = .62; cell = n.rng(v.outputs['Distance'], .0, .11)
            iris = n.mix(tint.outputs['Color'], n.mix(tint.outputs['Color'], (.06, .03, .035, 1), 1., 'MULTIPLY'), n.rng(ang, .46, 1.12)); iris = n.mix(n.mix(iris, (.16, .13, .13, 1), 1., 'MULTIPLY'), iris, cell)
            ring = n.math('MULTIPLY', n.rng(ang, .30, .42), n.rng(ang, .80, .44)); iris = n.mix(iris, n.mix(iris, (1.7, 1.55, 1.3, 1), 1., 'MULTIPLY'), ring); pc = n.mix((.004, .003, .004, 1), iris, n.rng(ang, .30, .36))
            sh = principled(n, color=pc, rough=.22, coat=1., coat_rough=.03, spec=.6, emit=pc, emit_s=n.math('MULTIPLY', tint.outputs['Alpha'], n.rng(ang, .34, .5, 0., .28)), normal=n.bump(cell, .12, .004))
        elif k == 'wing':
            uv = n.new('ShaderNodeTexCoord').outputs['UV']; tx = n.img('wing.png', uv, True, 'EXTEND'); a = n.rng(tx.outputs['Color'], .25, .8); film = n.mix(c, n.mix(c, (.10, .06, .04, 1), 1., 'MULTIPLY'), a)
            g = principled(n, color=film, rough=.18, spec=.8, coat=.6, coat_rough=.1); tr = n.new('ShaderNodeBsdfTranslucent'); n.set(tr.inputs[0], film); mx = n.new('ShaderNodeMixShader'); mx.inputs[0].default_value = .5; n.link(g.outputs[0], mx.inputs[1]); n.link(tr.outputs[0], mx.inputs[2])
            tp = n.new('ShaderNodeBsdfTransparent'); sh = n.new('ShaderNodeMixShader'); n.set(sh.inputs[0], n.math('MULTIPLY', n.rng(a, 0., 1., .40, 1.), tint.outputs['Alpha'])); n.link(tp.outputs[0], sh.inputs[1]); n.link(mx.outputs[0], sh.inputs[2]); simple.update(trans=.5, opaque=n.math('MULTIPLY', tint.outputs['Alpha'], .55))
        if k in ('hair', 'fur', 'leaf'): simple['trans'] = .35
        if k == 'eye': simple['col'] = tint.outputs['Color']
        if k == 'glow': n.link(sh.outputs[0], n.out.inputs[0])
        else: finish(n, sh, **simple)
        _mats[k+sfx] = m
    return [_mats[k+sfx] for k in insects.MATS]

def to_mesh(name, m, mats=None, lod=False):
    """numpy mesh dict -> bpy mesh with colour, uv, custom normals and only the materials it uses"""
    me = bpy.data.meshes.new(name); v, t = m['v'], m['t']; me.vertices.add(len(v)); me.vertices.foreach_set('co', v.astype('f4').ravel()); me.loops.add(len(t)*3); me.loops.foreach_set('vertex_index', t.astype('i4').ravel())
    me.polygons.add(len(t)); me.polygons.foreach_set('loop_start', np.arange(0, len(t)*3, 3, dtype='i4')); me.polygons.foreach_set('use_smooth', np.ones(len(t), bool))
    allm = insect_mats(lod) if mats is None else mats; mi = m.get('m', np.zeros(len(t), 'i4')); used = np.unique(mi); remap = np.zeros(int(used.max())+1, 'i4')
    for i, u in enumerate(used): me.materials.append(allm[u]); remap[u] = i
    me.polygons.foreach_set('material_index', remap[mi].astype('i4'))
    c = m.get('c', np.ones((len(v), 3), 'f4')); a = me.attributes.new('Col', 'FLOAT_COLOR', 'POINT'); a.data.foreach_set('color', np.concatenate([c, np.ones((len(v), 1), 'f4')], 1).astype('f4').ravel())
    if 'uv' in m: u = me.uv_layers.new(name='UVMap'); u.uv.foreach_set('vector', m['uv'][t.ravel()].astype('f4').ravel())
    me.update(calc_edges=True); me.normals_split_custom_set_from_vertices(m['n'].astype('f4')); return me

def obj(name, me, col=None): o = bpy.data.objects.new(name, me); (col or bpy.context.scene.collection).objects.link(o); return o

class Instancer:
    """draws N posed parts from a library of meshes; arrays are pushed straight into point attributes"""
    all = []; next_pid = 1
    def __init__(s, name, meshes, N):
        s.name, s.N = name, N; s.names = [m.name for m in meshes]; lib = bpy.data.collections.new(name+'_lib'); s.lib = lib; s.pid0 = Instancer.next_pid; Instancer.next_pid += N
        for i, me in enumerate(meshes): lib.objects.link(bpy.data.objects.new(f'{name}_{i:04d}', me))
        pm = bpy.data.meshes.new(name+'_pts'); pm.vertices.add(N); s.pm = pm
        for a, t in (('idx', 'INT'), ('rot', 'QUATERNION'), ('scl', 'FLOAT_VECTOR'), ('pid', 'FLOAT'), ('phash', 'FLOAT'), ('tint', 'FLOAT_COLOR'), ('show', 'BOOLEAN')): pm.attributes.new(a, t, 'POINT')
        s.hash = np.random.default_rng(s.pid0).random(N).astype('f4'); s.pidv = np.arange(s.pid0, s.pid0+N).astype('f4'); s.ob = obj(name, pm)
        ng = bpy.data.node_groups.new(name, 'GeometryNodeTree'); ng.interface.new_socket('Geometry', in_out='INPUT', socket_type='NodeSocketGeometry'); ng.interface.new_socket('Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
        n = N_(ng); gi = n.new('NodeGroupInput'); go = n.new('NodeGroupOutput'); io = n.new('GeometryNodeInstanceOnPoints'); ci = n.new('GeometryNodeCollectionInfo'); ci.inputs['Collection'].default_value = lib; ci.inputs['Separate Children'].default_value = True; ci.inputs['Reset Children'].default_value = True
        def na(nm, t): x = n.new('GeometryNodeInputNamedAttribute', data_type=t); x.inputs['Name'].default_value = nm; return x.outputs['Attribute']
        n.link(gi.outputs[0], io.inputs['Points']); n.link(ci.outputs[0], io.inputs['Instance']); io.inputs['Pick Instance'].default_value = True
        for a, t, k in (('show', 'BOOLEAN', 'Selection'), ('idx', 'INT', 'Instance Index'), ('rot', 'QUATERNION', 'Rotation'), ('scl', 'FLOAT_VECTOR', 'Scale')): n.link(na(a, t), io.inputs[k])
        n.link(io.outputs[0], go.inputs[0]); s.ob.modifiers.new('inst', 'NODES').node_group = ng; Instancer.all.append(s); s.track = np.ones(N, bool); s.cur = s.prev = None
        pm.attributes['phash'].data.foreach_set('value', s.hash)
    def put(s, idx, pos, rot, scl, tint=None, show=None, track=None):
        N = s.N; A = s.pm.attributes; pos = np.asarray(pos, 'f4').reshape(N, 3); rot = np.asarray(rot, 'f4').reshape(N, 4); scl = np.asarray(scl, 'f4'); scl = np.repeat(scl.reshape(N, 1), 3, 1) if scl.size == N else scl.reshape(N, 3)
        s.pm.vertices.foreach_set('co', pos.ravel()); A['idx'].data.foreach_set('value', np.asarray(idx, 'i4').ravel()); A['rot'].data.foreach_set('value', rot.ravel()); A['scl'].data.foreach_set('vector', scl.ravel())
        A['tint'].data.foreach_set('color', np.asarray(np.ones((N, 4)) if tint is None else tint, 'f4').ravel()); show = np.ones(N, bool) if show is None else np.asarray(show, bool); A['show'].data.foreach_set('value', show)
        tr = s.track if track is None else np.asarray(track, bool); A['pid'].data.foreach_set('value', np.where(tr, s.pidv, 0).astype('f4')); s.pm.update(); s.prev = s.cur; s.cur = (pos, rot, scl, show & tr)
N_ = N

def cycles(spp=2, res=(1920, 1080), pct=100, bounces=2, ao=2.5):
    sc = bpy.context.scene; sc.render.engine = 'CYCLES'; c = sc.cycles; c.device = 'CPU'; r = sc.render; r.resolution_x, r.resolution_y = res; r.resolution_percentage = pct; r.use_persistent_data = True; r.film_transparent = False
    c.samples = spp; c.use_adaptive_sampling = False; c.use_denoising = False
    c.max_bounces = bounces+1; c.diffuse_bounces = 1; c.glossy_bounces = 1; c.transmission_bounces = 1; c.transparent_max_bounces = 7; c.caustics_reflective = c.caustics_refractive = False; c.sample_clamp_indirect = 3.; c.sample_clamp_direct = 12.
    c.use_fast_gi = True; c.fast_gi_method = 'REPLACE'; c.ao_bounces_render = 1; c.blur_glossy = 1.; c.pixel_filter_type = 'BLACKMAN_HARRIS'; c.filter_width = 1.0; c.use_light_tree = True
    vl = sc.view_layers[0]; vl.use_pass_z = True; vl.cycles.denoising_store_passes = True
    for a in ('pid', 'phash'):
        if a not in vl.aovs: x = vl.aovs.add(); x.name = a; x.type = 'VALUE'
    if sc.world: sc.world.light_settings.distance = ao
    im = r.image_settings; im.media_type = 'MULTI_LAYER_IMAGE'; im.file_format = 'OPEN_EXR_MULTILAYER'; im.color_depth = '32'; im.exr_codec = 'NONE'; im.use_exr_interleave = True
    sc.view_settings.view_transform = 'Standard'; return sc

def world(path=None, strength=1.0, color=None, rot=0.0):
    w = bpy.data.worlds.new('sky'); bpy.context.scene.world = w; w.use_nodes = True; nt = w.node_tree; bg = nt.nodes['Background']; n = N(nt)
    if path:
        tc = n.new('ShaderNodeTexCoord'); mp = n.new('ShaderNodeMapping'); mp.inputs['Rotation'].default_value[2] = rot; e = n.new('ShaderNodeTexEnvironment'); e.image = bpy.data.images.load(path, check_existing=True); n.link(tc.outputs['Generated'], mp.inputs[0]); n.link(mp.outputs[0], e.inputs[0]); n.link(e.outputs[0], bg.inputs[0])
    else:                                          # underground: soft fill that the lens never sees directly
        bg.inputs[0].default_value = (*color, 1); lp = n.new('ShaderNodeLightPath'); bk = n.new('ShaderNodeBackground'); bk.inputs[0].default_value = (0, 0, 0, 1); mx = n.new('ShaderNodeMixShader'); n.link(lp.outputs['Is Camera Ray'], mx.inputs[0]); n.link(bg.outputs[0], mx.inputs[1]); n.link(bk.outputs[0], mx.inputs[2]); n.link(mx.outputs[0], nt.nodes['World Output'].inputs[0])
    bg.inputs[1].default_value = strength; w.light_settings.distance = 2.5; w.cycles.sampling_method = 'MANUAL'; w.cycles.sample_map_resolution = 256; return bg

def sun(d, energy, color=(1, .86, .66), angle=.012):
    from mathx import look, qmul, qy
    L = bpy.data.lights.new('sun', 'SUN'); L.energy = energy; L.color = color; L.angle = angle; o = obj('sun', L); o.rotation_mode = 'QUATERNION'; o.rotation_quaternion = aim_q(np.asarray(d, float)); return o
def aim_q(d):
    """camera/lamp orientation (looks along -Z, +Y up) for direction d"""
    from mathx import norm, qfrom_mat
    f = norm(np.asarray(d, float)); u = np.array([0, 0, 1.]); r = np.cross(f, u); r = norm(r) if np.linalg.norm(r) > 1e-4 else np.array([1., 0, 0]); return qfrom_mat(np.stack([r, np.cross(r, f), -f], -1))
def area(pos, target, size, energy, color=(1, .7, .4)):
    L = bpy.data.lights.new('area', 'AREA'); L.energy = energy; L.color = color; L.size = size; L.shape = 'DISK'; o = obj('area', L); o.visible_camera = False; o.location = pos; o.rotation_mode = 'QUATERNION'; o.rotation_quaternion = aim_q(np.subtract(target, pos)); return o
def point(pos, energy, color=(1, .6, .25), r=.2):
    L = bpy.data.lights.new('pt', 'POINT'); L.energy = energy; L.color = color; L.shadow_soft_size = r; o = obj('pt', L); o.location = pos; return o
def camera(lens=35, fstop=None):
    c = bpy.data.cameras.new('cam'); c.sensor_width = 36; c.lens = lens; c.clip_start = .01; c.clip_end = 9000; o = obj('cam', c); o.rotation_mode = 'QUATERNION'; bpy.context.scene.camera = o; return o
