// BUG LIFE: War of the Four Colonies, played live. The soundtrack is the clock; every frame is drawn on the viewer's machine.
import * as THREE from 'three';
import { loadTextures, material } from './materials.js';
import { loadShot, release, smoke, LAMPS } from './shot.js';
import { Post } from './post.js';
const BASE = 'assets', $ = s => document.querySelector(s), canvas = $('canvas'), audio = $('audio'), q = new URLSearchParams(location.search);
const r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: q.has('t') }); r.autoClear = false; r.toneMapping = THREE.NoToneMapping; r.outputColorSpace = THREE.LinearSRGBColorSpace; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.setPixelRatio(1);
// beyond the shadow map the forest canopy still filters the sun
THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment.replace('float shadow = 1.0;', 'float shadow = .34;').replace(') * 0.2;', ') * 0.2; vec2 ed = abs(shadowCoord.xy-.5); shadow = mix(shadow, .34, smoothstep(.44, .5, max(ed.x, ed.y)));');
const scene = new THREE.Scene(), world = new THREE.Group(), cam = new THREE.PerspectiveCamera(40, 16 / 9, .08, 2600), post = new Post(r), pm = new THREE.PMREMGenerator(r); world.rotation.x = -Math.PI / 2; world.add(cam); scene.add(world); world.updateMatrixWorld(true);

// ---------------------------------------------------------------- lights shared by every shot (a fixed rig keeps the shaders warm)
const skies = {}; async function sky(n) { return skies[n] ||= (async () => { const b = await new Response((await fetch(`${BASE}/tex/sky_${n}.bin`)).body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(), t = new THREE.DataTexture(new Uint16Array(b), 320, 160, THREE.RGBAFormat, THREE.HalfFloatType); t.mapping = THREE.EquirectangularReflectionMapping; t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = THREE.RepeatWrapping; t.needsUpdate = true; return { bg: t, env: pm.fromEquirectangular(t).texture }; })(); }
const dim = (() => { const t = new THREE.DataTexture(new Float32Array(4 * 32 * 16).map((_, i) => [.10, .12, .17, 1][i % 4]), 32, 16, THREE.RGBAFormat, THREE.FloatType); t.mapping = THREE.EquirectangularReflectionMapping; t.needsUpdate = true; return pm.fromEquirectangular(t).texture; })();
const rig = {
  sun: new THREE.DirectionalLight(0xffffff, 0), spots: Array.from({ length: LAMPS.spot }, () => new THREE.SpotLight(0xffffff, 0, 0, Math.PI / 2 * .98, 1, 2)), pts: Array.from({ length: LAMPS.point }, () => new THREE.PointLight(0xffffff, 0, 0, 2)),
  init() { this.sun.castShadow = true; const s = this.sun.shadow; s.mapSize.set(2048, 2048); s.bias = -.0006; s.normalBias = .03; s.radius = 1.6; world.add(this.sun, this.sun.target); for (const l of this.spots) world.add(l, l.target); for (const l of this.pts) world.add(l); return this; },
  apply(shot, f) {
    const H = shot.H, S = this.sun, d = new THREE.Vector3(), c = cam.position, fw = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion); let sun = null; const spots = [], pts = [], room = H.env === 'cave' || H.env === 'hive';
    for (const l of shot.lights) { const t = shot.lamp(l, f), o = { p: t, l }; if (l.type === 'SUN') sun = o; else { const D = Math.hypot(t[0] - c.x, t[1] - c.y, t[2] - c.z); o.w = t[7] / (4 + D * D); (l.type === 'AREA' ? spots : pts).push(o); } }
    if (sun) { const t = sun.p; d.set(0, 0, -1).applyQuaternion(new THREE.Quaternion(t[4], t[5], t[6], t[3])); const R = shot.focus > 60 ? Math.min(900, shot.focus * 1.25) : Math.min(95, Math.max(9, shot.focus * 2.6)), mid = c.clone().addScaledVector(fw, R * .72); mid.z = Math.max(mid.z * .6, 0); const k = 2 * R / 2048; mid.set(Math.round(mid.x / k) * k, Math.round(mid.y / k) * k, Math.round(mid.z / k) * k); S.position.copy(mid).addScaledVector(d, -420 - R); S.target.position.copy(mid); S.color.setRGB(...sun.l.color); S.intensity = t[7]; const q = S.shadow.camera; if (q.right !== R) { q.left = q.bottom = -R; q.right = q.top = R; q.near = 40; q.far = 700 + 2.6 * R; q.updateProjectionMatrix(); S.shadow.normalBias = R * .0016; } this.dir = d.toArray(); } else S.intensity = 0;
    spots.sort((a, b) => b.w - a.w); pts.sort((a, b) => b.w - a.w); this.spots.forEach((L, i) => { const o = spots[i]; if (!o) { L.intensity = 0; return; } const t = o.p; d.set(0, 0, -1).applyQuaternion(new THREE.Quaternion(t[4], t[5], t[6], t[3])); L.position.set(t[0], t[1], t[2]); L.target.position.copy(L.position).add(d); L.color.setRGB(...o.l.color); L.intensity = t[7] / Math.PI; }); this.pts.forEach((L, i) => { const o = pts[i]; if (!o) { L.intensity = 0; return; } L.position.set(o.p[0], o.p[1], o.p[2]); L.color.setRGB(...o.l.color); L.intensity = o.p[7] / (4 * Math.PI); });
    const e = shot.world(f); if (H.env === 'cave') { scene.environment = dim; scene.background = null; scene.environmentIntensity = e * 1.05; } else { scene.environment = shot.sky.env; scene.background = shot.sky.bg; scene.backgroundIntensity = e; scene.environmentIntensity = e * (room ? .24 : .78); }
    scene.environmentRotation.set(0, 0, 0);
  } }.init();

