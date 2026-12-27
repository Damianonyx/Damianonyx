import * as THREE from 'three';
import { clamp, lerp, smooth, pulse, rng, noise1, TAU, DEG } from './util.js';
import { groundY, SF, sfPoint, streamDist } from './layout.js';
import { Geo, at, V, instances, Culler } from './geo.js';
import { lit, casts, U } from './shared.js';
import { pose } from './camera.js';

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------
const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _m = new THREE.Matrix4(), _s = new THREE.Vector3(1, 1, 1);
const UP = new THREE.Vector3(0, 1, 0);

function mat(x, y, z, ry = 0, rx = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _e.set(rx, ry, rz, 'YXZ'); _q.setFromEuler(_e); _s.set(sx, sy, sz);
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), _q, _s);
}
// frame with +Z along d, +Y as close to up as possible
function frame(d, up = UP) {
  const z = _v.copy(d).normalize().clone();
  const x = new THREE.Vector3().crossVectors(up, z);
  if (x.lengthSq() < 1e-6) x.set(1, 0, 0); else x.normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  return { x, y, z };
}
function basisM(origin, x, y, z, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Matrix4().makeBasis(x, y, z);
  m.scale(new THREE.Vector3(sx, sy, sz)); m.setPosition(origin);
  return m;
}
// one hair: a 2-triangle tapered card, root on the ellipsoid, pushed out along n
function hair(g, c, n, len, w, col, bend = 0.35) {
  const t = new THREE.Vector3().crossVectors(n, Math.abs(n.y) < 0.9 ? UP : new THREE.Vector3(1, 0, 0)).normalize();
  const b = new THREE.Vector3().crossVectors(n, t).normalize();
  const tip = c.clone().addScaledVector(n, len).addScaledVector(b, len * bend);
  const r0 = c.clone().addScaledVector(n, -len * 0.15);
  const mid = c.clone().lerp(tip, 0.55).addScaledVector(t, w * 0.25);
  const i0 = g.vert(r0.clone().addScaledVector(t, -w), n, 0, 0, col);
  const i1 = g.vert(r0.clone().addScaledVector(t, w), n, 1, 0, col);
  const i2 = g.vert(mid.clone().addScaledVector(t, w * 0.6), n, 1, 0.5, col);
  const i3 = g.vert(mid.clone().addScaledVector(t, -w * 0.6), n, 0, 0.5, col);
  const i4 = g.vert(tip, n, 0.5, 1, col);
  g.tri(i0, i1, i2); g.tri(i0, i2, i3); g.tri(i3, i2, i4);
}
// furry ellipsoid body: returns {g, c, n} so callers can add hairs on the same surface
function furryBody(g, cx, cy, cz, rx, ry, rz, seg, rings, colFn, hairs, hairLen, hairCol, seed) {
  const r = rng(seed);
  const c = new THREE.Vector3(), n = new THREE.Vector3();
  const base = g.p.length / 3;
  g.ellipsoid(cx, cy, cz, rx, ry, rz, seg, rings, colFn);
  const cnt = g.p.length / 3 - base;
  for (let k = 0; k < hairs; k++) {
    const idx = base + Math.floor(r() * cnt);
    c.fromArray(g.p, idx * 3); n.fromArray(g.n, idx * 3);
    const L = hairLen * (0.6 + 0.8 * r());
    hair(g, c, n, L, L * 0.16, hairCol(r()), 0.25 + 0.4 * r());
  }
  return { c, n };
}
// jointed leg: coxa->knee->ankle->tip, tube radii taper; returns nothing
function leg(g, pts, r0, col, seed) {
  g.tube(pts, (u) => r0 * (1 - 0.55 * u), 10, col, 0);
}
// a wing blade in local space: root at origin, span along +X, chord along Z, camber along Y
function wingGeo({ span, chord, sweep = 0.25, camber = 0.06, seg = 10, cseg = 4, col = [1, 1, 1, 1], uvScale = 1, mirror = 1 }) {
  const g = new Geo();
  const rows = [];
  for (let i = 0; i <= seg; i++) {
    const u = i / seg;                       // along span
    const x = u * span;
    const ch = chord * (0.35 + 0.9 * Math.sin(Math.PI * Math.pow(u, 0.7))) * (1 - 0.25 * u);
    const zc = -sweep * span * u * u;        // trailing sweep
    const row = [];
    for (let j = 0; j <= cseg; j++) {
      const v = j / cseg;                    // chordwise: 0 leading, 1 trailing
      const z = zc + (v - 0.35) * ch;
      const y = camber * ch * Math.sin(Math.PI * v) * (0.4 + 0.6 * u);
      row.push(g.vert([x, y, z * mirror], [0, 1, 0], u * uvScale, v * uvScale, col));
    }
    rows.push(row);
  }
  for (let i = 0; i < seg; i++) for (let j = 0; j < cseg; j++)
    g.quad(rows[i][j], rows[i + 1][j], rows[i + 1][j + 1], rows[i][j + 1]);
  return g;
}
// fan of blurred blades for a fast wing: n copies spread over the stroke, blended
function wingFan(geo, n, spread, tint) {
  const g = new Geo();
  for (let k = 0; k < n; k++) {
    const a = (k / (n - 1) - 0.5) * spread;
    const m = new THREE.Matrix4().makeRotationZ(a);
    const c = [tint[0], tint[1], tint[2], tint[3] * (0.55 + 0.45 * Math.sin(Math.PI * k / (n - 1)))];
    g.add(geo, m, c);
  }
  return g;
}
// simple two-bone IK-ish leg pose for walking insects, closed form in phase
function walkLeg(g, hip, side, phase, len, col, r0, lift = 0.35) {
  const a = phase;
  const swing = Math.sin(a) * 0.5;
  const knee = hip.clone().add(new THREE.Vector3(side * len * 0.55, len * 0.35, swing * len * 0.5));
  const foot = hip.clone().add(new THREE.Vector3(side * len * 0.95, -len * 0.55 + Math.max(0, Math.sin(a)) * len * lift, swing * len * 0.9));
  leg(g, [hip, knee, foot], r0, col);
}

// ---------------------------------------------------------------------------
// materials
// ---------------------------------------------------------------------------
function insectLit(o) { return lit(Object.assign({ side: THREE.DoubleSide }, o)); }

// generic chitin: alb from vC, optional band pattern, coat for gloss
const CHITIN = insectLit({
  uniforms: { uBands: { value: 0 }, uBandCol: { value: new THREE.Color(0.9, 0.75, 0.1) }, uBandScale: { value: 6 } },
  vertHead: 'varying vec3 vL;',
  vert: 'vL = position;',
  fragHead: 'varying vec3 vL; uniform float uBands; uniform vec3 uBandCol; uniform float uBandScale;',
  frag: `
    float bn = tex(vUv*7.0).a;
    s.alb *= 0.85 + 0.3*bn;
    if (uBands > 0.5) {
      float b = sin(vL.y*uBandScale*6.2831 + 1.7*sin(vL.x*9.0));
      float m = smoothstep(0.1,0.35,b);
      s.alb = mix(s.alb, uBandCol*(0.8+0.4*bn), m);
    }
    s.rough = 0.42; s.coat = 0.25; s.spec = 0.5;
    s.sheen = 0.15 * s.alb;
  `
});

