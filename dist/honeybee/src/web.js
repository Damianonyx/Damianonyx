import * as THREE from 'three';
import { clamp, lerp, smooth, pulse, rng, noise1, TAU, DEG } from './util.js';
import { WEB, SUN, groundY } from './layout.js';
import { Geo, at, V, instances, Culler } from './geo.js';
import { U, lit, casts } from './shared.js';
import { pose } from './camera.js';

/* ---------- small helpers ---------- */
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
function basis(n) {
  const N = n.clone().normalize();
  const u = new THREE.Vector3().crossVectors(UP, N).normalize();   // sideways in the web plane
  const v = new THREE.Vector3().crossVectors(N, u).normalize();    // up in the web plane
  return { u, v, N };
}
function hash1(n) { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }
function hash3(x, y, z) { return hash1(x * 12.9898 + y * 78.233 + z * 37.719); }

/* ---------- shared web uniforms (one object, shared by every web material) ---------- */
const WU = {
  uWebC: { value: WEB.c.clone() },
  uWebU: { value: new THREE.Vector3() },
  uWebV: { value: new THREE.Vector3() },
  uWebN: { value: WEB.n.clone().normalize() },
  uShiver: { value: 0 },
  uShiverT: { value: -100 },
  uPix: { value: 0.02 },
  uDew: { value: null },
};

/* tremble + shiver displacement, identical for threads, dew and spider so they stay attached */
const WEB_DISP = /* glsl */`
uniform vec3 uWebC, uWebU, uWebV, uWebN;
uniform float uShiver, uShiverT;
vec3 webDisp(vec3 w){
  vec2 q = vec2(dot(w-uWebC,uWebU), dot(w-uWebC,uWebV));
  float fall = max(0.0, 1.0 - length(q)/19.0);
  float ph = dot(q, vec2(0.55,0.42)) + uTime*1.7;
  vec3 d = uWebN * (0.25*fall*fall*(sin(ph)+0.45*sin(ph*2.3+1.7)));
  float dt = uTime - uShiverT;
  if (dt > 0.0 && dt < 3.0) {
    float r = length(q);
    float env = exp(-dt*1.9) * exp(-r*0.05);
    d += uWebN * (uShiver * env * sin(r*0.85 - dt*26.0));
    d += uWebV * (uShiver*0.25*env*sin(r*0.6 - dt*22.0 + 1.0));
  }
  return d;
}`;

/* ---------- thread material: camera-facing ribbons, min apparent width, back-lit silver ---------- */
function threadMaterial() {
  return lit({
    uniforms: { uPix: WU.uPix, uWebC: WU.uWebC, uWebU: WU.uWebU, uWebV: WU.uWebV, uWebN: WU.uWebN, uShiver: WU.uShiver, uShiverT: WU.uShiverT },
    side: THREE.DoubleSide,
    vertHead: /* glsl */`${WEB_DISP}
      attribute vec3 aW; attribute float aKind; attribute float aSide;
      uniform float uPix;
      varying float vKind; varying float vSide; varying float vFade;`,
    vert: /* glsl */`
      w.xyz += webDisp(w.xyz);
      vec3 Vv = normalize(cameraPosition - w.xyz);
      vec3 T = normalize(aW + vec3(1e-5,0.0,0.0));
      vec3 S = normalize(cross(T, Vv));
      float dist = length(cameraPosition - w.xyz);
      float want = uPix * dist;                 // ~0.8 px apparent width
      float hw = max(uv.x, want*0.5);
      w.xyz += S * (aSide * hw);
      vKind = aKind; vSide = aSide;
      vFade = clamp(uv.x / max(want*0.5, 1e-5), 0.0, 1.0);
      vC.rgb *= mix(1.0, 0.55, 1.0 - vFade);`,
    fragHead: /* glsl */`
      varying float vKind; varying float vSide; varying float vFade;`,
    frag: /* glsl */`
      float edge = 1.0 - abs(vSide);
      s.a = edge * mix(0.85, 0.5, vKind) * (0.35 + 0.65*vFade);
      s.alb = vec3(0.62,0.64,0.66);
      s.rough = 0.25; s.spec = 0.9;
      float back = pow(max(dot(-V, uSun), 0.0), 3.0);
      s.emit = vec3(0.9,0.92,0.95) * (0.25 + 1.6*back) * (0.4+0.6*edge);
      // thin-film interference glints along the thread
      vec3 tn = normalize(vN);
      float cosT = dot(tn, V);
      float film = 1.0 - abs(cosT);
      vec3 irid = 0.5 + 0.5*cos(TAU*(film*2.2 + vec3(0.0,0.33,0.67)));
      s.emit += irid * 0.35 * pow(max(dot(reflect(-uSun,tn),V),0.0), 8.0);`,
  });
}

