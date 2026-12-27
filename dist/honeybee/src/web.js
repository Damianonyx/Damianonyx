import * as THREE from 'three';
import { clamp, lerp, smooth, pulse, rng, TAU, DEG } from './util.js';
import { WEB, groundY } from './layout.js';
import { Geo, instances, Culler } from './geo.js';
import { lit, casts } from './shared.js';
import { DROPLET } from './droplet.js';

// ---------------------------------------------------------------------------
// An orb web slung between two reeds over the stream, heavy with dew, its owner
// at the hub. In-plane coordinates: a = sideways, b = up, c = towards the bee.
// ---------------------------------------------------------------------------

const N = WEB.n.clone().normalize(), A = new THREE.Vector3(0, 1, 0).cross(N).normalize(), B = new THREE.Vector3().crossVectors(N, A).normalize();
const at = (a, b, c = 0) => WEB.c.clone().addScaledVector(A, a).addScaledVector(B, b).addScaledVector(N, c);
const HUB = [0.6, 3.2];

const WU = { uWebC: { value: WEB.c.clone() }, uWebA: { value: A }, uWebB: { value: B }, uWebN: { value: N }, uPix: { value: 0.001 } };

/** The breeze in the web and the shudder as she goes by; the same for all that hangs in it. */
const DISP = /* glsl */`
uniform vec3 uWebC, uWebA, uWebB, uWebN; uniform float uPix;
vec3 webDisp(vec3 w){
  vec2 q = vec2(dot(w - uWebC, uWebA), dot(w - uWebC, uWebB));
  float free = clamp(1.0 - dot(q, q) / 640.0, 0.0, 1.0);
  float ph = q.x * 0.14 + q.y * 0.10 + uTime * 2.1;
  float d = 0.42 * sin(ph) + 0.16 * sin(ph * 2.3 + 1.7);
  float dt = uTime - 29.60, r = length(q - vec2(9.0, -13.0));
  if (dt > 0.0) d += 0.55 * exp(-dt * 2.6) * exp(-r * 0.04) * sin(r * 0.5 - dt * 38.0) * smooth(0.0, 0.05, dt);
  return uWebN * d * free;
}`;

function threadMaterial() {
  return lit({
    uniforms: WU, side: THREE.DoubleSide, blend: true,
    vertHead: DISP + /* glsl */`
      attribute vec3 aDir; attribute vec2 aEdge; varying vec2 vEdge;`,
    vert: /* glsl */`
      w.xyz += webDisp(w.xyz);
      vec3 to = cameraPosition - w.xyz;
      float px = uPix * length(to), hw = max(aEdge.y, px * 0.95);
      w.xyz += normalize(cross(aDir, to) + vec3(1e-6)) * (aEdge.x * hw);
      vEdge = vec2(aEdge.x, pow(clamp(aEdge.y / hw, 0.0, 1.0), 0.55));`,
    fragHead: 'varying vec2 vEdge;',
    frag: /* glsl */`
      float back = pow(max(dot(-V, uSun), 0.0), 3.0);
      s.alb = vec3(0.0); s.spec = 0.0;
      s.emit = vec3(0.62, 0.66, 0.74) * 0.9 + uSunCol * (0.16 + 0.75 * back);
      s.emit *= 0.75 + 0.5 * tex(vUv * vec2(0.9, 1.0)).g;
      s.a = clamp((1.0 - vEdge.x * vEdge.x) * vEdge.y, 0.0, 0.95); if (s.a < 0.04) discard;`,
  });
}

function dewMaterial() {
  return lit({
    uniforms: WU,
    vertHead: DISP + 'varying float vThin;',
    vert: /* glsl */`
      vec3 mid = M[3].xyz; float px = uPix * length(cameraPosition - mid), k = max(1.0, px * 0.75 / vS.x);
      w.xyz = mid + (w.xyz - mid) * k + webDisp(mid);
      vThin = 1.0 / k;`,
    fragHead: DROPLET + 'varying float vThin;',
    frag: /* glsl */`
      vec3 c = droplet(normalize(vN), V);
      float back = pow(max(dot(-V, uSun), 0.0), 3.0);
      s.alb = vec3(0.0); s.spec = 0.0; s.rough = 0.4;
      s.emit = mix(vec3(0.7, 0.72, 0.75) + uSunCol * (0.12 + 0.45 * back), c, smooth(0.3, 0.9, vThin));`,
  });
}