// butterfly wing: painted from uv with distance fields (Aglais io)
const BUTTERFLY = insectLit({
  side: THREE.DoubleSide,
  fragHead: `
    float sdEllipse(vec2 p, vec2 c, vec2 r){ return length((p-c)/r)-1.0; }
  `,
  frag: `
    vec2 p = vUv;                       // u along span 0..1, v chord 0..1
    float scaleN = tex(p*vec2(90.0,60.0)).a;   // wing scales
    float fine = tex(p*vec2(300.0,200.0)).b;
    // base rust red
    vec3 rust = vec3(0.62,0.16,0.05);
    vec3 rust2 = vec3(0.78,0.30,0.10);
    vec3 col = mix(rust, rust2, smoothstep(0.2,0.9,p.x));
    // dark margin along outer edge (u near 1 and v near 0/1)
    float margin = smoothstep(0.80,0.93,p.x) + smoothstep(0.12,0.0,p.y) + smoothstep(0.88,1.0,p.y);
    col = mix(col, vec3(0.05,0.03,0.02), clamp(margin,0.0,1.0));
    // blue eyespot: concentric distance fields
    vec2 ec = vec2(0.72,0.5);
    float d = length((p-ec)*vec2(1.0,1.6));
    float eye = 0.0;
    eye = mix(eye, 1.0, smoothstep(0.16,0.13,d));      // outer black ring
    vec3 eyeCol = vec3(0.02);
    float ring = smoothstep(0.13,0.11,d)-smoothstep(0.10,0.08,d);
    eyeCol = mix(eyeCol, vec3(0.10,0.35,0.75), ring);    // blue
    float inner = smoothstep(0.08,0.06,d);
    eyeCol = mix(eyeCol, vec3(0.02,0.05,0.10), inner);
    float pupil = smoothstep(0.045,0.03,d);
    eyeCol = mix(eyeCol, vec3(0.01), pupil);
    col = mix(col, eyeCol, eye);
    // second smaller eyespot near the inner margin
    float d2 = length((p-vec2(0.30,0.15))*vec2(1.0,1.8));
    float e2 = smoothstep(0.10,0.08,d2);
    col = mix(col, mix(vec3(0.05), vec3(0.15,0.4,0.8), smoothstep(0.07,0.05,d2)), e2*0.9);
    // veins: dark lines radiating
    float ang = atan(p.y-0.4, p.x+0.05);
    float vein = abs(sin(ang*9.0 + p.x*4.0));
    vein = smoothstep(0.06,0.02,vein) * smoothstep(0.05,0.2,p.x);
    col = mix(col, col*0.35, vein*0.8);
    // scale texture
    col *= 0.8 + 0.4*scaleN + 0.15*fine;
    s.alb = col;
    s.rough = 0.55; s.spec = 0.3;
    s.trans = 0.55; s.transCol = vec3(1.0,0.75,0.55);   // back-lit glow
    s.sheen = 0.2*col;
    s.n = normalize(vN + vec3(0.0, (fine-0.5)*0.3, 0.0));
  `
});

// dragonfly / damselfly clear wing: cellular vein net + main veins + pterostigma
const DRAGONFLY_WING = insectLit({
  side: THREE.DoubleSide, blend: false,
  fragHead: `
    float cellEdge(vec2 p){ vec2 i=floor(p), f=fract(p); float d=1.0;
      for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 g=vec2(float(x),float(y));
        vec2 o=vec2(tex((i+g)*0.13).a, tex((i+g)*0.13+7.3).a);
        d=min(d,length(g+o-f)); }
      return d; }
  `,
  frag: `
    vec2 p = vUv*vec2(26.0,10.0);
    float ce = cellEdge(p);
    float vein = smoothstep(0.10,0.02,ce);          // cellular net
    // main longitudinal veins
    float mv = abs(sin(vUv.y*3.14159*5.0));
    vein = max(vein, smoothstep(0.08,0.02,mv)*0.8);
    // cross veins
    float cv = abs(sin(vUv.x*3.14159*40.0));
    vein = max(vein, smoothstep(0.05,0.01,cv)*0.4);
    // pterostigma: small dark cell near leading edge at 0.7 span
    float ps = smoothstep(0.06,0.03,length((vUv-vec2(0.72,0.12))*vec2(6.0,3.0)));
    vec3 membrane = vec3(0.85,0.9,0.92);
    vec3 veinCol = vec3(0.12,0.16,0.14);
    vec3 col = mix(membrane, veinCol, vein);
    col = mix(col, vec3(0.25,0.12,0.05), ps);
    s.alb = col;
    s.a = 0.28 + 0.6*vein + 0.5*ps;                 // mostly transparent membrane
    s.rough = 0.25; s.spec = 0.6; s.coat = 0.4;
    s.trans = 0.7; s.transCol = vec3(0.9,0.95,1.0);
  `
});

// hoverfly / bumblebee fur: bands + fuzz
const FUR = insectLit({
  uniforms: { uBandCol: { value: new THREE.Color(0.95, 0.8, 0.15) }, uTail: { value: 0 } },
  vertHead: 'varying vec3 vL;',
  vert: 'vL = position;',
  fragHead: 'varying vec3 vL; uniform vec3 uBandCol; uniform float uTail;',
  frag: `
    float n = tex(vUv*vec2(40.0,20.0)).a;
    float n2 = tex(vUv*vec2(120.0,60.0)).b;
    // bands along body length (z local)
    float b = sin(vL.z*18.0);
    float band = smoothstep(-0.1,0.4,b);
    vec3 dark = vec3(0.03,0.025,0.02);
    vec3 col = mix(dark, uBandCol, band);
    // white tail tip
    float tail = smoothstep(0.55,0.8,vL.z*2.0+0.5);
    col = mix(col, vec3(0.85,0.83,0.78), tail*uTail);
    col *= 0.7+0.6*n+0.2*n2;
    s.alb = col;
    s.rough = 0.85; s.spec = 0.15;
    s.sheen = 0.5*col;                              // fuzzy rim
    s.n = normalize(vN + vec3((n2-0.5)*0.6,(n-0.5)*0.6,0.0));
  `
});

// ladybird elytra: glossy red dome with 7 black spots
const LADYBIRD = insectLit({
  frag: `
    vec2 p = vUv*2.0-1.0;
    float n = tex(vUv*30.0).a;
    vec3 red = vec3(0.75,0.06,0.03)*(0.85+0.3*n);
    // 7 spots: 3 per side + 1 centre at the seam
    float spots = 0.0;
    spots += smoothstep(0.16,0.12,length(p-vec2(0.0,0.55)));
    spots += smoothstep(0.14,0.10,length(p-vec2(0.45,0.25)));
    spots += smoothstep(0.14,0.10,length(p-vec2(-0.45,0.25)));
    spots += smoothstep(0.13,0.09,length(p-vec2(0.55,-0.25)));
    spots += smoothstep(0.13,0.09,length(p-vec2(-0.55,-0.25)));
    spots += smoothstep(0.12,0.08,length(p-vec2(0.35,-0.6)));
    spots += smoothstep(0.12,0.08,length(p-vec2(-0.35,-0.6)));
    spots = clamp(spots,0.0,1.0);
    s.alb = mix(red, vec3(0.02), spots);
    s.rough = 0.18; s.coat = 1.0; s.spec = 0.8;     // wet glossy shell
    s.n = normalize(vN + vec3(0.0,0.0,(n-0.5)*0.05));
  `
});