/* ---------- dew bead material: refraction trick + sun glint + rim ---------- */
function dewMaterial() {
  return lit({
    uniforms: { uWebC: WU.uWebC, uWebU: WU.uWebU, uWebV: WU.uWebV, uWebN: WU.uWebN, uShiver: WU.uShiver, uShiverT: WU.uShiverT, uDew: WU.uDew },
    side: THREE.FrontSide,
    vertHead: /* glsl */`${WEB_DISP}
      uniform vec4 uDew; varying float vSeed;`,
    vert: /* glsl */`
      vSeed = vS.x;
      w.xyz += webDisp(w.xyz);
      // instance space: unit sphere -> bead; keep world normal
`,
    fragHead: /* glsl */`
      uniform vec4 uDew; varying float vSeed;`,
    frag: /* glsl */`
      vec3 N = normalize(vN);
      float F = 0.02 + 0.98*pow(1.0 - max(dot(N,V),0.0), 5.0);
      vec3 R = reflect(-V, N);
      vec3 refr = refract(-V, N, 0.75);
      vec3 bg;
      if (refr.y > 0.0) bg = sky(refr, 1.0);
      else bg = mix(vec3(0.05,0.09,0.03), vec3(0.10,0.12,0.05), clamp(-refr.y*2.0,0.0,1.0));
      vec3 col = mix(bg, sky(R,1.0), F);
      float glint = pow(max(dot(R, uSun),0.0), 900.0);
      col += vec3(1.0,0.95,0.85) * glint * 40.0;
      float rim = pow(1.0 - max(dot(N,V),0.0), 3.0);
      col += vec3(0.7,0.8,0.9) * rim * 0.6;
      s.alb = col; s.emit = col * 0.0; s.rough = 0.05; s.spec = 1.0; s.coat = 1.0;
      s.alb = col; // already shaded
      s.emit = col;`,
  });
}

