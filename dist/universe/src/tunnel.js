// Through the pupil: a gullet of turning wheels, embers and bent space-time.
// It is grown around the camera's own path, so every ring is centred on the
// moment the lens flies through it.
import * as THREE from '../vendor/three.module.min.js';
import { U, NOISE_TEX } from './shared.js';
import { gear, ringGear, polarUV } from './geometry.js';
import { WARP_VERT } from './materials.js';
import { cameraAt, crossingTime } from './camera.js';
import { CUE } from './timeline.js';
import { rng, TAU, smooth, lerp, clamp } from './util.js';

/** Moments at which the lens passes through a ring; the score uses them too. */
export const RING_TIMES = (() => {
  const out = [];
  let t = 18.95, gap = 0.86;
  while (t < 27.35) {
    out.push(t);
    t += gap;
    gap = Math.max(0.56, gap * 0.955);
  }
  return out;
})();

export function buildTunnel(M) {
  const group = new THREE.Group();
  group.matrixAutoUpdate = false;
  const r = rng(808);

  /* ---- path ---- */
  const tA = crossingTime(17.5, 18.6, (p) => p.z < 1.45);
  const tB = 28.35;
  const NP = 220;
  const path = [];
  let len = 0;
  for (let i = 0; i <= NP; i++) {
    const t = lerp(tA, tB, i / NP);
    const p = cameraAt(t).p;
    if (i) len += p.distanceTo(path[i - 1].p);
    path.push({ t, p, s: len });
  }
  const L = len;
  // parallel-transport frames
  let n = new THREE.Vector3(1, 0, 0);
  path.forEach((k, i) => {
    const a = path[Math.max(0, i - 1)].p, b = path[Math.min(NP, i + 1)].p;
    k.d = b.clone().sub(a).normalize();
    n = n.clone().addScaledVector(k.d, -n.dot(k.d)).normalize();
    k.n = n;
    k.b = new THREE.Vector3().crossVectors(k.d, n);
  });
  const at = (s) => {
    let lo = 0, hi = NP;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      path[m].s < s ? (lo = m) : (hi = m);
    }
    const a = path[lo], b = path[hi], u = clamp((s - a.s) / (b.s - a.s || 1));
    return { p: a.p.clone().lerp(b.p, u), d: a.d.clone().lerp(b.d, u).normalize(), n: a.n.clone().lerp(b.n, u).normalize(), b: a.b.clone().lerp(b.b, u).normalize() };
  };
  const sAt = (t) => {
    const x = clamp((t - tA) / (tB - tA)) * NP, i = Math.min(NP - 1, Math.floor(x));
    return lerp(path[i].s, path[i + 1].s, x - i);
  };
  const radius = (s) => lerp(0.95, 9.2, Math.pow(smooth(0, 17, s), 0.8)) + 5 * smooth(L - 26, L, s);

  /* ---- wall ---- */
  const wallU = { ...U, uL: { value: L }, uGain: { value: 0 }, uOpen: { value: 0 }, uCam: { value: 0 } };
  {
    const nu = 96, nv = 260, p = [], c = [], ix = [];
    for (let j = 0; j <= nv; j++) {
      const s = (j / nv) * L, f = at(s), R = radius(s);
      for (let i = 0; i <= nu; i++) {
        const a = (i / nu) * TAU;
        const x = Math.cos(a) * R, y = Math.sin(a) * R;
        p.push(f.p.x + f.n.x * x + f.b.x * y, f.p.y + f.n.y * x + f.b.y * y, f.p.z + f.n.z * x + f.b.z * y);
        c.push(i / nu, s);
        if (i < nu && j < nv) {
          const q = j * (nu + 1) + i;
          ix.push(q, q + 1, q + nu + 1, q + 1, q + nu + 2, q + nu + 1);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(c, 2));
    g.setIndex(ix);
    const wall = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: wallU, side: THREE.DoubleSide, transparent: true, depthWrite: false,
      vertexShader: `varying vec2 vC; varying float vD; ${WARP_VERT}
        void main(){ vC = uv; vec4 mv = modelViewMatrix*vec4(position,1.); mv.xyz = warpView(mv.xyz); vD = -mv.z; gl_Position = projectionMatrix*mv; }`,
      fragmentShader: /* glsl */ `varying vec2 vC; varying float vD; uniform float uTime, uL, uGain, uOpen, uCam; ${NOISE_TEX}
        float cloud(vec2 p){ return texture2D(uNoise,p).r*.52 + texture2D(uNoise,p*vec2(2.,2.1)+.2).g*.28 + texture2D(uNoise,p*vec2(4.,4.3)+.6).r*.20; }
        void main(){
          float s = vC.y, tw = s*.0062 + .09*sin(s*.075 - uTime*.55);
          float u = vC.x + tw;
          float fl = uTime*.045;
          float n = cloud(vec2(u, s*.017 - fl));
          float m = cloud(vec2(u*2. + n*.22, s*.031 + fl*.6 + n*.2));
          float body = smoothstep(.38,.72, n*.6+m*.45);
          vec3 c = mix(vec3(.0012,.0022,.008), vec3(.016,.036,.115), body*body);
          c = mix(c, vec3(.095,.040,.070), smoothstep(.52,.78,m)*.45);
          // golden filaments where the clouds fold
          float f1 = 1.-smoothstep(.0,.030,abs(n-.5)), f2 = 1.-smoothstep(.0,.022,abs(m-.52));
          c += (f1*.55*body + f2*.38)*vec3(.95,.50,.15)*(.35+.65*smoothstep(.45,.62,cloud(vec2(u*3., s*.05))));
          // the lattice of space-time, dragged round by the turning
          float bend = (n-.5)*1.5 + .22*sin(s*.42 - uTime*2.4);
          vec2 g = vec2(u*32. + bend*.7, s*.42 + bend);
          vec2 w = fwidth(g), l = abs(fract(g-.5)-.5);
          vec2 ln = (1.-smoothstep(vec2(.012), vec2(.012)+w*1.4, l)) * clamp(.10/max(w,vec2(.02)),0.,1.);
          float pulseR = pow(.5+.5*sin(s*.16 - uTime*3.4), 6.);
          c += max(ln.x,ln.y)*mix(vec3(.10,.26,.62), vec3(1.2,.72,.28), pulseR)*(.13+.85*pulseR);
          // light pouring back from the far mouth
          float mouth = exp(-(uL-s)*.045);
          c += mouth*vec3(.55,.52,.60)*(.25+.9*body)*uOpen;
          c *= 2.6*uGain*mix(1.,.5,smoothstep(20.,90.,vD));
          float torn = smoothstep(uL-26., uL-3., s) - (m*.75+n*.45-.35);
          float alpha = 1.-smoothstep(.0,.10,torn);
          c += exp(-pow((torn-.0)*11.,2.))*vec3(1.6,.95,.42)*uOpen*uGain*step(uL-30.,s);
          alpha *= 1.-smoothstep(.75,1.,uOpen)*smoothstep(0.,14.,s-uCam)*0.;
          gl_FragColor = vec4(c, alpha*smoothstep(0.,.02,uGain));
        }`,
    }));
    wall.frustumCulled = false;
    wall.renderOrder = -50;
    group.add(wall);
  }

  /* ---- wheels ---- */
  const parts = [];
  const place = (geo, mat, o) => {
    let slot = parts.find((q) => q.geo === geo && q.mat === mat);
    if (!slot) parts.push((slot = { geo, mat, items: [] }));
    slot.items.push(o);
  };
  const RG = [
    ringGear({ N: 72, m: 0.2, depth: 0.55, inner: 4.9, lobes: 12, lobe: 0.09, ports: 24, bevel: 0.05 }),
    ringGear({ N: 48, m: 0.18, depth: 0.5, inner: 2.75, lobes: 8, lobe: 0.12, ports: 16, bevel: 0.045 }),
    ringGear({ N: 96, m: 0.16, depth: 0.42, inner: 6.0, lobes: 48, lobe: 0.03, ports: 36, bevel: 0.04 }),
    ringGear({ N: 60, m: 0.15, depth: 0.4, inner: 3.2, lobes: 30, lobe: 0.05, ports: 20, bevel: 0.04 }),
  ];
  [[8, 0.55], [5, 0.62], [10, 0.6], [6, 0.7]].forEach(([u, v], i) => polarUV(RG[i], u, v));
  const WG = [
    gear({ N: 36, m: 0.12, depth: 0.42, spokes: 6, twist: 0.35, bevel: 0.03 }),
    gear({ N: 48, m: 0.1, depth: 0.36, spokes: 5, bevel: 0.028 }),
    gear({ N: 24, m: 0.13, depth: 0.5, spokes: 0, holes: 6, bevel: 0.03 }),
    gear({ N: 60, m: 0.1, depth: 0.32, spokes: 8, twist: -0.4, rim: 0.12, bevel: 0.026 }),
    gear({ N: 18, m: 0.12, depth: 0.55, spokes: 4, bevel: 0.03 }),
  ];
  WG.forEach((g) => polarUV(g, 4, 0.6));
  const WR = [2.16, 2.4, 1.56, 3.0, 1.08];
  const mats = [M.tunnelGold, M.tunnelRose, M.tunnelDark];
  const Z = new THREE.Vector3(0, 0, 1);
  const face = (d, tx, ty, f) => {
    const q = new THREE.Quaternion().setFromUnitVectors(Z, d.clone().negate());
    const e = new THREE.Quaternion().setFromAxisAngle(f.n, tx).multiply(new THREE.Quaternion().setFromAxisAngle(f.b, ty));
    return e.multiply(q);
  };
  RING_TIMES.forEach((t, i) => {
    const f = at(sAt(t));
    const dir = i % 2 ? 1 : -1;
    const big = i % 4 === 2 ? 2 : 0, small = i % 3 === 1 ? 3 : 1;
    if (i % 5 !== 3) place(RG[big], mats[i % 3 === 2 ? 2 : 0], { p: f.p, q: face(f.d, r.range(-0.16, 0.16), r.range(-0.16, 0.16), f), w: dir * r.range(0.35, 0.6), a: r() * TAU, k: 1 });
    if (i % 2 === 0 && i > 0) {
      const f2 = at(sAt(t) + 1.6);
      place(RG[small], mats[i % 4 === 0 ? 1 : 0], { p: f2.p, q: face(f2.d, r.range(-0.1, 0.1), r.range(-0.1, 0.1), f2), w: -dir * r.range(0.6, 1.0), a: r() * TAU, k: 1 });
    }
  });
  // wheels bedded in the wall, many of them meshing in pairs
  for (let i = 0; i < 92; i++) {
    const s = lerp(9, L - 12, (i + r() * 0.8) / 92);
    const f = at(s);
    const a = i * 2.39996 + r.range(-0.3, 0.3);
    const gi = r.int(4), k = r.range(0.75, 1.55);
    const R = radius(s) - r.range(-0.2, 1.7) * k * 0.9;
    const o = f.n.clone().multiplyScalar(Math.cos(a)).addScaledVector(f.b, Math.sin(a));
    const p = f.p.clone().addScaledVector(o, R);
    const facing = i % 3;
    let q;
    if (facing === 0) q = face(f.d, r.range(-0.5, 0.5), r.range(-0.5, 0.5), f); // edge of the tube, looking at us
    else q = new THREE.Quaternion().setFromUnitVectors(Z, o.clone().negate().addScaledVector(f.d, r.range(-0.75, -0.1)).normalize()); // lying in the wall
    const w = r.range(0.35, 0.9) * r.sign();
    const mat = mats[r.int(3)];
    place(WG[gi], mat, { p, q, w, a: r() * TAU, k });
    if (r() < 0.62) {
      const gj = r() < 0.5 ? 4 : 2;
      const ang = r() * TAU, d = (WR[gi] + WR[gj]) * k * 1.0;
      const off = new THREE.Vector3(Math.cos(ang) * d, Math.sin(ang) * d, 0).applyQuaternion(q);
      place(WG[gj], mats[r.int(3)], { p: p.clone().add(off), q, w: (-w * WR[gi]) / WR[gj], a: r() * TAU, k });
    }
  }
  // loose wheels tumbling in the stream
  for (let i = 0; i < 26; i++) {
    const s = lerp(14, L - 4, r());
    const f = at(s), a = r() * TAU, R = r.range(2.6, 6.2);
    const p = f.p.clone().addScaledVector(f.n, Math.cos(a) * R).addScaledVector(f.b, Math.sin(a) * R);
    place(WG[r.int(5)], mats[r.int(3)], { p, q: new THREE.Quaternion().random(), w: r.range(-1, 1), a: 0, k: r.range(0.1, 0.32), tumble: new THREE.Vector3(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1)).normalize(), tw: r.range(0.4, 1.3) });
  }
  for (const s of parts) {
    s.mesh = new THREE.InstancedMesh(s.geo, s.mat, s.items.length);
    s.mesh.frustumCulled = false;
    group.add(s.mesh);
  }

  /* ---- embers and streaks ---- */
  const N = 5200;
  const pc = new Float32Array(N * 3), pn = new Float32Array(N * 3), pb = new Float32Array(N * 3), ps = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) {
    const s = 2 + (L + 16) * r();
    const f = at(Math.min(s, L));
    if (s > L) f.p.addScaledVector(f.d, s - L);
    const R = (0.45 + 0.52 * Math.pow(r(), 0.7)) * Math.min(radius(Math.min(s, L)), 9) * (r() < 0.12 ? 0.45 : 1);
    pc.set([f.p.x, f.p.y, f.p.z], i * 3);
    pn.set([f.n.x, f.n.y, f.n.z], i * 3);
    pb.set([f.b.x, f.b.y, f.b.z], i * 3);
    ps.set([r() * TAU, R, r(), r()], i * 4);
  }
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.BufferAttribute(pc, 3));
  pg.setAttribute('aN', new THREE.BufferAttribute(pn, 3));
  pg.setAttribute('aB', new THREE.BufferAttribute(pb, 3));
  pg.setAttribute('aS', new THREE.BufferAttribute(ps, 4));
  const pU = { ...U, uGain: wallU.uGain, uH: { value: 1080 } };
  const swirl = /* glsl */ `
    float a = aS.x + uTime*(.25+.55*aS.z)*6./(aS.y+2.);
    float R = aS.y*(1.+.08*sin(uTime*1.7+aS.w*30.));
    vec3 pos = position + (aN*cos(a)+aB*sin(a))*R;`;
  const tint = `vec3 tint(float k){ return k<.62 ? mix(vec3(1.,.52,.14), vec3(1.,.80,.46), k/.62) : mix(vec3(.45,.68,1.), vec3(.9,.95,1.), (k-.62)/.38); }`;
  const embers = new THREE.Points(pg, new THREE.ShaderMaterial({
    uniforms: pU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec3 aN, aB; attribute vec4 aS; uniform float uGain, uH; varying vec3 vCol; ${WARP_VERT} ${tint}
      void main(){ ${swirl}
        vec4 mv = modelViewMatrix*vec4(pos,1.); mv.xyz = warpView(mv.xyz); gl_Position = projectionMatrix*mv;
        float s = (.022+.075*pow(aS.w,5.))*uH*projectionMatrix[1][1]*.5/max(.3,-mv.z);
        gl_PointSize = clamp(s*2.2, 1.6, 34.);
        float tw = .55+.45*sin(uTime*(3.+5.*aS.z)+aS.w*50.);
        vCol = tint(aS.z)*uGain*tw*(1.1+5.*pow(aS.w,5.))*clamp(s/1.0,.12,1.)*smoothstep(.4,2.2,-mv.z); }`,
    fragmentShader: `varying vec3 vCol; void main(){ vec2 q = gl_PointCoord*2.-1.; float r = dot(q,q); if (r>1.) discard; gl_FragColor = vec4(vCol*(exp(-r*7.)*1.4+exp(-r*2.2)*.16*(1.-r)),1.); }`,
  }));
  embers.frustumCulled = false;
  embers.renderOrder = 12;
  group.add(embers);

  const NS = 720;
  const sg = new THREE.InstancedBufferGeometry();
  sg.setAttribute('corner', new THREE.Float32BufferAttribute([0, -1, 1, -1, 1, 1, 0, 1], 2));
  sg.setIndex([0, 1, 2, 0, 2, 3]);
  const sp = new Float32Array(NS * 3), sn = new Float32Array(NS * 3), sb = new Float32Array(NS * 3), sd = new Float32Array(NS * 3), ss = new Float32Array(NS * 4);
  for (let i = 0; i < NS; i++) {
    const f = at(4 + (L - 6) * r());
    sp.set([f.p.x, f.p.y, f.p.z], i * 3);
    sn.set([f.n.x, f.n.y, f.n.z], i * 3);
    sb.set([f.b.x, f.b.y, f.b.z], i * 3);
    sd.set([f.d.x, f.d.y, f.d.z], i * 3);
    ss.set([r() * TAU, r.range(2.2, 8.2), r(), r()], i * 4);
  }
  sg.setAttribute('position', new THREE.InstancedBufferAttribute(sp, 3));
  sg.setAttribute('aN', new THREE.InstancedBufferAttribute(sn, 3));
  sg.setAttribute('aB', new THREE.InstancedBufferAttribute(sb, 3));
  sg.setAttribute('aD', new THREE.InstancedBufferAttribute(sd, 3));
  sg.setAttribute('aS', new THREE.InstancedBufferAttribute(ss, 4));
  sg.instanceCount = NS;
  const streaks = new THREE.Mesh(sg, new THREE.ShaderMaterial({
    uniforms: pU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `attribute vec2 corner; attribute vec3 aN, aB, aD; attribute vec4 aS; uniform float uGain; varying vec3 vCol; varying vec2 vQ; ${WARP_VERT} ${tint}
      void main(){ ${swirl}
        float ln = 1.2+4.5*aS.w;
        vec3 e = pos + aD*ln + (aN*cos(a+.10*ln)+aB*sin(a+.10*ln) - aN*cos(a)-aB*sin(a))*R;
        vec3 p0 = warpView((modelViewMatrix*vec4(pos,1.)).xyz), p1 = warpView((modelViewMatrix*vec4(e,1.)).xyz);
        vec3 side = normalize(cross(p1-p0, p0));
        vec3 q = mix(p0,p1,corner.x) + side*corner.y*(.010+.020*aS.z);
        gl_Position = projectionMatrix*vec4(q,1.); vQ = corner;
        vCol = tint(fract(aS.z*7.3))*uGain*(.35+1.7*pow(aS.w,2.))*smoothstep(1.,5.,-q.z)*smoothstep(75.,30.,-q.z); }`,
    fragmentShader: `varying vec3 vCol; varying vec2 vQ; void main(){ float k = sin(vQ.x*3.14159); gl_FragColor = vec4(vCol*k*k*(1.-vQ.y*vQ.y),1.); }`,
  }));
  streaks.frustumCulled = false;
  streaks.renderOrder = 13;
  group.add(streaks);

  /* ---- animation ---- */
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), qs = new THREE.Quaternion(), S = new THREE.Vector3();
  function update(t, camera, visible) {
    group.visible = visible;
    if (!visible) return;
    wallU.uGain.value = smooth(CUE.portal - 0.4, CUE.cross + 1.1, t) * (1 - smooth(CUE.tunnelEnd + 0.4, CUE.tunnelEnd + 1.5, t));
    wallU.uOpen.value = smooth(24.6, 27.6, t);
    wallU.uCam.value = sAt(t);
    U.uTunnel.value = 0.10 * smooth(CUE.portal - 0.3, CUE.portal + 0.8, t) + 0.9 * smooth(17.9, 19.0, t);
    U.uWarp.value = smooth(18.2, 20.5, t) * (1 - smooth(26.2, 28.2, t)) * 0.5;
    for (const part of parts) {
      part.items.forEach((o, i) => {
        q.setFromAxisAngle(Z, o.a + o.w * (t - 18) * 1.35);
        if (o.tumble) {
          qs.setFromAxisAngle(o.tumble, o.tw * t);
          q.premultiply(qs);
        }
        q.premultiply(o.q);
        S.setScalar(o.k);
        part.mesh.setMatrixAt(i, m.compose(o.p, q, S));
      });
      part.mesh.instanceMatrix.needsUpdate = true;
    }
  }
  return { group, update, setHeight: (h) => (pU.uH.value = h) };
}