// grasshopper green chitin
const GRASSHOPPER = insectLit({
  frag: `
    float n = tex(vUv*25.0).a;
    s.alb *= 0.8+0.4*n;
    s.rough = 0.5; s.coat = 0.2;
    s.sheen = 0.1*s.alb;
  `
});

// compound eye: hexagonal facet mosaic
const EYE = insectLit({
  fragHead: `
    float hex(vec2 p){ vec2 s=vec2(1.0,1.732); vec2 a=mod(p,s)-s*0.5; vec2 b=mod(p-s*0.5,s)-s*0.5;
      vec2 gv = dot(a,a)<dot(b,b)?a:b; return max(abs(gv.x)*0.866+abs(gv.y)*0.5, abs(gv.y)); }
  `,
  frag: `
    vec2 p = vUv*vec2(60.0,30.0);
    float h = hex(p);
    float facet = smoothstep(0.45,0.5,h);
    vec3 base = vC.rgb;
    s.alb = base*(0.7+0.5*facet);
    s.rough = 0.12; s.coat = 1.0; s.spec = 1.0;
    s.n = normalize(vN + vec3((tex(p*0.5).a-0.5)*0.2,0.0,0.0));
  `
});

// ---------------------------------------------------------------------------
// geometry builders (called once at load)
// ---------------------------------------------------------------------------

// ---- butterfly (Aglais io), wingspan 5.5 cm ----
function buildButterflyGeo(seed) {
  const r = rng(seed);
  const body = new Geo();
  // thorax + abdomen, furry
  furryBody(body, 0, 0, 0.1, 0.16, 0.15, 0.42, 10, 8,
    () => [0.06, 0.04, 0.03, 1], 300, 0.09, () => [0.12, 0.09, 0.06, 1], seed);
  furryBody(body, 0, -0.01, -0.45, 0.11, 0.10, 0.55, 8, 8,
    () => [0.08, 0.05, 0.03, 1], 300, 0.07, () => [0.15, 0.10, 0.06, 1], seed + 1);
  // head
  body.ellipsoid(0, 0.02, 0.55, 0.11, 0.11, 0.11, 8, 6, [0.05, 0.03, 0.02, 1]);
  // eyes
  body.ellipsoid(0.08, 0.04, 0.6, 0.05, 0.06, 0.05, 6, 5, [0.02, 0.02, 0.03, 1]);
  body.ellipsoid(-0.08, 0.04, 0.6, 0.05, 0.06, 0.05, 6, 5, [0.02, 0.02, 0.03, 1]);
  // clubbed antennae
  for (const s of [-1, 1]) {
    const pts = [];
    for (let i = 0; i <= 6; i++) {
      const u = i / 6;
      pts.push(new THREE.Vector3(s * (0.05 + 0.22 * u), 0.08 + 0.18 * u, 0.6 + 0.3 * u - 0.1 * u * u));
    }
    body.tube(pts, (u) => 0.012 * (1 - 0.4 * u), 8, [0.05, 0.04, 0.03, 1], 0);
    body.ellipsoid(pts[6].x, pts[6].y, pts[6].z, 0.025, 0.035, 0.025, 6, 4, [0.08, 0.06, 0.04, 1]);
  }
  // curled proboscis
  const pr = [];
  for (let i = 0; i <= 10; i++) {
    const a = i / 10 * TAU * 1.5;
    pr.push(new THREE.Vector3(0, -0.05 - 0.03 * Math.sin(a), 0.62 + 0.05 * Math.cos(a) - i * 0.004));
  }
  body.tube(pr, 0.008, 12, [0.1, 0.07, 0.05, 1], 0);
  // legs (6, thin, tucked)
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) {
    const hip = new THREE.Vector3(s * 0.1, -0.08, 0.25 - i * 0.2);
    walkLeg(body, hip, s, i * 1.1, 0.35, [0.05, 0.04, 0.03, 1], 0.012, 0.2);
  }
  // wings: forewing + hindwing per side, painted by uv
  const wings = new Geo();
  const fw = wingGeo({ span: 1.55, chord: 1.0, sweep: 0.35, camber: 0.05, seg: 12, cseg: 5, uvScale: 1 });
  const hw = wingGeo({ span: 1.15, chord: 0.95, sweep: 0.15, camber: 0.05, seg: 10, cseg: 5, uvScale: 1 });
  // forewing root at thorax, hindwing slightly behind and below
  const fwM = new THREE.Matrix4().makeTranslation(0.1, 0.05, 0.15);
  const hwM = new THREE.Matrix4().makeTranslation(0.1, 0.02, -0.25);
  for (const s of [-1, 1]) {
    const mir = new THREE.Matrix4().makeScale(s, 1, 1);
    wings.add(fw, new THREE.Matrix4().multiplyMatrices(fwM, mir));
    wings.add(hw, new THREE.Matrix4().multiplyMatrices(hwM, mir));
  }
  return { body, wings, fw, hw };
}