/* ---------- build the web ---------- */
export async function buildWeb(ctx) {
  const { breathe } = ctx;
  const N = WEB.n.clone().normalize();
  const B = basis(N);
  WU.uWebU.value.copy(B.u); WU.uWebV.value.copy(B.v); WU.uWebN.value.copy(N);
  const C = WEB.c.clone();
  const R = 19; // 38 cm across

  const group = new THREE.Group();
  const over = new THREE.Group();
  group.name = 'web'; over.name = 'webOver';

  /* ----- geometry buffers for threads (ribbons built in shader) ----- */
  const P = [], Nn = [], UV = [], CC = [], WW = [], Kind = [], Side = [], Idx = [];
  let vi = 0;
  function pushVert(p, n, tan, kind, side, radius) {
    P.push(p.x, p.y, p.z);
    Nn.push(n.x, n.y, n.z);
    UV.push(radius, 0);
    CC.push(1, 1, 1, 1);
    WW.push(tan.x, tan.y, tan.z);
    Kind.push(kind); Side.push(side);
    return vi++;
  }
  // polyline -> ribbon strip; kind 0 = radii/frame (thick), 1 = spiral (thin)
  function ribbon(pts, radius, kind) {
    if (pts.length < 2) return;
    const start = vi;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const tan = _v.copy(b).sub(a).normalize().clone();
      const n = N;
      pushVert(p, n, tan, kind, -1, radius);
      pushVert(p, n, tan, kind, +1, radius);
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const a = start + i * 2;
      Idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }

  const r = rng(12345);
  const hubR = 1.6;
  const freeR = 5.2;
  const nRad = 30;

  // irregular radii angles
  const angles = [];
  {
    let a = r.range(0, TAU);
    for (let i = 0; i < nRad; i++) {
      angles.push(a);
      a += TAU / nRad * r.range(0.55, 1.5);
    }
  }
  const radPt = (ang, rad, sag = 0) => {
    const p = C.clone().addScaledVector(B.u, Math.cos(ang) * rad).addScaledVector(B.v, Math.sin(ang) * rad);
    p.addScaledVector(N, sag);
    return p;
  };

  // frame threads: outer polygon connecting radius ends, plus mooring lines
  const framePts = angles.map(a => radPt(a, R * r.range(0.97, 1.03), r.range(-0.3, 0.3)));
  // close frame
  const frameClosed = framePts.concat([framePts[0]]);
  ribbon(frameClosed, 0.014, 0);

  // mooring lines to reeds (at ±21/22 sideways) and down to bank
  const reedL = C.clone().addScaledVector(B.u, -21.5).addScaledVector(B.v, -2).addScaledVector(N, 1.5);
  const reedR = C.clone().addScaledVector(B.u, 22.0).addScaledVector(B.v, 1).addScaledVector(N, -1.0);
  const bank = C.clone().addScaledVector(B.v, -R - 6); bank.y = groundY(bank.x, bank.z) + 0.5;
  ribbon([framePts[0], reedL], 0.012, 0);
  ribbon([framePts[Math.floor(nRad * 0.5)], reedR], 0.012, 0);
  ribbon([framePts[Math.floor(nRad * 0.75)], bank], 0.012, 0);
  ribbon([framePts[Math.floor(nRad * 0.25)], bank], 0.012, 0);

  // radii: hub -> frame, slight sag
  const radLines = [];
  for (let i = 0; i < nRad; i++) {
    const a = angles[i];
    const pts = [];
    const seg = 10;
    for (let k = 0; k <= seg; k++) {
      const t = k / seg;
      const rad = lerp(hubR * 0.4, R * 0.99, t);
      const sag = -0.15 * Math.sin(t * Math.PI) * r.range(0.5, 1.2);
      pts.push(radPt(a, rad, sag));
    }
    radLines.push(pts);
    ribbon(pts, 0.012, 0);
  }

  // hub mesh: irregular small polygon web
  for (let i = 0; i < nRad; i++) {
    const a0 = angles[i], a1 = angles[(i + 1) % nRad];
    const p0 = radPt(a0, hubR * r.range(0.7, 1.1), r.range(-0.2, 0.2));
    const p1 = radPt(a1, hubR * r.range(0.7, 1.1), r.range(-0.2, 0.2));
    ribbon([p0, p1], 0.008, 1);
  }
  // free zone: a few loose irregular threads
  for (let i = 0; i < nRad; i++) {
    const a0 = angles[i], a1 = angles[(i + 1) % nRad];
    if (r() < 0.5) continue;
    const p0 = radPt(a0, freeR * r.range(0.8, 1.1), r.range(-0.3, 0.3));
    const p1 = radPt(a1, freeR * r.range(0.8, 1.1), r.range(-0.3, 0.3));
    ribbon([p0, p1], 0.007, 1);
  }

  // sticky spiral: ~34 turns, sagging between radii
  const turns = 34;
  const spiralPts = [];
  const dewAnchors = []; // {pos, size}
  {
    let prev = null;
    const total = turns * nRad;
    for (let i = 0; i <= total; i++) {
      const t = i / total;
      const rad = lerp(freeR + 0.6, R * 0.96, t);
      const ang = angles[0] + t * turns * TAU;
      const p = radPt(ang, rad, 0);
      // sag between radii: find local segment
      const frac = (ang / TAU * nRad) % 1;
      const sag = -0.22 * Math.sin(frac * Math.PI) * (0.6 + 0.4 * Math.sin(t * 40));
      p.addScaledVector(N, sag);
      spiralPts.push(p);
      // dew: bigger at sagging middle
      if (i % 2 === 0 && r() < 0.85) {
        const mid = Math.sin(frac * Math.PI);
        const sz = r.range(0.025, 0.09) * (0.7 + 0.8 * mid);
        dewAnchors.push({ p: p.clone(), sz });
      }
    }
    ribbon(spiralPts, 0.008, 1);
  }

  // torn gap near camera's way (lower-left): remove some spiral segments, add loose threads
  const gapDir = new THREE.Vector3().addScaledVector(B.u, -0.6).addScaledVector(B.v, -0.8).normalize();
  const gapC = C.clone().addScaledVector(gapDir, R * 0.8);
  // loose waving threads at the gap
  for (let i = 0; i < 7; i++) {
    const a = r.range(0, TAU);
    const base = gapC.clone().addScaledVector(B.u, Math.cos(a) * r.range(0, 2)).addScaledVector(B.v, Math.sin(a) * r.range(0, 2));
    const pts = [base.clone()];
    let cur = base.clone();
    for (let k = 0; k < 4; k++) {
      cur = cur.clone().addScaledVector(B.u, r.range(-1, 1)).addScaledVector(B.v, r.range(-1.5, 0.2)).addScaledVector(N, r.range(-0.5, 0.5));
      pts.push(cur);
    }
    ribbon(pts, 0.006, 1);
  }

  await breathe();

  /* ----- thread mesh ----- */
  const tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  tg.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3));
  tg.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  tg.setAttribute('color', new THREE.Float32BufferAttribute(CC, 4));
  tg.setAttribute('aW', new THREE.Float32BufferAttribute(WW, 3));
  tg.setAttribute('aKind', new THREE.Float32BufferAttribute(Kind, 1));
  tg.setAttribute('aSide', new THREE.Float32BufferAttribute(Side, 1));
  tg.setIndex(Idx);
  const threadMat = threadMaterial();
  const threadMesh = new THREE.Mesh(tg, threadMat);
  threadMesh.frustumCulled = false;
  over.add(threadMesh);

  /* ----- dew beads: instanced spheres, near 80 tris / far 8 tris ----- */
  const dewGeoNear = new THREE.SphereGeometry(1, 10, 8);   // ~140 tris
  const dewGeoFar = new THREE.SphereGeometry(1, 4, 2);     // ~8 tris
  // bake bead scale into instance matrix; store size in aSeed for shader
  const dewItems = dewAnchors.map(d => {
    const m = new THREE.Matrix4().compose(d.p, new THREE.Quaternion(), new THREE.Vector3(d.sz, d.sz, d.sz));
    return { m, seed: [d.sz, 0, 0, 0] };
  });
  const dewMat = dewMaterial();
  const dewNear = instances(dewGeoNear, dewMat, dewItems);
  const dewFar = instances(dewGeoFar, dewMat, dewItems);
  dewNear.frustumCulled = false; dewFar.frustumCulled = false;
  group.add(dewNear); group.add(dewFar);
  casts(dewNear);

  const culler = new Culler([{ near: dewNear, far: dewFar, swap: 60, max: 400 }]);

  /* ----- spider: Araneus diadematus at the hub ----- */
  const spider = buildSpider(r);
  spider.group.position.copy(C).addScaledVector(N, 0.6);
  spider.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), N);
  group.add(spider.group);

  /* ----- wrapped fly ----- */
  const fly = buildFly(r);
  const flyPos = C.clone().addScaledVector(B.u, 6).addScaledVector(B.v, 4).addScaledVector(N, 0.3);
  fly.position.copy(flyPos);
  group.add(fly);

  /* ----- animation state ----- */
  let shiverStart = -100;
  const CUES = { pass: 29.55 };

  function update(t) {
    // shiver when we pass
    if (t >= CUES.pass && shiverStart < 0) shiverStart = t;
    WU.uShiverT.value = shiverStart;
    WU.uShiver.value = 0.35;
    // spider twitch: turn towards camera + pluck at 29.3-29.6
    const pluck = pulse(29.3, 29.45, 29.55, 29.6, t);
    spider.update(t, pluck);
  }

  function cull(camera) {
    // pixel size estimate: 2*tan(fov/2)/height
    const fov = camera.fov * DEG;
    WU.uPix.value = 2 * Math.tan(fov / 2) / 1080 * 0.8;
    culler.see(camera, 0.02);
  }

  return { group, over, from: 26.5, to: 31.2, update, cull };
}