// ---------------------------------------------------------------- floating motes
function motes(H) {
  const m = H.motes[0]; if (!m) return null; const n = Math.min(m.n, 400), a = new Float32Array(n * 4); for (let i = 0; i < n * 4; i++) a[i] = Math.random(); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('s', new THREE.BufferAttribute(a, 4));
  const o = new THREE.Points(g, new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, uniforms: { t: { value: 0 }, c: { value: new THREE.Vector3() }, b: { value: new THREE.Vector3(...m.box) }, col: { value: new THREE.Vector3(...m.col) }, px: { value: 1 }, sz: { value: m.size } },
    vertexShader: 'attribute vec4 s; uniform float t, px, sz; uniform vec3 c, b; varying float a; void main(){ vec3 p = s.xyz*b+vec3(.25,.1,.05)*t+.22*sin(t*.7+s.w*50.+s.yzx*9.); p = mod(p-c+b*.5, b)-b*.5+c; vec3 e = abs(p-c)/b*2.; vec4 v = viewMatrix*vec4(p,1.); vec4 w = projectionMatrix*modelViewMatrix*vec4(p,1.); gl_Position = w; float z = max(w.w, .2); gl_PointSize = clamp(sz*(.6+s.w)*2.*px/z, 1.4, 9.); a = clamp((1.-max(e.x, max(e.y, e.z)))*4., 0., 1.)*min(1., sz*px/z*1.4); }', fragmentShader: 'uniform vec3 col; varying float a; void main(){ float d = length(gl_PointCoord*2.-1.); gl_FragColor = vec4(col*.8*a*smoothstep(1., .2, d), 0.); }' })); o.frustumCulled = false; return o;
}

// ---------------------------------------------------------------- the title, engraved in gold
async function title() {
  await document.fonts.load('800 100px Cinzel'); const c = document.createElement('canvas'); c.width = 1920; c.height = 1080; const x = c.getContext('2d'), put = (t, y, sz, w, sp, fill) => { x.font = `${w} ${sz}px Cinzel`; x.letterSpacing = sp + 'px'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = fill; x.fillText(t, 960 + sp / 2, y); };
  const g = x.createLinearGradient(0, 325, 0, 485); g.addColorStop(0, '#fff1c4'); g.addColorStop(.45, '#eebf66'); g.addColorStop(.52, '#a86a1c'); g.addColorStop(1, '#f5cf85'); x.shadowColor = 'rgba(0,0,0,.85)'; x.shadowBlur = 34; x.shadowOffsetY = 6; put('BUG LIFE', 405, 190, 800, 34, g); put('WAR OF THE FOUR COLONIES', 567, 56, 600, 17, '#ffe9b8'); x.shadowBlur = 12; put('BUG LIFE', 405, 190, 800, 34, g); put('WAR OF THE FOUR COLONIES', 567, 56, 600, 17, '#ffe9b8'); const l = x.createLinearGradient(530, 0, 1390, 0); l.addColorStop(0, 'rgba(238,191,102,0)'); l.addColorStop(.5, 'rgba(238,191,102,1)'); l.addColorStop(1, 'rgba(238,191,102,0)'); x.fillStyle = l; x.fillRect(530, 498, 860, 3); const t = new THREE.CanvasTexture(c); t.premultiplyAlpha = true; t.colorSpace = THREE.NoColorSpace; post.lens.uniforms.title.value = t;
}