// ---- dragonfly (Aeshna), 7 cm ----
function buildDragonflyGeo(seed) {
  const body = new Geo();
  // huge eyes
  body.ellipsoid(0.09, 0.05, 0.55, 0.11, 0.12, 0.12, 10, 8, [0.15, 0.35, 0.4, 1]);
  body.ellipsoid(-0.09, 0.05, 0.55, 0.11, 0.12, 0.12, 10, 8, [0.15, 0.35, 0.4, 1]);
  // thorax, fuzzy
  furryBody(body, 0, 0, 0.2, 0.16, 0.16, 0.35, 10, 8,
    () => [0.05, 0.25, 0.2, 1], 200, 0.05, () => [0.1, 0.35, 0.3, 1], seed);
  // long segmented abdomen: 10 segments, blue-green mosaic
  const segs = 10;
  for (let i = 0; i < segs; i++) {
    const u = i / (segs - 1);
    const z = -0.15 - u * 1.9;
    const rad = 0.075 * (1 - 0.5 * u) * (i === 0 ? 1.2 : 1);
    const col = i % 2 === 0 ? [0.05, 0.45, 0.55, 1] : [0.08, 0.2, 0.35, 1];
    body.ellipsoid(0, 0, z, rad, rad, 0.11, 8, 6, col);
    // black ring between segments
    body.ellipsoid(0, 0, z - 0.1, rad * 0.9, rad * 0.9, 0.02, 8, 4, [0.02, 0.03, 0.04, 1]);
  }
  // legs, spiny, dangling
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) {
    const hip = new THREE.Vector3(s * 0.12, -0.1, 0.3 - i * 0.15);
    const knee = hip.clone().add(new THREE.Vector3(s * 0.2, -0.15, 0.1));
    const foot = knee.clone().add(new THREE.Vector3(s * 0.1, -0.25, -0.1));
    leg(body, [hip, knee, foot], 0.015, [0.05, 0.1, 0.1, 1], seed);
  }
  // wings: 4 clear veined, fore and hind
  const wings = new Geo();
  const fw = wingGeo({ span: 2.2, chord: 0.55, sweep: 0.1, camber: 0.02, seg: 14, cseg: 3, uvScale: 1 });
  const hw = wingGeo({ span: 2.0, chord: 0.65, sweep: -0.05, camber: 0.02, seg: 14, cseg: 3, uvScale: 1 });
  for (const s of [-1, 1]) {
    const mir = new THREE.Matrix4().makeScale(s, 1, 1);
    wings.add(fw, new THREE.Matrix4().multiplyMatrices(new THREE.Matrix4().makeTranslation(0.08, 0.08, 0.3), mir));
    wings.add(hw, new THREE.Matrix4().multiplyMatrices(new THREE.Matrix4().makeTranslation(0.08, 0.06, -0.05), mir));
  }
  // blurred fans for fast flight (5 blades over the stroke)
  const fanF = wingFan(fw, 5, 1.2, [1, 1, 1, 0.5]);
  const fanH = wingFan(hw, 5, 1.2, [1, 1, 1, 0.5]);
  const fans = new Geo();
  for (const s of [-1, 1]) {
    const mir = new THREE.Matrix4().makeScale(s, 1, 1);
    fans.add(fanF, new THREE.Matrix4().multiplyMatrices(new THREE.Matrix4().makeTranslation(0.08, 0.08, 0.3), mir));
    fans.add(fanH, new THREE.Matrix4().multiplyMatrices(new THREE.Matrix4().makeTranslation(0.08, 0.06, -0.05), mir));
  }
  return { body, wings, fans };
}

// ---- ladybird, 0.7 cm ----
function buildLadybirdGeo(seed) {
  const g = new Geo();
  // domed elytra (two halves), glossy red with 7 spots
  const el = new Geo();
  el.ellipsoid(0, 0.12, -0.05, 0.32, 0.22, 0.42, 14, 10, [1, 1, 1, 1]);
  // split seam
  el.quad(el.vert([-0.01, 0.3, -0.45], [0, 1, 0], 0, 0, [0.02, 0.02, 0.02, 1]),
          el.vert([0.01, 0.3, -0.45], [0, 1, 0], 1, 0, [0.02, 0.02, 0.02, 1]),
          el.vert([0.01, 0.3, 0.35], [0, 1, 0], 1, 1, [0.02, 0.02, 0.02, 1]),
          el.vert([-0.01, 0.3, 0.35], [0, 1, 0], 0, 1, [0.02, 0.02, 0.02, 1]));
  g.add(el, new THREE.Matrix4());
  // pronotum: black with white patches
  g.ellipsoid(0, 0.1, 0.38, 0.22, 0.14, 0.16, 10, 8, [0.03, 0.03, 0.03, 1]);
  g.ellipsoid(0.16, 0.12, 0.4, 0.06, 0.08, 0.1, 6, 5, [0.85, 0.85, 0.8, 1]);
  g.ellipsoid(-0.16, 0.12, 0.4, 0.06, 0.08, 0.1, 6, 5, [0.85, 0.85, 0.8, 1]);
  // head
  g.ellipsoid(0, 0.06, 0.52, 0.1, 0.08, 0.08, 8, 6, [0.02, 0.02, 0.02, 1]);
  // legs, walking
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) {
    const hip = new THREE.Vector3(s * 0.2, 0.0, 0.3 - i * 0.25);
    walkLeg(g, hip, s, i * 2.1, 0.22, [0.02, 0.02, 0.02, 1], 0.015, 0.3);
  }
  // antennae
  for (const s of [-1, 1]) {
    const pts = [new THREE.Vector3(s * 0.05, 0.1, 0.55), new THREE.Vector3(s * 0.12, 0.16, 0.65), new THREE.Vector3(s * 0.18, 0.14, 0.72)];
    g.tube(pts, 0.01, 6, [0.03, 0.03, 0.03, 1], 0);
  }
  return { body: g, elytra: el };
}

// ---- hoverfly, 1.1 cm ----
function buildHoverflyGeo(seed) {
  const g = new Geo();
  // big red-brown eyes
  g.ellipsoid(0.08, 0.06, 0.3, 0.09, 0.1, 0.1, 8, 6, [0.4, 0.12, 0.06, 1]);
  g.ellipsoid(-0.08, 0.06, 0.3, 0.09, 0.1, 0.1, 8, 6, [0.4, 0.12, 0.06, 1]);
  // thorax + banded abdomen
  furryBody(g, 0, 0, 0.05, 0.14, 0.13, 0.25, 10, 8,
    () => [0.1, 0.08, 0.02, 1], 150, 0.04, () => [0.3, 0.25, 0.05, 1], seed);
  const ab = new Geo();
  ab.ellipsoid(0, 0, -0.35, 0.13, 0.12, 0.35, 10, 8, [1, 1, 1, 1]);
  g.add(ab, new THREE.Matrix4());
  // legs
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) {
    const hip = new THREE.Vector3(s * 0.1, -0.08, 0.1 - i * 0.15);
    walkLeg(g, hip, s, i * 1.7, 0.2, [0.05, 0.04, 0.02, 1], 0.012, 0.3);
  }
  // wings: small clear pair
  const wings = new Geo();
  const w = wingGeo({ span: 0.7, chord: 0.25, sweep: 0.1, camber: 0.02, seg: 8, cseg: 3, uvScale: 1 });
  for (const s of [-1, 1]) {
    wings.add(w, new THREE.Matrix4().multiplyMatrices(new THREE.Matrix4().makeTranslation(0.06, 0.06, 0.1), new THREE.Matrix4().makeScale(s, 1, 1)));
  }
  const fan = new Geo();
  const f = wingFan(w, 4, 1.0, [1, 1, 1, 0.5]);
  for (const s of [-1, 1]) {
    fan.add(f, new THREE.Matrix4().multiplyMatrices(new THREE.Matrix4().makeTranslation(0.06, 0.06, 0.1), new THREE.Matrix4().makeScale(s, 1, 1)));
  }
  return { body: g, wings, fan };
}