function spiderGeo() {
  const g = new Geo(), dark = [0.055, 0.028, 0.012, 1], tan = [0.36, 0.20, 0.075, 1], pale = [0.78, 0.66, 0.44, 1];
  const mix = (a, b, t) => a.map((x, i) => lerp(x, b[i], clamp(t)));
  // abdomen: broad shoulders, a point at the tail, the white cross along the back
  g.sheet(40, 28, (u, v) => {
    const th = u * TAU, ph = v * Math.PI, y = Math.cos(ph), s = Math.sin(ph) * (1 + 0.14 * Math.sin(ph) * (y < 0 ? 1.3 : -0.5));
    const hump = 0.07 * Math.exp(-((Math.abs(Math.sin(th)) - 0.75) ** 2) * 30 - (y + 0.45) ** 2 * 14);
    return [Math.sin(th) * s * (0.66 + hump), 0.62 + y * 0.86, 0.46 + Math.cos(th) * s * (0.52 + hump)];
  }, (u, v) => {
    const x = Math.sin(u * TAU) * Math.sin(v * Math.PI), y = Math.cos(v * Math.PI), top = Math.cos(u * TAU);
    if (top < 0) return mix(dark, tan, 0.4);
    const folium = smooth(0.62, 0.5, Math.abs(x) + 0.12 * Math.sin(y * 16) + 0.12 * y), cross = Math.max(smooth(0.10, 0.04, Math.abs(x)) * smooth(0.55, 0.4, Math.abs(y + 0.35)), smooth(0.07, 0.03, Math.abs(y + 0.48)) * smooth(0.42, 0.3, Math.abs(x)));
    return mix(mix(tan, dark, folium), pale, cross * (0.7 + 0.3 * Math.sin(y * 40)));
  }, (p) => [p[0], p[1] - 0.62, p[2] - 0.46]);
  g.sheet(24, 16, (u, v) => {
    const th = u * TAU, ph = v * Math.PI, s = Math.sin(ph);
    return [Math.sin(th) * s * (0.36 - 0.07 * Math.max(0, -Math.cos(ph))), -0.42 + Math.cos(ph) * 0.46, 0.34 + Math.cos(th) * s * 0.26];
  }, (u, v) => mix(dark, tan, 0.35 + 0.5 * Math.abs(Math.sin(u * TAU))), (p) => [p[0], p[1] + 0.42, p[2] - 0.34]);
  for (const s of [-1, 1]) {
    g.ellipsoid(s * 0.10, -0.88, 0.24, 0.09, 0.15, 0.10, 8, 6, dark);
    g.tube([[s * 0.14, -0.80, 0.30], [s * 0.26, -1.02, 0.36], [s * 0.22, -1.24, 0.16]].map((p) => new THREE.Vector3(...p)), (t) => 0.05 - 0.02 * t, 7, tan);
    // eight legs, each tip resting on a radius of the web
    [[-58, 2.9, 0], [-28, 2.5, 1], [8, 1.5, 2], [62, 2.6, 3]].forEach(([deg, len, k]) => {
      const an = deg * DEG, dx = Math.cos(an) * s, dy = Math.sin(an), root = new THREE.Vector3(s * 0.27, -0.62 + k * 0.15, 0.30);
      const P = [[0, 0], [0.12, 0.12], [0.42, 0.50], [0.62, 0.44], [0.86, 0.02], [1, -0.30]].map(([d, h]) => root.clone().add(new THREE.Vector3(dx * d * len, dy * d * len, h * (0.6 + 0.16 * len))));
      const curve = new THREE.CatmullRomCurve3(P, false, 'centripetal'), pts = curve.getPoints(30);
      g.tube(pts, (t) => (0.085 * (1 - t) + 0.022) * (1 + 0.16 * Math.exp(-((t - 0.42) ** 2) * 300)), 8, (t) => mix(tan, dark, smooth(0.35, 0.65, 0.5 + 0.5 * Math.sin(t * 34)) * 0.92));
      const r = rng(900 + k * 7 + s), T = new THREE.Vector3(), H = new THREE.Vector3();
      for (let i = 0; i < 70; i++) {
        const t = r.range(0.06, 0.98), p = curve.getPoint(t); curve.getTangent(t, T);
        H.set(r.gauss(), r.gauss(), r.gauss()).cross(T).normalize().addScaledVector(T, 0.7).normalize();
        g.tube([p, p.clone().addScaledVector(H, r.range(0.09, 0.2))], (q) => 0.006 * (1.1 - q), 3, tan);
      }
    });
  }
  return g;
}