/* ---------- spider ---------- */
function buildSpider(r) {
  const g = new THREE.Group();
  const body = new THREE.Group();
  g.add(body);

  // abdomen: round, with white cross pattern
  const abdGeo = new THREE.SphereGeometry(0.75, 18, 14);
  const abdMat = lit({
    frag: /* glsl */`
      vec2 q = vUv;
      // cross pattern: white cross on dark brown
      float cx = smooth(0.06,0.0,abs(q.x-0.5)) + smooth(0.06,0.0,abs(q.y-0.45));
      float cross = clamp(cx,0.0,1.0);
      vec3 dark = vec3(0.05,0.03,0.015);
      vec3 white = vec3(0.85,0.82,0.75);
      s.alb = mix(dark, white, cross);
      s.rough = 0.5; s.spec = 0.3;
      // subtle hairs
      float h = tex(vUv*40.0).a;
      s.alb *= 0.8+0.4*h;`,
  });
  const abd = new THREE.Mesh(abdGeo, abdMat);
  abd.position.set(0, 0.1, -0.9);
  abd.scale.set(1, 0.9, 1.2);
  body.add(abd);
  casts(abd);

  // cephalothorax
  const cephGeo = new THREE.SphereGeometry(0.45, 14, 10);
  const cephMat = lit({ frag: `s.alb = vec3(0.08,0.05,0.02); s.rough=0.4; s.spec=0.5;` });
  const ceph = new THREE.Mesh(cephGeo, cephMat);
  ceph.position.set(0, 0.05, 0.1);
  body.add(ceph);
  casts(ceph);

  // head down: rotate body so abdomen up, head down
  body.rotation.x = Math.PI * 0.5;

  // 8 legs, jointed, banded
  const legMat = lit({
    frag: /* glsl */`
      float band = step(0.5, fract(vUv.y*6.0));
      s.alb = mix(vec3(0.06,0.04,0.02), vec3(0.35,0.28,0.18), band);
      s.rough=0.5; s.spec=0.3;`,
  });
  const legs = [];
  for (let i = 0; i < 4; i++) {
    for (const side of [-1, 1]) {
      const leg = new THREE.Group();
      const ang = (i / 3 - 0.5) * 1.6;
      const len1 = 0.9, len2 = 1.1;
      const seg1 = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.03, len1, 6), legMat);
      seg1.position.y = len1 / 2;
      const j = new THREE.Group(); j.position.y = len1;
      const seg2 = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.02, len2, 6), legMat);
      seg2.position.y = len2 / 2;
      j.add(seg2);
      leg.add(seg1); leg.add(j);
      leg.position.set(side * 0.3, 0, 0.1 - i * 0.15);
      leg.rotation.z = side * (0.9 + ang * 0.3);
      leg.rotation.x = -0.5 + i * 0.3;
      j.rotation.x = 0.9;
      body.add(leg);
      legs.push({ leg, j, side, i, baseZ: leg.rotation.z, baseX: leg.rotation.x });
    }
  }

  // hairs: ~1500 tiny cones on abdomen
  const hairGeo = new THREE.ConeGeometry(0.012, 0.12, 3);
  const hairMat = lit({ frag: `s.alb = vec3(0.5,0.45,0.35); s.rough=0.8;` });
  const hairItems = [];
  for (let i = 0; i < 1500; i++) {
    const th = r.range(0, TAU), ph = Math.acos(r.range(-1, 1));
    const n = new THREE.Vector3(Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th));
    const p = n.clone().multiply(new THREE.Vector3(0.75, 0.675, 0.9)).add(new THREE.Vector3(0, 0.1, -0.9));
    const q = new THREE.Quaternion().setFromUnitVectors(UP, n);
    const m = new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1));
    hairItems.push({ m, seed: [r(), r(), r(), r()] });
  }
  const hairs = instances(hairGeo, hairMat, hairItems);
  hairs.frustumCulled = false;
  body.add(hairs);

  function update(t, pluck) {
    // twitch: turn towards camera a little
    const turn = pulse(29.3, 29.4, 29.5, 29.6, t) * 0.3;
    body.rotation.y = turn;
    // pluck: legs jerk
    for (const L of legs) {
      const ph = t * 30 + L.i * 1.7 + L.side;
      L.leg.rotation.z = L.baseZ + Math.sin(ph) * 0.05 * pluck;
      L.j.rotation.x = 0.9 + Math.sin(ph * 1.3) * 0.1 * pluck;
    }
  }

  return { group: g, update };
}

/* ---------- wrapped fly ---------- */
function buildFly(r) {
  const g = new THREE.Group();
  const silkMat = lit({ frag: `s.alb = vec3(0.8,0.78,0.7); s.rough=0.6; s.spec=0.4; s.emit=vec3(0.1);` });
  // wrapped bundle: a few ellipsoids
  const e = new Geo();
  e.ellipsoid(0, 0, 0, 0.35, 0.25, 0.5, 10, 8, [0.8, 0.78, 0.7, 1]);
  e.ellipsoid(0.1, 0.1, 0.2, 0.2, 0.15, 0.3, 8, 6, [0.75, 0.73, 0.65, 1]);
  const mesh = new THREE.Mesh(e.build(), silkMat);
  g.add(mesh);
  casts(mesh);
  // loose silk threads
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = r.range(0, TAU);
    pts.push(new THREE.Vector3(Math.cos(a) * 0.4, Math.sin(a) * 0.3, r.range(-0.3, 0.3)));
  }
  return g;
}