// ---- bumblebee (Bombus terrestris), 2.2 cm, very furry ----
function buildBumblebeeGeo(seed) {
  const g = new Geo();
  // head
  g.ellipsoid(0, 0.02, 0.55, 0.18, 0.18, 0.18, 10, 8, [0.05, 0.04, 0.03, 1]);
  g.ellipsoid(0.12, 0.06, 0.6, 0.08, 0.09, 0.08, 8, 6, [0.02, 0.02, 0.02, 1]);
  g.ellipsoid(-0.12, 0.06, 0.6, 0.08, 0.09, 0.08, 8, 6, [0.02, 0.02, 0.02, 1]);
  // thorax: yellow band, very furry
  furryBody(g, 0, 0, 0.15, 0.28, 0.26, 0.45, 12, 10,
    () => [0.9, 0.75, 0.1, 1], 1500, 0.12, () => [0.95, 0.8, 0.15, 1], seed);
  // abdomen: black with yellow bands and white tail, very furry
  furryBody(g, 0, -0.02, -0.55, 0.26, 0.24, 0.6, 12, 10,
    (n) => { const z = n.z; return z > 0.6 ? [0.85, 0.83, 0.78, 1] : (Math.sin(z * 8) > 0 ? [0.9, 0.75, 0.1, 1] : [0.04, 0.03, 0.02, 1]); },
    2000, 0.11, () => [0.9, 0.78, 0.2, 1], seed + 1);
  // legs with pollen loads (corbiculae)
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) {
    const hip = new THREE.Vector3(s * 0.2, -0.15, 0.25 - i * 0.3);
    const knee = hip.clone().add(new THREE.Vector3(s * 0.25, -0.2, 0.05));
    const foot = knee.clone().add(new THREE.Vector3(s * 0.1, -0.3, -0.1));
    leg(g, [hip, knee, foot], 0.025, [0.05, 0.04, 0.02, 1], seed);
    if (i === 1) g.ellipsoid(foot.x, foot.y + 0.05, foot.z, 0.06, 0.08, 0.06, 6, 5, [0.95, 0.8, 0.1, 1]); // pollen load
  }
  // wings
  const wings = new Geo();
  const w = wingGeo({ span: 1.0, chord: 0.35, sweep: 0.15, camber: 0.03, seg: 10, cseg: 3, uvScale: 1 });
  for (const s of [-1, 1]) {
    wings.add(w, new THREE.Matrix4().multiplyMatrices(new THREE.Matrix4().makeTranslation(0.1, 0.12, 0.2), new THREE.Matrix4().makeScale(s, 1, 1)));
  }
  const fan = new Geo();
  const f = wingFan(w, 5, 1.3, [1, 1, 1, 0.5]);
  for (const s of [-1, 1]) {
    fan.add(f, new THREE.Matrix4().multiplyMatrices(new THREE.Matrix4().makeTranslation(0.1, 0.12, 0.2), new THREE.Matrix4().makeScale(s, 1, 1)));
  }
  return { body: g, wings, fan };
}

// ---- grasshopper, 2.5 cm, green ----
function buildGrasshopperGeo(seed) {
  const g = new Geo();
  // head with big eye and chewing mouthparts
  g.ellipsoid(0, 0.1, 0.7, 0.18, 0.2, 0.2, 10, 8, [0.2, 0.45, 0.1, 1]);
  g.ellipsoid(0.14, 0.16, 0.75, 0.08, 0.1, 0.08, 8, 6, [0.1, 0.2, 0.05, 1]);
  g.ellipsoid(-0.14, 0.16, 0.75, 0.08, 0.1, 0.08, 8, 6, [0.1, 0.2, 0.05, 1]);
  // pronotum (saddle)
  g.ellipsoid(0, 0.15, 0.35, 0.2, 0.18, 0.3, 10, 8, [0.25, 0.5, 0.12, 1]);
  // abdomen
  g.ellipsoid(0, 0.1, -0.3, 0.18, 0.16, 0.55, 10, 8, [0.2, 0.45, 0.1, 1]);
  // hind legs: big femur, long tibia, for jumping
  for (const s of [-1, 1]) {
    const hip = new THREE.Vector3(s * 0.15, 0.1, -0.1);
    const knee = new THREE.Vector3(s * 0.45, 0.35, -0.5);
    const ankle = new THREE.Vector3(s * 0.5, -0.1, -0.9);
    const foot = new THREE.Vector3(s * 0.55, -0.35, -1.1);
    leg(g, [hip, knee], 0.06, [0.3, 0.55, 0.15, 1], seed);   // femur thick
    leg(g, [knee, ankle, foot], 0.025, [0.2, 0.4, 0.1, 1], seed); // tibia thin
  }
  // mid + front legs
  for (let i = 0; i < 2; i++) for (const s of [-1, 1]) {
    const hip = new THREE.Vector3(s * 0.15, 0.0, 0.4 - i * 0.3);
    walkLeg(g, hip, s, i * 1.3, 0.35, [0.2, 0.4, 0.1, 1], 0.02, 0.3);
  }
  // antennae
  for (const s of [-1, 1]) {
    const pts = [new THREE.Vector3(s * 0.06, 0.2, 0.85), new THREE.Vector3(s * 0.15, 0.4, 1.1), new THREE.Vector3(s * 0.2, 0.55, 1.3)];
    g.tube(pts, 0.012, 8, [0.15, 0.3, 0.08, 1], 0);
  }
  // wings folded along the back
  const wings = new Geo();
  const w = wingGeo({ span: 1.2, chord: 0.3, sweep: 0.0, camber: 0.02, seg: 10, cseg: 3, uvScale: 1 });
  for (const s of [-1, 1]) {
    const m = new THREE.Matrix4().makeRotationY(s * 0.1);
    m.premultiply(new THREE.Matrix4().makeRotationZ(-Math.PI / 2 + s * 0.05));
    m.premultiply(new THREE.Matrix4().makeTranslation(0, 0.22, 0.2));
    wings.add(w, m);
  }
  return { body: g, wings };
}

// ---- a grass blade for the ladybird to walk on ----
function buildLadybirdBlade(seed) {
  const g = new Geo();
  const r = rng(seed);
  const h = 22, w = 0.5;
  const segs = 8;
  const rows = [];
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const y = u * h;
    const bend = u * u * 3.0;
    const ww = w * (1 - u * 0.8);
    const row = [];
    for (const s of [-1, 1]) {
      row.push(g.vert([s * ww, y, bend], [0, 0, 1], (s + 1) / 2, u, [0.06, 0.14, 0.03, 1]));
    }
    rows.push(row);
  }
  for (let i = 0; i < segs; i++) g.quad(rows[i][0], rows[i][1], rows[i + 1][1], rows[i + 1][0]);
  return g;
}

// ---- a reed for the dragonfly at the stream ----
function buildReed(seed) {
  const g = new Geo();
  const r = rng(seed);
  const h = 40;
  const pts = [];
  for (let i = 0; i <= 8; i++) {
    const u = i / 8;
    pts.push(new THREE.Vector3(Math.sin(u * 3) * 1.5, u * h, Math.cos(u * 2) * 1.0));
  }
  g.tube(pts, (u) => 0.25 * (1 - 0.5 * u), 12, [0.15, 0.25, 0.08, 1], 1);
  // seed head
  g.ellipsoid(pts[8].x, pts[8].y, pts[8].z, 0.4, 1.5, 0.4, 8, 8, [0.3, 0.2, 0.1, 1]);
  return g;
}

// ---------------------------------------------------------------------------
// paths: closed form in t
// ---------------------------------------------------------------------------