export async function buildWeb({ breathe = async () => {} } = {}) {
  const group = new THREE.Group(), over = new THREE.Group(), r = rng(12345);
  const P = [], D = [], E = [], UV = [], Nn = [], CC = [], Ix = [];
  function thread(pts, rad) {
    const base = P.length / 3, T = new THREE.Vector3(); let along = r.range(0, 50);
    pts.forEach((p, i) => {
      T.subVectors(pts[Math.min(pts.length - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize();
      if (i) along += p.distanceTo(pts[i - 1]);
      for (const e of [-1, 1]) { P.push(p.x, p.y, p.z); D.push(T.x, T.y, T.z); E.push(e, rad); UV.push(along, 0.37); Nn.push(N.x, N.y, N.z); CC.push(1, 1, 1, 1); }
      if (i) { const a = base + i * 2; Ix.push(a - 2, a - 1, a, a - 1, a + 1, a); }
    });
  }
  const dew = [];
  function beads(pts, gap, size) {
    let next = r.range(0, gap), along = 0;
    for (let i = 1; i < pts.length; i++) {
      const L = pts[i].distanceTo(pts[i - 1]);
      while (next < along + L) {
        const s = size * (0.45 + 0.75 * Math.pow(r(), 2.2));
        dew.push([pts[i - 1].clone().lerp(pts[i], (next - along) / L), s]);
        next += gap * r.range(0.45, 1.6) + s;
      }
      along += L;
    }
  }
  const line = (p, q, sag, n = 8) => Array.from({ length: n + 1 }, (_, i) => { const t = i / n; return at(lerp(p[0], q[0], t), lerp(p[1], q[1], t) - sag * 4 * t * (1 - t), lerp(p[2] ?? 0, q[2] ?? 0, t)); });

  // the frame, made fast to the reeds and to the bank
  const F = [[-20.5, 18.5], [-2, 20.6], [19.5, 19.4], [21.5, 2], [18.6, -10.6], [-1, -13.4], [-18.6, -10.2], [-21, 4]];
  F.forEach((p, i) => { const l = line(p, F[(i + 1) % F.length], 0.15); thread(l, 0.02); beads(l, 0.75, 0.085); });
  for (const [p, q] of [[F[0], [-28.4, 24]], [F[2], [29.4, 23]], [F[4], [26.1, -14]], [F[6], [-24.6, -14]], [F[3], [27.3, 4]], [F[7], [-26.4, 6]], [F[1], [2, 58, -3]]]) { const l = line(p, q, 0.25); thread(l, 0.022); beads(l, 0.8, 0.09); }

  // spokes, unevenly spaced, each running out to the frame
  const n = 31, spokes = [];
  let an = 0;
  for (let i = 0; i < n; i++) { spokes.push(an); an += r.range(0.7, 1.3); }
  const reach = (th) => {                                    // where a ray from the hub meets the frame
    const dx = Math.cos(th), dy = Math.sin(th); let best = 60;
    F.forEach((p, i) => {
      const q = F[(i + 1) % F.length], ex = q[0] - p[0], ey = q[1] - p[1], px = p[0] - HUB[0], py = p[1] - HUB[1], det = ex * dy - ey * dx;
      const t = (ex * py - ey * px) / det, u = (dx * py - dy * px) / det;
      if (t > 0 && u >= -0.001 && u <= 1.001) best = Math.min(best, t);
    });
    return best;
  };
  const S = spokes.map((a) => { const th = a / an * TAU; return { th, R: reach(th) }; });
  const on = (i, d) => [HUB[0] + Math.cos(S[i].th) * d, HUB[1] + Math.sin(S[i].th) * d];
  for (let i = 0; i < n; i++) { const l = line(on(i, 0.35), on(i, S[i].R), 0.05, 6); thread(l, 0.016); beads(l, 1.5, 0.06); }
  // the hub's mesh, then the capture spiral, chord by chord, sagging under its dew
  const chord = (i, d0, d1, sag, rad, size, gap) => { const j = (i + 1) % n, l = line(on(i, d0), on(j, d1), sag, 4); thread(l, rad); if (size) beads(l, gap, size); };
  for (let k = 0; k < 6; k++) for (let i = 0; i < n; i++) if (r() > 0.12) chord(i, 0.5 + k * 0.32 + i / n * 0.32, 0.5 + k * 0.32 + (i + 1) / n * 0.32, 0, 0.010, 0);
  const turns = 27;
  for (let k = 0; k < turns; k++) for (let i = 0; i < n; i++) {
    const f = (k + i / n) / turns, g = (k + (i + 1) / n) / turns, j = (i + 1) % n, d = (i, f) => lerp(3.7, Math.min(S[i].R * 0.95, 19), f);
    const gone = i > 21 && i < 25 && k > 17 && r() < 0.8;                         // a hole where something got away
    if (!gone) chord(i, d(i, f), d(j, g), 0.03 + 0.012 * d(i, f) * 0.4, 0.012, 0.058 + 0.03 * f, 0.42);
  }
  // threads torn loose along the bottom, swinging
  for (let i = 0; i < 6; i++) { const a = lerp(-14, 15, (i + r()) / 6), b = -12.3 - r(), L = r.range(2, 5.5), l = Array.from({ length: 8 }, (_, k) => at(a + 0.7 * Math.sin(k * 0.6 + i), b - L * k / 7, 0.5 * Math.sin(k * 0.8 + i * 2))); thread(l, 0.012); beads(l, 0.6, 0.07); }
  await breathe();

  const tg = new THREE.BufferGeometry(), f = (a, k) => new THREE.Float32BufferAttribute(a, k);
  tg.setAttribute('position', f(P, 3)); tg.setAttribute('normal', f(Nn, 3)); tg.setAttribute('uv', f(UV, 2)); tg.setAttribute('color', f(CC, 4)); tg.setAttribute('aDir', f(D, 3)); tg.setAttribute('aEdge', f(E, 2)); tg.setIndex(Ix);
  const silk = threadMaterial();
  silk.depthWrite = true;                                    // so that focus is judged at the thread, not behind it
  const threads = new THREE.Mesh(tg, silk);
  threads.frustumCulled = false; over.add(threads);

  const items = dew.map(([p, s]) => ({ m: new THREE.Matrix4().makeScale(s, s * 1.06, s).setPosition(p), seed: [s, r(), r(), r()] })), mat = dewMaterial();
  const near = instances(new THREE.IcosahedronGeometry(1, 2), mat, items), far = instances(new THREE.IcosahedronGeometry(1, 0), mat, items);
  for (const m of [near, far]) { m.frustumCulled = false; group.add(m); }
  const culler = new Culler([{ near, far, swap: 16, max: 420 }]);

  // the spider, and a fly wrapped for later
  const g = spiderGeo();
  g.sheet(24, 18, (u, v) => { const th = u * TAU, ph = v * Math.PI, k = 1 + 0.06 * Math.sin(th * 3 + ph * 9) + 0.04 * Math.sin(ph * 30 + th * 2); return [-7.6 + Math.sin(ph) * Math.cos(th) * 0.36 * k + Math.cos(ph) * 0.3, 8.0 + Math.cos(ph) * 0.62, 0.05 + Math.sin(ph) * Math.sin(th) * 0.34 * k]; }, [0.66, 0.62, 0.54, 0], (p) => [p[0] + 7.6, p[1] - 8, p[2] - 0.05]);
  const body = new THREE.Mesh(g.build(), lit({
    uniforms: WU, vertHead: DISP,
    vert: /* glsl */`
      float twitch = smooth(29.15, 29.25, uTime) * (1.0 - smooth(29.55, 29.7, uTime)) * vC.a, out_ = smooth(0.5, 2.4, length(position.xy));
      w.xyz += uWebN * (0.16 * twitch * (1.0 - out_) * sin(uTime * 46.0)) + webDisp(w.xyz);`,
    frag: /* glsl */`
      s.alb = vC.rgb * (0.7 + 0.6 * tex(vUv * vec2(5.0, 7.0)).g); s.rough = 0.62; s.spec = 0.03; s.sheen = vec3(0.10, 0.07, 0.03);
      s.trans = 0.25; s.transCol = vec3(0.9, 0.45, 0.12);`,
  }));
  body.applyMatrix4(new THREE.Matrix4().makeBasis(A, B, N).setPosition(at(HUB[0], HUB[1], 0.02)));
  group.add(body); casts(body);

  return {
    group, over, from: 26.2, to: 30.4,
    cull(camera, opts) { WU.uPix.value = 2 * Math.tan(camera.fov * DEG / 2) / 1080; culler.see(camera, opts); },
  };
}