// ---------------------------------------------------------------- reel: load ahead, play, throw away
let film, reel = new Map(), current = null, scale = 1, slow = 0, playing = false;
const at = t => { let i = film.shots.length - 1; while (i > 0 && film.shots[i].start > t + 1e-4) i--; return i; };
function fetchShot(i) { if (i < 0 || i >= film.shots.length) return null; if (!reel.has(i)) { const s = film.shots[i], e = { i, shot: null }; e.p = Promise.all([loadShot(BASE, s), s.env === 'cave' ? null : sky(s.id === 'S59' ? 'garden' : s.env === 'warn' ? 'day' : s.env === 'hive' ? 'gold' : s.env)]).then(async ([o, k]) => { o.sky = k; o.motes = motes(o.H); o.i = i; if (film.gain?.[s.id]) o.H.look.gain = film.gain[s.id]; await r.compileAsync(o.root, cam, scene); e.shot = o; return o; }); reel.set(i, e); } return reel.get(i); }
function ahead(i) { for (let k = i; k <= i + 3; k++) fetchShot(k); for (const [k, e] of reel) if (k < i || k > i + 4) { reel.delete(k); e.p.then(s => s.dispose()); } const keep = new Set(); for (let k = i; k < i + 9 && k < film.shots.length; k++) film.shots[k].models.forEach(m => keep.add(m)); release(keep); }
function draw(t) {
  const i = at(t), e = fetchShot(i); if (!e.shot) return false; const s = e.shot, f = (t - s.H.start) * 60; if (current !== s) { if (current) { world.remove(current.root); } current = s; world.add(s.root); s.root.matrixWorld.copy(world.matrixWorld); ahead(i); }
  s.camera(f, cam); cam.updateMatrix(); s.update(f, rig); s.root.updateMatrixWorld(true); const l = s.H.look, look = { ...l }, L = post.lens.uniforms; if (s.H.vol) look.vol = { ...s.H.vol, sun: rig.dir || s.H.vol.sun }; if (s.H.vol && s.H.lights.some(x => x.type === 'SUN')) { const S = s.lights.find(x => x.type === 'SUN'), k = rig.sun.intensity / (S.tr[7] || 1), w = s.world(f) / (s.H.world[0] || 1); look.vol.col = s.H.vol.col.map(x => x * k); look.vol.amb = s.H.vol.amb.map(x => x * w); }
  const last = s.i === film.shots.length - 1, lt = t - s.H.start; L.titleA.value = last ? Math.min(1, Math.max(0, (lt - 2.65) / 1.1)) : 0; L.sweep.value = last ? (lt - 2.65) * .42 - .35 : -1; look.fade = last ? Math.max(0, Math.min(1, (180 - .02 - t) / .4)) : 1; if (s.motes) { const u = s.motes.material.uniforms; u.t.value = s.time; u.c.value.copy(cam.position); u.px.value = s.lens / 36 * post.w * .5; }
  post.render(scene, cam, rig.sun, look, s); return true;
}
function fit() { const W = innerWidth, H = innerHeight, w = Math.min(W, H * 16 / 9), dpr = Math.min(devicePixelRatio || 1, 2), k = Math.min(1920, w * dpr) * scale, x = Math.max(480, Math.round(k / 16) * 16), y = Math.round(x * 9 / 16); r.setSize(x, y, false); post.size(x, y); }
addEventListener('resize', fit);
async function boot() {
  film = await (await fetch(`${BASE}/film.json`)).json(); const [t] = await Promise.all([loadTextures(`${BASE}/tex`), title()]); smoke.value = t.smoke; fit(); window.film = { draw, film, r, scene, cam, post, rig, fetchShot, at, get current() { return current; } };
  if (q.has('t')) { const t0 = +q.get('t'); await fetchShot(at(t0)).p; draw(t0); document.title = 'ready'; return; }
  await Promise.all([0, 1, 2].map(i => fetchShot(i).p)); draw(.9); draw(0); document.body.classList.add('ready');
}
let clock = 0, wall = 0; function now() { const a = audio.currentTime, p = performance.now() / 1000; if (audio.paused) return clock = a; clock += p - wall; if (Math.abs(clock - a) > .08) clock = a; else clock += (a - clock) * .05; return clock; }
let prev = 0; function tick(ms) {
  if (!playing) return; requestAnimationFrame(tick); const t = now(); wall = performance.now() / 1000; if (audio.ended || t >= 179.98) { stop(); return; }
  if (!draw(t)) { if (!audio.paused) { audio.pause(); fetchShot(at(t)).p.then(() => playing && audio.play()); } prev = ms; return; }
  const d = ms - prev; prev = ms; if (d > 24 && d < 400) slow++; else slow = Math.max(0, slow - .34); if (slow > 24 && scale > .45) { scale *= .85; slow = 0; fit(); }
}
function start() { playing = true; document.body.classList.add('playing'); clock = audio.currentTime; wall = performance.now() / 1000; audio.play(); requestAnimationFrame(tick); }
function stop() { playing = false; audio.pause(); audio.currentTime = 0; document.body.classList.remove('playing'); ahead(0); }
$('#play').onclick = start; canvas.onclick = () => { if (!playing) return; audio.paused ? audio.play() : audio.pause(); }; addEventListener('keydown', e => { if (e.code === 'Space') { e.preventDefault(); if (!playing) document.body.classList.contains('ready') && start(); else audio.paused ? audio.play() : audio.pause(); } if (e.code === 'ArrowRight') audio.currentTime = Math.min(179, audio.currentTime + 5); if (e.code === 'ArrowLeft') audio.currentTime = Math.max(0, audio.currentTime - 5); if (e.code === 'KeyF') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); });
boot().catch(e => { console.error(e); document.body.classList.add('failed'); });