// butterfly 1: flies in from the right, crosses in front 11.9-13.4, lands on a leaf
function butterfly1Pose(t) {
  // approach from right ahead, cross, then land at left
  const t0 = 11.9, t1 = 13.4;
  const u = clamp((t - t0) / (t1 - t0));
  // start far right ahead, end on a leaf at left
  const start = new THREE.Vector3(60, 40, -420);
  const cross = new THREE.Vector3(-5, 30, -380);   // crosses ~25 cm in front of camera at t~12.6
  const land = new THREE.Vector3(-25, 22, -360);   // lands on a leaf at left
  const p = new THREE.Vector3();
  if (u < 0.5) p.lerpVectors(start, cross, smooth(0, 0.5, u));
  else p.lerpVectors(cross, land, smooth(0.5, 1, u));
  // fluttering: vertical bob + slight lateral
  const fl = Math.sin(t * 9 * TAU) * 0.5 + Math.sin(t * 23) * 0.2;
  p.y += fl * 1.5 * (1 - smooth(0.8, 1, u));
  p.x += Math.sin(t * 13) * 0.8 * (1 - u);
  // heading: velocity direction
  const dt = 0.01;
  const u2 = clamp((t + dt - t0) / (t1 - t0));
  const p2 = new THREE.Vector3();
  if (u2 < 0.5) p2.lerpVectors(start, cross, smooth(0, 0.5, u2));
  else p2.lerpVectors(cross, land, smooth(0.5, 1, u2));
  p2.y += (Math.sin((t + dt) * 9 * TAU) * 0.5) * 1.5 * (1 - smooth(0.8, 1, u2));
  const d = p2.sub(p);
  if (d.lengthSq() < 1e-8) d.set(0, 0, 1);
  return { pos: p, dir: d.normalize(), flap: Math.sin(t * 9 * TAU), glide: smooth(0.3, 0.5, u) * (1 - smooth(0.7, 0.9, u)) };
}

// butterfly 2: small blue over the flower field 16-19 and 26-28
function butterfly2Pose(t) {
  const c = new THREE.Vector3(300, 130, -1000);
  const r = 40;
  const a = t * 0.7;
  const p = new THREE.Vector3(c.x + Math.cos(a) * r, c.y + Math.sin(t * 2.3) * 8, c.z + Math.sin(a) * r);
  const d = new THREE.Vector3(-Math.sin(a), Math.cos(t * 2.3) * 0.3, Math.cos(a)).normalize();
  return { pos: p, dir: d, flap: Math.sin(t * 11 * TAU), glide: 0.3 };
}

// dragonfly 1: hovers and darts past 14.9-16.2, from ahead-left to right, 18 cm from us
function dragonfly1Pose(t) {
  const t0 = 14.9, t1 = 16.2;
  const u = clamp((t - t0) / (t1 - t0));
  // hover point ahead-left, then dart to the right
  const hover = new THREE.Vector3(-30, 35, -430);
  const dart = new THREE.Vector3(50, 40, -400);
  const p = new THREE.Vector3();
  if (u < 0.4) {
    // hovering: small figure-eight
    p.copy(hover);
    p.x += Math.sin(t * 3) * 3; p.y += Math.sin(t * 5) * 1.5; p.z += Math.cos(t * 3) * 2;
  } else {
    const v = smooth(0.4, 1, u);
    p.lerpVectors(hover, dart, v);
    p.y += Math.sin(v * Math.PI) * 8;   // arc up
  }
  const dt = 0.01;
  const u2 = clamp((t + dt - t0) / (t1 - t0));
  const p2 = new THREE.Vector3();
  if (u2 < 0.4) { p2.copy(hover); p2.x += Math.sin((t + dt) * 3) * 3; p2.y += Math.sin((t + dt) * 5) * 1.5; p2.z += Math.cos((t + dt) * 3) * 2; }
  else { const v = smooth(0.4, 1, u2); p2.lerpVectors(hover, dart, v); p2.y += Math.sin(v * Math.PI) * 8; }
  const d = p2.sub(p);
  if (d.lengthSq() < 1e-8) d.set(1, 0, 0);
  return { pos: p, dir: d.normalize(), speed: u > 0.4 ? 1 : 0 };
}

// dragonfly 2: rests on a reed at the stream 28-30, near (30,22,-1225) but >=14 cm from path
function dragonfly2Pose(t) {
  const p = new THREE.Vector3(30, 22, -1225);
  // small idle: abdomen curl, head turn
  return { pos: p, dir: new THREE.Vector3(0.3, 0.1, 1).normalize(), rest: true, t };
}

// ladybird: on a blade at 11 cm left of path at t~11.4, camera ~(-10,25,-350)
function ladybirdPose(t) {
  // its own blade at (-21, groundY, -350), walking up slowly
  const bx = -21, bz = -350;
  const by = groundY(bx, bz);
  const climb = (t * 0.3) % 1;   // slow loop up the blade
  const y = by + 2 + climb * 16;
  const p = new THREE.Vector3(bx + Math.sin(climb * Math.PI) * 0.5, y, bz);
  return { pos: p, dir: new THREE.Vector3(0, 1, 0.1).normalize(), climb };
}

// hoverflies: 5 of them, hanging still and jerking to new places
function hoverflyPose(i, t) {
  const r = rng(1000 + i * 77);
  // home range near (-10..40, 45..70, -600..-560) at 12.6-14, by flowers 17-21
  const inFlower = t > 16 && t < 22;
  const cx = inFlower ? 280 + i * 15 : -10 + i * 12;
  const cy = inFlower ? 125 + i * 5 : 45 + i * 6;
  const cz = inFlower ? -1000 - i * 20 : -600 + i * 10;
  // jerky: pick a new offset every ~0.4 s using stepped noise
  const step = Math.floor(t * 2.5);
  const jx = noise1(step * 1.7 + i * 13, 5) * 6;
  const jy = noise1(step * 2.3 + i * 7, 6) * 3;
  const jz = noise1(step * 1.1 + i * 3, 7) * 6;
  // smooth interpolation between steps for a jerk
  const f = (t * 2.5) % 1;
  const jx2 = noise1((step + 1) * 1.7 + i * 13, 5) * 6;
  const jy2 = noise1((step + 1) * 2.3 + i * 7, 6) * 3;
  const jz2 = noise1((step + 1) * 1.1 + i * 3, 7) * 6;
  const k = smooth(0.7, 1, f);   // hold then jerk
  const p = new THREE.Vector3(
    cx + lerp(jx, jx2, k),
    cy + lerp(jy, jy2, k) + Math.sin(t * 8 + i) * 0.3,
    cz + lerp(jz, jz2, k)
  );
  const d = new THREE.Vector3(Math.sin(t * 3 + i), 0.1, Math.cos(t * 3 + i)).normalize();
  return { pos: p, dir: d };
}

// bumblebee: lumbering past at 17.6-18.8, 25 cm to the left
function bumblebeePose(t) {
  const t0 = 17.6, t1 = 18.8;
  const u = clamp((t - t0) / (t1 - t0));
  // camera near sunflower approach; bumblebee 25 cm to the left
  const start = new THREE.Vector3(250, 120, -1050);
  const end = new THREE.Vector3(200, 115, -1090);
  const p = new THREE.Vector3().lerpVectors(start, end, u);
  p.x -= 25;   // 25 cm to the left
  p.y += Math.sin(t * 6) * 1.5;   // lumbering bob
  const d = end.clone().sub(start).normalize();
  return { pos: p, dir: d, flap: Math.sin(t * 20 * TAU) };
}

// grasshopper: on a stem at right of path at t~12.3 ((26,30,-470), 9 cm), leaps away at 12.35
function grasshopperPose(t) {
  const base = new THREE.Vector3(26, 30, -470);
  const leapT = 12.35;
  if (t < leapT) {
    // sitting, turning head
    return { pos: base, dir: new THREE.Vector3(-0.3, 0.1, 1).normalize(), sit: true, headTurn: Math.sin(t * 2) * 0.5 };
  }
  // leap away: ballistic
  const dt = t - leapT;
  const v0 = new THREE.Vector3(30, 40, -20);
  const g = new THREE.Vector3(0, -980, 0);   // cm/s^2
  const p = base.clone().addScaledVector(v0, dt).addScaledVector(g, 0.5 * dt * dt);
  const d = v0.clone().addScaledVector(g, dt).normalize();
  return { pos: p, dir: d, leap: true, dt };
}

// ---------------------------------------------------------------------------
// main builder
// ---------------------------------------------------------------------------
export async function buildInsects(ctx) {
  const group = new THREE.Group();
  const over = new THREE.Group();
  const { breathe } = ctx;

  // shared geometries
  const bf = buildButterflyGeo(11);
  const df = buildDragonflyGeo(22);
  const lb = buildLadybirdGeo(33);
  const hf = buildHoverflyGeo(44);
  const bb = buildBumblebeeGeo(55);
  const gh = buildGrasshopperGeo(66);
  const blade = buildLadybirdBlade(77);
  const reed = buildReed(88);

  // materials
  const matChitin = CHITIN;
  const matButterfly = BUTTERFLY;
  const matDfWing = DRAGONFLY_WING;
  const matFur = FUR;
  const matLady = LADYBIRD;
  const matGrass = GRASSHOPPER;
  const matEye = EYE;

  // ---- butterfly 1 (hero) ----
  const bfBodyMesh = casts(new THREE.Mesh(bf.body.build(), matChitin));
  const bfWingMesh = casts(new THREE.Mesh(bf.wings.build(), matButterfly));
  const bfGroup = new THREE.Group();
  bfGroup.add(bfBodyMesh); bfGroup.add(bfWingMesh);
  // wings are separate children so they can flap: rebuild wings as two halves
  // (we built them combined; for flapping we rotate the whole wing mesh slightly)
  // For proper flapping, split: left/right wing pivots
  // Simpler: use two wing meshes with pivot at root
  bfGroup.remove(bfWingMesh);
  const wingL = new THREE.Mesh(bf.wings.build(), matButterfly);
  // we need per-side pivots; rebuild wings as two geos
  // (reuse: build left and right separately)
  const wingGeoL = new Geo(); const wingGeoR = new Geo();
  {
    const fw = wingGeo({ span: 1.55, chord: 1.0, sweep: 0.35, camber: 0.05, seg: 12, cseg: 5 });
    const hw = wingGeo({ span: 1.15, chord: 0.95, sweep: 0.15, camber: 0.05, seg: 10, cseg: 5 });
    wingGeoL.add(fw, new THREE.Matrix4().makeTranslation(0.1, 0.05, 0.15));
    wingGeoL.add(hw, new THREE.Matrix4().makeTranslation(0.1, 0.02, -0.25));
    wingGeoR.add(fw, new THREE.Matrix4().multiplyMatrices(new THREE.Matrix4().makeTranslation(0.1, 0.05, 0.15), new THREE.Matrix4().makeScale(-1, 1, 1)));
    wingGeoR.add(hw, new THREE.Matrix4().multiplyMatrices(new THREE.Matrix4().makeTranslation(0.1, 0.02, -0.25), new THREE.Matrix4().makeScale(-1, 1, 1)));
  }
  const bfWingL = casts(new THREE.Mesh(wingGeoL.build(), matButterfly));
  const bfWingR = casts(new THREE.Mesh(wingGeoR.build(), matButterfly));
  bfGroup.add(bfWingL); bfGroup.add(bfWingR);
  bfGroup.visible = false;
  group.add(bfGroup);

  // ---- butterfly 2 (small blue) ----
  const bf2Group = new THREE.Group();
  const bf2Body = casts(new THREE.Mesh(bf.body.build(), matChitin));
  const bf2WingL = casts(new THREE.Mesh(wingGeoL.build(), matButterfly));
  const bf2WingR = casts(new THREE.Mesh(wingGeoR.build(), matButterfly));
  bf2Group.add(bf2Body, bf2WingL, bf2WingR);
  bf2Group.scale.setScalar(0.6);
  bf2Group.visible = false;
  group.add(bf2Group);

  // ---- dragonfly 1 (flying, with blurred fans) ----
  const dfGroup = new THREE.Group();
  const dfBody = casts(new THREE.Mesh(df.body.build(), matChitin));
  dfGroup.add(dfBody);
  // crisp wings (when slow) and fans (when fast)
  const dfWings = casts(new THREE.Mesh(df.wings.build(), matDfWing));
  const dfFans = new THREE.Mesh(df.fans.build(), lit({ side: THREE.DoubleSide, blend: true, uniforms: {}, fragHead: DRAGONFLY_WING.fragHead, frag: DRAGONFLY_WING.frag }));
  dfGroup.add(dfWings); dfGroup.add(dfFans);
  dfGroup.visible = false;
  group.add(dfGroup);
  over.add(dfFans);   // blended fans drawn after opaque
  dfGroup.remove(dfFans);

  // ---- dragonfly 2 (resting on reed) ----
  const df2Group = new THREE.Group();
  const df2Body = casts(new THREE.Mesh(df.body.build(), matChitin));
  const df2Wings = casts(new THREE.Mesh(df.wings.build(), matDfWing));
  df2Group.add(df2Body, df2Wings);
  df2Group.visible = false;
  group.add(df2Group);
  const reedMesh = new THREE.Mesh(reed.build(), matGrass);
  reedMesh.position.set(30, groundY(30, -1225), -1225);
  reedMesh.visible = false;
  group.add(reedMesh);

  // ---- ladybird on its blade ----
  const lbGroup = new THREE.Group();
  const lbBody = casts(new THREE.Mesh(lb.body.build(), matChitin));
  const lbElytra = casts(new THREE.Mesh(lb.elytra.build(), matLady));
  lbGroup.add(lbBody, lbElytra);
  lbGroup.scale.setScalar(0.7);
  lbGroup.visible = false;
  group.add(lbGroup);
  const bladeMesh = new THREE.Mesh(blade.build(), matGrass);
  bladeMesh.position.set(-21, groundY(-21, -350), -350);
  bladeMesh.visible = false;
  group.add(bladeMesh);

  // ---- hoverflies (5) ----
  const hfGroup = new THREE.Group();
  const hfMeshes = [];
  for (let i = 0; i < 5; i++) {
    const h = new THREE.Group();
    const body = new THREE.Mesh(hf.body.build(), matFur);
    const wings = new THREE.Mesh(hf.wings.build(), matDfWing);
    const fan = new THREE.Mesh(hf.fan.build(), lit({ side: THREE.DoubleSide, blend: true, fragHead: DRAGONFLY_WING.fragHead, frag: DRAGONFLY_WING.frag }));
    h.add(body, wings);
    over.add(fan);
    h.visible = false; fan.visible = false;
    hfGroup.add(h);
    hfMeshes.push({ h, fan, wings });
  }
  group.add(hfGroup);

  // ---- bumblebee ----
  const bbGroup = new THREE.Group();
  const bbBody = casts(new THREE.Mesh(bb.body.build(), matFur));
  const bbWings = new THREE.Mesh(bb.wings.build(), matDfWing);
  const bbFan = new THREE.Mesh(bb.fan.build(), lit({ side: THREE.DoubleSide, blend: true, fragHead: DRAGONFLY_WING.fragHead, frag: DRAGONFLY_WING.frag }));
  bbGroup.add(bbBody, bbWings);
  over.add(bbFan);
  bbGroup.visible = false; bbFan.visible = false;
  group.add(bbGroup);

  // ---- grasshopper ----
  const ghGroup = new THREE.Group();
  const ghBody = casts(new THREE.Mesh(gh.body.build(), matGrass));
  const ghWings = new THREE.Mesh(gh.wings.build(), matDfWing);
  ghGroup.add(ghBody, ghWings);
  ghGroup.visible = false;
  group.add(ghGroup);

  // ---- culler for shadow casting (butterfly + dragonfly) ----
  const culler = new Culler([
    { near: bfBodyMesh, far: null, swap: 200, max: 400 },
    { near: dfBody, far: null, swap: 200, max: 400 },
  ]);

  // ---- update: place everything as a pure function of t ----
  function update(t, camera, view) {
    // butterfly 1: 11.9-13.4
    const bfOn = t > 11.5 && t < 14.0;
    bfGroup.visible = bfOn;
    if (bfOn) {
      const p = butterfly1Pose(t);
      bfGroup.position.copy(p.pos);
      const f = frame(p.dir);
      bfGroup.quaternion.setFromRotationMatrix(basisM(new THREE.Vector3(), f.x, f.y, f.z));
      // flap: rotate wings about the body axis (z local)
      const flap = p.flap * (1 - p.glide * 0.7) * 0.9;
      bfWingL.rotation.z = flap;
      bfWingR.rotation.z = -flap;
    }
    // butterfly 2: 16-19 and 26-28
    const bf2On = (t > 16 && t < 19) || (t > 26 && t < 28);
    bf2Group.visible = bf2On;
    if (bf2On) {
      const p = butterfly2Pose(t);
      bf2Group.position.copy(p.pos);
      const f = frame(p.dir);
      bf2Group.quaternion.setFromRotationMatrix(basisM(new THREE.Vector3(), f.x, f.y, f.z));
      const flap = p.flap * 0.9;
      bf2WingL.rotation.z = flap; bf2WingR.rotation.z = -flap;
    }
    // dragonfly 1: 14.9-16.2
    const dfOn = t > 14.7 && t < 16.4;
    dfGroup.visible = dfOn; dfFans.visible = dfOn;
    if (dfOn) {
      const p = dragonfly1Pose(t);
      dfGroup.position.copy(p.pos);
      const f = frame(p.dir);
      dfGroup.quaternion.setFromRotationMatrix(basisM(new THREE.Vector3(), f.x, f.y, f.z));
      // when fast, show fans and hide crisp wings; wings beat fast
      const fast = p.speed > 0.5;
      dfWings.visible = !fast;
      dfFans.visible = fast;
      if (!fast) {
        const beat = Math.sin(t * 30 * TAU) * 0.3;
        dfWings.rotation.z = beat;
      }
    }
    // dragonfly 2: resting 28-30
    const df2On = t > 27.5 && t < 30.5;
    df2Group.visible = df2On; reedMesh.visible = df2On;
    if (df2On) {
      const p = dragonfly2Pose(t);
      df2Group.position.copy(p.pos);
      const f = frame(p.dir);
      df2Group.quaternion.setFromRotationMatrix(basisM(new THREE.Vector3(), f.x, f.y, f.z));
      // idle abdomen curl
      df2Group.rotation.z += Math.sin(t * 1.5) * 0.05;
    }
    // ladybird: 10.5-12.5
    const lbOn = t > 10.5 && t < 12.5;
    lbGroup.visible = lbOn; bladeMesh.visible = lbOn;
    if (lbOn) {
      const p = ladybirdPose(t);
      lbGroup.position.copy(p.pos);
      const f = frame(p.dir);
      lbGroup.quaternion.setFromRotationMatrix(basisM(new THREE.Vector3(), f.x, f.y, f.z));
    }
    // hoverflies: 12.6-14 and 17-21
    const hfOn = (t > 12.6 && t < 14) || (t > 17 && t < 21);
    for (let i = 0; i < 5; i++) {
      const m = hfMeshes[i];
      m.h.visible = hfOn; m.fan.visible = hfOn;
      if (hfOn) {
        const p = hoverflyPose(i, t);
        m.h.position.copy(p.pos);
        const f = frame(p.dir);
        m.h.quaternion.setFromRotationMatrix(basisM(new THREE.Vector3(), f.x, f.y, f.z));
        m.fan.position.copy(p.pos);
        m.fan.quaternion.copy(m.h.quaternion);
        // hoverfly wings beat very fast: always fan
        m.wings.visible = false;
      }
    }
    // bumblebee: 17.6-18.8
    const bbOn = t > 17.4 && t < 19.0;
    bbGroup.visible = bbOn; bbFan.visible = bbOn;
    if (bbOn) {
      const p = bumblebeePose(t);
      bbGroup.position.copy(p.pos);
      const f = frame(p.dir);
      bbGroup.quaternion.setFromRotationMatrix(basisM(new THREE.Vector3(), f.x, f.y, f.z));
      bbWings.visible = false;   // always blurred fan
    }
    // grasshopper: 11.8-13.0
    const ghOn = t > 11.8 && t < 13.0;
    ghGroup.visible = ghOn;
    if (ghOn) {
      const p = grasshopperPose(t);
      ghGroup.position.copy(p.pos);
      const f = frame(p.dir);
      ghGroup.quaternion.setFromRotationMatrix(basisM(new THREE.Vector3(), f.x, f.y, f.z));
      if (p.sit) {
        // head turn: slight yaw
        ghGroup.rotation.y += p.headTurn * 0.3;
      } else {
        // leap: legs extended, wings open
        ghWings.visible = true;
        ghGroup.rotation.x += p.dt * 2;   // tumble
      }
    }
  }

  function cull(camera) {
    culler.see(camera, 0.01);
  }

  return { group, over, from: 8, to: 34, update, cull };
}
