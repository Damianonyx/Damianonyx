// colony.js (PURE): everybody else. One shared agent simulation (30 steps/s): every ant steers along pheromone
// routes or towards its own next job, looks where its neighbours will be, makes room, greets, and is glued to the
// real surface (floor, wall or ceiling). The result is stored as tracks, so any moment can be drawn directly.
import { rng, clamp, smoothstep, noise2, gaussSmooth } from './core.js';
import { TUNNELS, EV, walk, project, height, trailPoint, trailLength } from './layout.js';
import { sampleTrack, Gait } from './gait.js';
import { initJourney, track as ME, viewerPos, viewerFwd, viewerEye, at } from './journey.js';

const HZ = 30, DT = 1 / HZ, PRE = 3, N = Math.round(60.5 * HZ) + 1, MAX_ROUTE = 1200;
export const LOADS = [null, 'seed', 'crumb', 'soil', 'larva', 'pupa'];
const LI = { seed: 1, crumb: 2, soil: 3, larva: 4, pupa: 5 };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; a[0] /= l; a[1] /= l; a[2] /= l; return a; };
const flat = (a, n) => { const d = dot(a, n); a[0] -= d * n[0]; a[1] -= d * n[1]; a[2] -= d * n[2]; return a; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
// first surface point along a ray that starts in the air
function ray(o, d, max, out) { let s = 0; for (let i = 0; i < 40 && s < max; i++) { const w = walk(o[0] + d[0] * s, o[1] + d[1] * s, o[2] + d[2] * s); if (w < 0.03) break; s += w * 0.85; } s = Math.min(s, max); for (let k = 0; k < 3; k++) out[k] = o[k] + d[k] * s; return out; }
const floorAt = (x, y, z) => ray([x, y, z], [0, -1, 0], 40, [0, 0, 0]);
const groundAt = (x, z) => ray([x, 40, z], [0, -1, 0], 80, [0, 0, 0]);

// ---------- routes: centre line every millimetre with a frame that stays upright where it can ----------
function route(points, ground) {
  const c = [], T = [], D = [], R = [], rad = [];
  for (let i = 0; i < points.length - 1; i++) { const a = points[i], b = points[i + 1], m = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]))); for (let k = 0; k < m; k++) { const u = k / m; c.push([0, 1, 2].map((q) => a[q] + (b[q] - a[q]) * u)); rad.push((a[3] || 0) + ((b[3] || 0) - (a[3] || 0)) * u); } }
  c.push(points.at(-1).slice(0, 3)); rad.push(points.at(-1)[3] || 0);
  const flatC = gaussSmooth(Float32Array.from(c.flat()), 3, 4); c.forEach((p, i) => { for (let k = 0; k < 3; k++) p[k] = flatC[i * 3 + k]; });
  let d = [0, -1, 0];
  for (let i = 0; i < c.length; i++) {
    const a = c[Math.max(0, i - 2)], b = c[Math.min(c.length - 1, i + 2)], t = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]), w = 0.12 * (1 - t[1] * t[1]);
    d = norm(flat([d[0] * (1 - w), d[1] * (1 - w) - w, d[2] * (1 - w)], t)); T.push(t); D.push(d); R.push(cross(t, [-d[0], -d[1], -d[2]]));
  }
  return { c, T, D, R, rad, ground, n: c.length };
}
// where a walker with lateral coordinate `lat` (angle in a tunnel, mm on the ground) should be at station s
function stand(r, s, lat, out) {
  const i = clamp(Math.round(s), 0, r.n - 1), c = r.c[i];
  if (r.ground) { const x = c[0] + r.R[i][0] * lat, z = c[2] + r.R[i][2] * lat; out[0] = x; out[2] = z; out[1] = height(x, z); if (walk(...out) < -0.05) ray([x, 40, z], [0, -1, 0], 80, out); return out; }
  const a = Math.cos(lat), b = Math.sin(lat), d = [0, 1, 2].map((k) => r.D[i][k] * a + r.R[i][k] * b); return ray(c, d, r.rad[i] * 1.7, out);
}
const nearest = (r, p, s, win) => { let best = 1e9, bi = s; const a = Math.max(0, Math.floor(s - win)), b = Math.min(r.n - 1, Math.ceil(s + win)); for (let i = a; i <= b; i++) { const c = r.c[i], d = (c[0] - p[0]) ** 2 + (r.ground ? 0 : (c[1] - p[1]) ** 2) + (c[2] - p[2]) ** 2; if (d < best) { best = d; bi = i; } } return bi; };

let COL = null; export let LOST = 0;
export function buildColony() {
  if (COL) return COL;
  initJourney(); const R = rng(4711), T = TUNNELS;
  // the pheromone network
  const NUR = [110, -71, 28, 12], DIG = [68, -58, -25, 10], STO = [-5, -50, 50, 11];
  const main = route([...T.G, NUR, ...T.T2, DIG, ...T.S.slice(0, 8), [0, 20, 0, 13]]);
  const store = route([[0, 20, 0, 13], ...T.S.slice(3, 8).reverse(), ...T.T3.slice(1), STO, ...T.E1]);
  const sides = [route([T.G[4], ...T.B1.slice(1)]), route([NUR, ...T.N2]), route([...T.S2]), route([STO, ...T.E2])];
  const mound = route([[-5, 0, -15], [-9, 0, -25], [-22, 0, -46], [-44, 0, -70], [-62, 0, -76], [-88, 0, -60]], true);
  const mound2 = route([[4, 0, -16], [9, 0, -31], [20, 0, -58], [38, 0, -74], [70, 0, -92]], true);
  const q = [0, 0], tr = []; for (let i = 0; i <= 60; i++) { trailPoint(i / 60, q); tr.push([q[0], 0, q[1]]); } const trail = route(tr, true); // bread -> anthill
  const ants = [];
  const add = (role, o) => { const a = { role, id: ants.length, scale: R.range(0.88, 1.08), tint: R.range(0.8, 1.22), v0: R.range(15, 20), lat: 0, base: 0, t0: -PRE, t1: 99, load: 0, p: [0, 0, 0], f: [0, 0, 1], n: [0, 1, 0], v: 0, vel: [0, 0, 0], g: 0, drum: 0, act: 0, wait: 0, met: -9, job: 0, ...o }; ants.push(a); return a; };
  const onRoute = (role, r, s, dir, base, o = {}) => { const a = add(role, { r, s, dir, base, lat: base, ...o }); stand(r, s, base, a.p); const i = clamp(Math.round(s), 0, r.n - 1); a.f = r.T[i].map((x) => x * dir); return a; };
  const wall = () => R.sign() * (R() < 0.12 ? R.range(2.4, 3.1) : R.range(0.75, 1.75));
  const inLoads = ['seed', 'crumb', 'larva', 'pupa', 'seed'];
  for (let i = 0; i < 26; i++) { const dir = i % 2 ? 1 : -1; onRoute('carrier', main, (i + R.range(0.2, 0.8)) / 26 * main.n, dir, wall(), { load: R() < 0.72 ? (dir < 0 ? LI[inLoads[i % 5]] : LI.soil) : 0, cargo: [LI.soil, LI[inLoads[i % 5]]] }); }
  for (let i = 0; i < 20; i++) { const dir = i % 2 ? 1 : -1; onRoute('porter', store, (i + R.range(0.2, 0.8)) / 20 * store.n, dir, wall(), { load: R() < 0.7 ? (dir > 0 ? LI.crumb : LI.soil) : 0, cargo: [LI.crumb, LI.soil] }); }
  sides.forEach((r, k) => { for (let i = 0; i < 2; i++) onRoute('side', r, r.n * R.range(0.15, 0.8), i ? 1 : -1, wall(), { load: i ? LI.soil : 0 }); });
  // the one we follow at the start
  { const s0 = nearest(main, viewerPos(0, [0, 0, 0]), 60, 80); onRoute('leader', main, s0 + 17, 1, 0.12, { lead: 17, load: 0, scale: 1.02, tint: 1.05, cargo: [0, 0] }); }
  for (let i = 0; i < 10; i++) { const dir = i % 2 ? 1 : -1; onRoute('mound', i % 3 ? mound : mound2, R.range(4, 100), dir, R.sign() * R.range(8, 15), { load: i % 4 === 1 ? LI.soil : i % 4 === 2 ? LI.seed : 0 }); }
  // jobs: a list of places with what is done there; loops for ever
  const worker = (role, jobs, o = {}) => { const a = add(role, { jobs, job: 0, v0: R.range(12, 17), ...o }); a.p = [...jobs[0].p]; a.f = [R() - 0.5, 0, R() - 0.5]; return a; };
  const facing = (p, to) => norm([to[0] - p[0], 0, to[1] - p[2]]);
  const heaps = [[117, 46], [100, 40], [124, 16], [99, 10], [107, 49]];
  for (let i = 0; i < 10; i++) { const jobs = []; for (let k = 0; k < 4; k++) { const h = heaps[(i + k * (1 + i % 3)) % 5], a = R.range(0, 6.28), rr = R.range(6.2, 8.5); const x = clamp(h[0] + Math.cos(a) * rr, 86, 134), z = clamp(h[1] + Math.sin(a) * rr, 8, 48), p = floorAt(x, -70, z); jobs.push({ p, face: facing(p, h), stay: R.range(2, 5), act: 1 }); } worker('nurse', jobs, { load: i === 3 ? LI.larva : i === 6 ? LI.pupa : 0 }); }
  { // diggers bite into the wall left and right of our own dig site, drag the pellet back and drop it
    const e = viewerEye(11, [0, 0, 0]), f = viewerFwd(11, [0, 0, 0]), yaw = Math.atan2(f[0], -f[2]);
    [-0.66, 0.62, -1.15, 1.2, 1.95].forEach((da, i) => {
      const y = yaw + da, d = [Math.sin(y), 0.02, -Math.cos(y)], hit = ray([e[0] - f[0] * 5, e[1] + 1.5 + (i % 2) * 1.5, e[2] - f[2] * 5], d, 26, [0, 0, 0]), k = [hit[0] - d[0] * 4.6, hit[1] + 1, hit[2] - d[2] * 4.6], b = [hit[0] - d[0] * 9.5, hit[1] + 1, hit[2] - d[2] * 9.5];
      worker('digger', [{ p: floorAt(...k), face: d, stay: R.range(2, 2.8), act: 2, take: LI.soil }, { p: floorAt(...b), face: [d[2], 0, -d[0]], stay: 0.5, act: 3, take: 0 }], { v0: 10 });
    });
  }
  { // builders on the rim; two of them work beside us while we put our own clump down
    const e = viewerPos(19, [0, 0, 0]), f = viewerFwd(19, [0, 0, 0]), r = norm([-f[2], 0, f[0]]);
    [[9.5, 6.5], [-9.5, 7.5], [15, 13], [-16, 12]].forEach(([x, z], i) => { const a = groundAt(e[0] + r[0] * x + f[0] * z, e[2] + r[2] * x + f[2] * z), b = groundAt(a[0] + r[0] * Math.sign(x) * 13, a[2] + r[2] * Math.sign(x) * 13 - 5); worker('builder', [{ p: a, face: norm([f[0] - r[0] * Math.sign(x) * 0.5, 0, f[2] - r[2] * Math.sign(x) * 0.5]), stay: 2.4, act: 3, take: 0 }, { p: b, face: null, stay: 0.6, act: 2, take: LI.soil }], { load: LI.soil, sync: 16.9 + i * 0.3 }); });
    for (let i = 0; i < 6; i++) { const jobs = []; for (let k = 0; k < 4; k++) { const a = R.range(0, 6.28), rr = R.range(17, 38); jobs.push({ p: groundAt(Math.cos(a) * rr, Math.sin(a) * rr), face: null, stay: R.range(0.5, 1.6), act: k % 2 ? 2 : 3, take: k % 2 ? LI.soil : 0 }); } worker('builder', jobs, { load: i % 2 ? LI.soil : 0 }); }
  }
  { // foragers search beside our way through the undergrowth
    const g = [0, 0, 0], h = [0, 0, 0]; [21.6, 22.8, 23.9, 25, 26.2, 27.5, 28.8, 30.2, 31.6, 33.5].forEach((t, i) => { viewerPos(t + 0.35, g); viewerFwd(t, h); const s = i % 2 ? 1 : -1, jobs = []; for (let k = 0; k < 5; k++) { const side = s * R.range(11, 24), along = R.range(4, 30); jobs.push({ p: groundAt(g[0] - h[2] * side + h[0] * along, g[2] + h[0] * side + h[2] * along), face: null, stay: R.range(0.4, 1.4), act: 1 }); } worker('forager', jobs, { v0: R.range(14, 20), load: i === 4 ? LI.crumb : 0 }); });
  }
  // the trail: nobody before we lay it; then the news spreads
  for (let i = 0; i < 10; i++) onRoute('recruit', trail, trail.n - 3 - i * 14, -1, (i % 2 ? 1 : -1) * R.range(7.5, 11), { t0: 37.5, load: 0, cargo: [LI.crumb, 0], v0: R.range(17, 21) });
  for (let i = 0; i < 5; i++) onRoute('returner', trail, 8 + i * 9, 1, (i % 2 ? 1 : -1) * R.range(8, 13), { t0: 38.5 + i * 0.8, load: LI.crumb, v0: R.range(13, 16), cargo: [LI.crumb, 0] });
  { const b = [[70, -152], [66, -139], [74, -157], [61, -133]]; b.forEach(([x, z], i) => { const p = groundAt(x, z), o = groundAt(x - 9 + i, z - 7 + i * 4); worker('eater', [{ p, face: facing(p, [92, -133]), stay: 3, act: 2, take: LI.crumb }, { p: o, face: null, stay: 0.5, act: 3, take: 0 }], { t0: 39 + i * 0.7, v0: 11 }); }); }
  // storekeepers
  for (let i = 0; i < 6; i++) { const jobs = [[-14, 38], [8, 62], [-20, 46], [6, 40], [-16, 60]].map(([x, z], k, l) => { const [hx, hz] = l[(k + i) % 5], p = floorAt(clamp(hx + R.range(-4, 4), -24, 14), -48, clamp(hz + R.range(-4, 4), 34, 66)); return { p, face: null, stay: R.range(0.6, 2), act: k % 2 ? 2 : 3, take: k % 2 ? LI.crumb : 0 }; }); worker('keeper', jobs, { load: i % 2 ? LI.crumb : 0 }); }
  // staged meetings: head to head, eyes 6.8 mm apart
  const inFront = (t, side, dist) => { const F = at(t), f = [...F.body.f], r = [...F.body.r], e = [...F.eye]; const p = [0, 1, 2].map((k) => e[k] - F.body.u[k] * 2.5 + f[k] * (dist + 2.7) + r[k] * side), o = [0, 0, 0]; project(p, o); return { p: o, f, r }; };
  const M = inFront(43.1, 0.4, 6.4), back = M.f.map((x) => -x);
  { const s = nearest(trail, M.p, trail.n / 2, trail.n / 2); const a = onRoute('friend', trail, s + 62, -1, -1, { t0: 38.6, scale: 1.02, tint: 1.1, staged: 43.45, friend: true, load: 0, cargo: [LI.crumb, 0] }); a.script = [{ p: M.p, face: back, arrive: 42.62, until: 43.42, act: 4 }, { p: groundAt(M.p[0] + M.r[0] * 8.2 - M.f[0] * 3, M.p[2] + M.r[2] * 8.2 - M.f[2] * 3), face: null, arrive: 43.85, until: 43.86, act: 0 }]; }
  [[2.7, 6.2], [-3.1, 7.4]].forEach(([side, dist], i) => { const S = inFront(56.4, side, dist), away = S.f.map((x) => -x), w = floorAt(S.p[0] + S.f[0] * 9 + S.r[0] * side * 2, -48, S.p[2] + S.f[2] * 9 + S.r[2] * side * 2), e = viewerEye(56.4, [0, 0, 0]); const a = worker('receiver', [{ p: floorAt(9 - i * 8, -48, 60), face: null, stay: 2, act: 3, take: 0 }, { p: w, face: null, stay: 1, act: 1, take: 0 }], { staged: 57.35, p: w, scale: 1.0 + i * 0.04 }); a.p = [...w]; a.f = away; a.receives = i === 0; a.script = [{ p: w, face: away, arrive: 50, until: 54.7 + i * 0.25, act: 1 }, { p: S.p, face: norm([e[0] - S.p[0], 0, e[2] - S.p[2]]), arrive: 55.75 + i * 0.2, until: i ? 57.5 : 57.32, act: 4, takeAt: i ? 99 : EV.FOOD_HANDOVER, take: LI.crumb }]; });
  // the big crumb: five ants, 9 mm/s, stop and go
  const crew = { size: 4, s: new Float32Array(N), p: [], f: [], u: [], yaw: new Float32Array(N) }, off = -20, sMid = nearest(trail, viewerPos(45.7, [0, 0, 0]), trail.n / 2, trail.n / 2);
  { const x = new Float32Array(N); let s = 0; for (let i = 0; i < N; i++) { const t = i * DT; s += DT * 9.5 * smoothstep(-0.35, 0.25, noise2(t * 0.7, 3.3) + 0.12); x[i] = s; } const b = x[Math.round(45.7 * HZ)]; for (let i = 0; i < N; i++) crew.s[i] = clamp(sMid + 7 + x[i] - b, 4, trail.n - 4); }
  const CS = new Float32Array(N * 3), CU = new Float32Array(N * 3), CP = new Float32Array(N * 3); { const o = [0, 0, 0], n = [0, 1, 0]; for (let i = 0; i < N; i++) { const k = Math.floor(crew.s[i]), c = trail.c[k], c2 = trail.c[Math.min(k + 1, trail.n - 1)], u = crew.s[i] - k, r = trail.R[k]; o[0] = c[0] + (c2[0] - c[0]) * u + r[0] * off; o[2] = c[2] + (c2[2] - c[2]) * u + r[2] * off; o[1] = height(o[0], o[2]) + 0.5; project(o, o, n); CP.set(o, i * 3); CU.set(n, i * 3); CS.set(trail.T[k], i * 3); crew.yaw[i] = 0.35 * Math.sin(i * DT * 0.55) + i * DT * 0.05; } }
  crew.pos = gaussSmooth(CP, 3, 5); crew.up = gaussSmooth(CU, 3, 14); crew.fwd = gaussSmooth(CS, 3, 14);
  for (let i = 0; i < 5; i++) add('crew', { crew: i, t0: 38, load: 0, v0: 0, scale: 0.95 + 0.03 * i });

  // ---------- the simulation ----------
  const total = N + PRE * HZ;
  for (const a of ants) { a.P = new Float32Array(N * 3); a.F = new Float32Array(N * 3); a.U = new Float32Array(N * 3); a.G = new Float32Array(N); a.L = new Uint8Array(N); a.A = new Uint8Array(N); a.S = new Float32Array(N); a.V = new Uint8Array(N); project(a.p, a.p, a.n); flat(a.f, a.n); norm(a.f); }
  const vp = [0, 0, 0], vq = [0, 0, 0], ve = [0, 0, 0], vf = [0, 0, 0], tgt = [0, 0, 0], d = [0, 0, 0], old = [0, 0, 0];
  const free = ants.filter((a) => a.crew === undefined);
  for (let step = 0; step < total; step++) {
    const t = step * DT - PRE, tc = Math.max(0, t), live = []; viewerPos(tc, vp); viewerPos(Math.min(60.4, tc + 0.1), vq); viewerFwd(tc, vf); viewerEye(tc, ve); const ci = clamp(Math.round(tc * HZ), 0, N - 1) * 3, cp = [crew.pos[ci], crew.pos[ci + 1], crew.pos[ci + 2]], vv = [0, 1, 2].map((k) => (vq[k] - vp[k]) * 10), vm = [0, 1, 2].map((k) => vp[k] + vf[k] * 1.7);
    for (const a of free) if (t >= a.t0 && t <= a.t1) live.push(a);
    for (const a of live) {
      const dv = Math.hypot(a.p[0] - vm[0], a.p[1] - vm[1], a.p[2] - vm[2]); a.dv = dv; const far = dv > 330; let want = a.v0 * (1 + 0.18 * noise2(t * 0.5, a.id * 3.7)), face = null, arrive = 99; a.act = 0; a.drum *= 0.8;
      const sc = a.script && a.script[0]; if (sc && t > sc.until) a.script.shift();
      if (a.script && a.script.length) { // rehearsed
        const g = a.script[0]; for (let k = 0; k < 3; k++) tgt[k] = g.p[k]; const D = Math.hypot(tgt[0] - a.p[0], tgt[1] - a.p[1], tgt[2] - a.p[2]); want = D < 0.35 ? 0 : clamp(D / Math.max(0.12, g.arrive - t), 0, 34); arrive = D; if (D < 1.6) { face = g.face; a.act = g.act; } if (g.takeAt && t >= g.takeAt) a.load = g.take;
      } else if (a.r) { // along the pheromone route
        a.s = nearest(a.r, a.p, a.s, 5); if (a.s > a.r.n - 5 && a.dir > 0) { a.dir = -1; if (a.cargo) a.load = a.cargo[1]; } else if (a.s < 4 && a.dir < 0) { a.dir = 1; if (a.cargo) a.load = a.cargo[0]; }
        if (a.lead) { const sv = (a.sv = nearest(main, vp, a.sv ?? a.s - 17, 8)); if (t < 9.2) want = clamp((sv + a.lead - a.s) * 3 + 15, 4, 34); else { a.lead = 0; a.base = -1.3; a.v0 = 24; } }
        a.lat += (a.base - a.lat) * 0.8 * DT; if (a.load) want *= 0.92; stand(a.r, a.s + a.dir * 6, a.lat, tgt);
        if (a.wait > t) { want = 0; if (a.pal) { for (let k = 0; k < 3; k++) d[k] = a.pal.p[k] - a.p[k]; face = [...d]; a.act = 4; } } else { a.pal = null; if (!far && R() < 0.05 * DT * 3) a.wait = t + R.range(0.25, 0.7); }
      } else { // next job
        const g = a.jobs[a.job]; for (let k = 0; k < 3; k++) tgt[k] = g.p[k]; const D = Math.hypot(tgt[0] - a.p[0], tgt[1] - a.p[1], tgt[2] - a.p[2]); arrive = D;
        if (D < 1.4 || a.until) { a.until ??= t + g.stay; want = clamp(D * 4, 0, 6); if (D < 0.5) want = 0; face = g.face; a.act = g.act; if (g.act === 1 || g.act === 2) { } if (t > a.until - g.stay * 0.45 && g.take !== undefined) a.load = g.take; if (t > a.until && !(a.sync && a.job === 0 && t < 19.6 && t > a.sync - 6)) { a.until = undefined; a.job = (a.job + 1) % a.jobs.length; } }
      }
      const n = a.n; for (let k = 0; k < 3; k++) d[k] = tgt[k] - a.p[k]; flat(d, n); if (len(d) < 0.3) for (let k = 0; k < 3; k++) d[k] = a.f[k]; norm(d); if (face && want < 1) { d[0] = face[0]; d[1] = face[1]; d[2] = face[2]; flat(d, n); norm(d); }
      // where will the others be? make room in time
      const staged = a.staged && t < a.staged, side = cross(a.f, n); let slow = 1, push = 0;
      const avoid = (p, v, rad, tmax, w) => {
        const r = [p[0] - a.p[0], p[1] - a.p[1], p[2] - a.p[2]], u = [v[0] - a.vel[0], v[1] - a.vel[1], v[2] - a.vel[2]], uu = dot(u, u), tau = uu > 1 ? clamp(-dot(r, u) / uu, 0, tmax) : 0; const c = [r[0] + u[0] * tau, r[1] + u[1] * tau, r[2] + u[2] * tau], m = len(c); if (m >= rad) return;
        const k = (1 - m / rad) * (1 - 0.55 * tau / tmax) * w, sd = dot(c, side); push -= k * (Math.abs(sd) < 0.6 ? (a.base < 0 ? 1 : -1) : Math.sign(sd)); const L = len(r); if (dot(r, a.f) / (L || 1) > 0.72 && L < rad * 1.15) slow = Math.min(slow, clamp((L - rad * 0.62) / (rad * 0.45), 0.12, 1));
      };
      if (!far && !staged) { avoid(vm, vv, 11.5, 1.5, 3.6); if (t > 37.5) avoid(cp, a.vel, 15, 0.6, 2.5); }
      if (!far) for (const b of live) if (b !== a && Math.abs(b.p[0] - a.p[0]) < 17 && Math.abs(b.p[2] - a.p[2]) < 17 && Math.abs(b.p[1] - a.p[1]) < 17) {
        avoid(b.p, b.vel, 7.2, 0.9, 1.5);
        if (a.r && b.r && a.id < b.id && !a.staged && !b.staged && !a.lead && !b.lead && dot(a.f, b.f) < -0.5 && t - a.met > 4 && t - b.met > 4) { const r = [b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]], L = len(r); if (L < 10.5 && L > 8 && dot(r, a.f) / L > 0.75) { a.met = b.met = t; if (R() < 0.42 && dv > 15) { a.wait = b.wait = t + R.range(0.55, 1.0); a.pal = b; b.pal = a; } } }
      }
      if (want > 0.5 || (a.dv < 10 && !staged)) { for (let k = 0; k < 3; k++) d[k] += side[k] * clamp(push, -2.6, 2.6); flat(d, n); norm(d); if (a.r && !a.r.ground) a.lat += clamp(-push * 0, -1, 1) * DT; }
      if (Math.abs(push) > 1.1 && !staged && a.wait > t && dv < 13) a.wait = 0;
      a.d = [d[0], d[1], d[2]]; a.want = want * slow; if (!staged && dv < 9.5 && a.want < 9 && Math.abs(push) > 0.4) a.want = 14;
    }
    for (const a of live) {
      const n = a.n, f = a.f; let c = clamp(dot(f, a.d), -1, 1), ang = Math.acos(c), s = Math.sign(dot(cross(f, a.d), n)) || 1; const turn = Math.min(ang, (a.staged ? 7 : 5.2) * DT), ct = Math.cos(turn * s), st = Math.sin(turn * s), nf = cross(n, f); for (let k = 0; k < 3; k++) f[k] = f[k] * ct + nf[k] * st;
      a.v += clamp(a.want * (0.15 + 0.85 * smoothstep(-0.2, 0.9, c)) - a.v, -150 * DT, 110 * DT); for (let k = 0; k < 3; k++) { old[k] = a.p[k]; a.p[k] += f[k] * a.v * DT; }
      // bodies are solid
      const hold = a.staged && t < a.staged, sh = [0, 0, 0]; let near = 0; if (!hold) { const c = [0, 1, 2].map((k) => a.p[k] + n[k] * 2.3 - ve[k]), h = clamp(-dot(c, f), -4.4, 3.6), r = c.map((x, k) => x + f[k] * h), L = len(r); if (L < 6.6) { near = 1; for (let k = 0; k < 3; k++) sh[k] += r[k] / (L || 1) * (6.6 - L); } // our eye against the whole length of the body
        { const r = [a.p[0] - vm[0], a.p[1] - vm[1], a.p[2] - vm[2]], L = len(r); if (L < 7) for (let k = 0; k < 3; k++) sh[k] += r[k] / (L || 1) * (7 - L); }
        if (t > 37.5) { const r = [a.p[0] - cp[0], 0, a.p[2] - cp[2]], L = len(r); if (L < 14.5) for (let k = 0; k < 3; k++) sh[k] += r[k] / (L || 1) * (14.5 - L); }
        if (a.dv < 330) for (const b of live) if (b !== a) { const x = a.p[0] - b.p[0], y = a.p[1] - b.p[1], z = a.p[2] - b.p[2]; if (x > -6 && x < 6 && y > -6 && y < 6 && z > -6 && z < 6) { const L = Math.hypot(x, y, z), m = 5.7; if (L < m && L > 1e-3) { const h = (b.staged && t < b.staged ? 1 : 0.5) * (m - L) / L; sh[0] += x * h; sh[1] += y * h; sh[2] += z * h; } } } }
      flat(sh, n); const L = len(sh), m = Math.min(1, (near ? 2.0 : 0.8) / (L || 1)); for (let k = 0; k < 3; k++) { a.p[k] += sh[k] * m; d[k] = a.p[k]; } project(a.p, a.p, n, 4); if (Math.hypot(a.p[0] - d[0], a.p[1] - d[1], a.p[2] - d[2]) > 2.5) { LOST++; for (let k = 0; k < 3; k++) { a.p[k] = old[k]; f[k] = -f[k]; } project(a.p, a.p, n, 4); a.v = 0; } flat(f, n); norm(f);
      for (let k = 0; k < 3; k++) a.vel[k] = (a.p[k] - old[k]) * HZ * 0.6 + a.vel[k] * 0.4; const mv = Math.hypot(a.p[0] - old[0], a.p[1] - old[1], a.p[2] - old[2]); a.g += mv + 3 * turn;
      const i = Math.round(t * HZ); if (i >= 0 && i < N) { a.P.set(a.p, i * 3); a.F.set(f, i * 3); a.U.set(n, i * 3); a.G[i] = a.g; a.L[i] = a.load; a.A[i] = a.act; a.S[i] = mv * HZ; a.V[i] = 1; }
    }
  }
  // the five carriers of the big crumb
  for (const a of ants) if (a.crew !== undefined) {
    const o = [0, 0, 0], n = [0, 1, 0]; let g = 0, px = null; for (let i = Math.round(a.t0 * HZ); i < N; i++) {
      const j = i * 3, y = crew.yaw[i] + [0.35, -0.75, 1.65, -2.0, 3.0][a.crew], f = [crew.fwd[j], crew.fwd[j + 1], crew.fwd[j + 2]], r = [-f[2], 0, f[0]], dir = [0, 1, 2].map((k) => f[k] * Math.cos(y) + r[k] * Math.sin(y)), rad = 7.6 * (0.97 + 0.03 * Math.sin(i * DT * 5 + a.id)); o[0] = crew.pos[j] + dir[0] * rad; o[2] = crew.pos[j + 2] + dir[2] * rad; o[1] = crew.pos[j + 1] + 0.6; project(o, o, n);
      if (px) g += Math.hypot(o[0] - px[0], o[1] - px[1], o[2] - px[2]); px = [...o]; a.P.set(o, j); a.F.set(dir.map((x) => -x), j); a.U.set(n, j); a.G[i] = g; a.A[i] = 5; a.V[i] = 1; }
  }
  // ---------- tracks: smooth, back onto the surface, gait ----------
  const o = [0, 0, 0], n = [0, 1, 0];
  for (const a of ants) {
    const i0 = a.V.indexOf(1); if (i0 < 0) continue; for (let i = 0; i < i0; i++) { a.P.copyWithin(i * 3, i0 * 3, i0 * 3 + 3); a.F.copyWithin(i * 3, i0 * 3, i0 * 3 + 3); a.U.copyWithin(i * 3, i0 * 3, i0 * 3 + 3); a.G[i] = a.G[i0]; }
    const P = gaussSmooth(a.P, 3, 1.6), F = gaussSmooth(a.F, 3, 2.6), U = gaussSmooth(a.U, 3, 3.6), G = gaussSmooth(a.G, 1, 1.2), S = gaussSmooth(a.S, 1, 2);
    for (let i = i0; i < N; i++) { const j = i * 3, e = viewerEye(i * DT, ve); if (Math.abs(P[j] - e[0]) > 240 || Math.abs(P[j + 2] - e[2]) > 240) continue; for (let k = 0; k < 3; k++) o[k] = P[j + k]; project(o, o, n, 3); if (Math.hypot(o[0] - P[j], o[1] - P[j + 1], o[2] - P[j + 2]) < 1.2) P.set(o, j); else LOST++; }
    a.i0 = i0; a.track = { rate: HZ, n: N, pos: P, fwd: F, up: U, g: G }; a.spd = S; a.gait = new Gait(a.track, { stride: 5.6 * a.scale, lift: 0.95, scale: a.scale, project });
  }
  const idx = []; for (let k = 0; k <= 122; k++) { const e = viewerEye(Math.min(60, k / 2), ve), l = []; for (const a of ants) { if (!a.track || k / 2 + 0.5 < a.t0) continue; const j = Math.min(N - 1, Math.round(k / 2 * HZ)) * 3; if (Math.hypot(a.track.pos[j] - e[0], a.track.pos[j + 1] - e[1], a.track.pos[j + 2] - e[2]) < 250) l.push(a.id); } idx.push(l); }
  return (COL = { ants, crew, near: (t) => idx[clamp(Math.round(t * 2), 0, 122)], pose, crewPose });
}

// everything needed to draw ant i at time t
export function pose(i, t, out) {
  const a = COL.ants[i], x = clamp(t * HZ, 0, N - 1), k = Math.floor(x), k1 = Math.min(N - 1, k + 1), u = x - k; out.visible = !!a.track && a.V[k] === 1; if (!out.visible) return out;
  sampleTrack(a.track, t, out); a.gait.feet(t, out.feet, out.swing); out.speed = a.spd[k] + (a.spd[k1] - a.spd[k]) * u; out.scale = a.scale; out.tint = a.tint; out.id = i; out.role = a.role;
  // activity fades in and out over a quarter of a second
  const w = (c) => { let s = 0; for (let q = -4; q <= 4; q++) if (a.A[clamp(Math.round(x + q), 0, N - 1)] === c) s++; return smoothstep(0, 1, s / 9); }, feed = w(1), bite = w(2), put = w(3), talk = w(4), haul = w(5), s = i * 7.13, nz = (f, q) => noise2(t * f, s + q);
  const saw = Math.sin(t * 9 + s), chew = Math.max(0, Math.sin(t * 7.5 + s)); out.drum = Math.min(1, talk + feed * 0.7);
  out.headYaw = 0.28 * nz(0.8, 1) * (1 - talk * 0.7) + 0.12 * bite * saw; out.headPitch = 0.10 * nz(0.7, 2) - 0.42 * feed * (0.8 + 0.2 * saw) - bite * (0.18 + 0.2 * saw) - 0.5 * put - 0.12 * haul + 0.08 * talk * Math.sin(t * 11 + s);
  const load = LOADS[a.L[k]]; out.load = load; out.loadScale = 0.85 + 0.35 * ((i * 0.618) % 1); out.mandible = haul ? 0.5 : load ? 0.42 : clamp(0.1 + 0.1 * nz(0.9, 3) + bite * 0.75 * chew + feed * 0.15 + put * 0.4, 0, 1);
  const L = out.antL ??= [0, 0], Q = out.antR ??= [0, 0]; L[0] = 0.75 * nz(1.5, 4) - 0.5 * talk; L[1] = 0.8 * nz(1.9, 5) + talk * 0.7 * Math.sin(t * 34 + s) - feed * 0.4; Q[0] = 0.75 * nz(1.5, 6) - 0.5 * talk; Q[1] = 0.8 * nz(1.9, 7) + talk * 0.7 * Math.sin(t * 34 + s + 2.4) - feed * 0.4;
  out.gasterPitch = 0.07 * nz(0.6, 8) + (a.role === 'returner' || a.role === 'recruit' ? -0.16 : 0) + 0.1 * haul; out.bob = Math.sin(out.g / (5.6 * a.scale) * 4 * Math.PI) * clamp(out.speed / 15, 0, 1); return out;
}
const _c = { p: [0, 0, 0], f: [0, 0, 1], u: [0, 1, 0], r: [1, 0, 0] };
export function crewPose(t, out = _c) {
  const c = COL.crew, x = clamp(t * HZ, 0, N - 1), i = Math.floor(x), i1 = Math.min(N - 1, i + 1), w = x - i, mixv = (A, o) => { for (let k = 0; k < 3; k++) o[k] = A[i * 3 + k] + (A[i1 * 3 + k] - A[i * 3 + k]) * w; return o; };
  mixv(c.pos, out.p); norm(mixv(c.up, out.u)); mixv(c.fwd, out.f); const y = c.yaw[i] + (c.yaw[i1] - c.yaw[i]) * w, f = [...out.f], r = [-f[2], 0, f[0]]; for (let k = 0; k < 3; k++) out.f[k] = f[k] * Math.cos(y) + r[k] * Math.sin(y); norm(flat(out.f, out.u)); out.r = cross(out.f, out.u);
  const tilt = 0.10 * Math.sin(t * 2.1) + 0.05 * Math.sin(t * 5.3); for (let k = 0; k < 3; k++) { const a = out.u[k], b = out.r[k]; out.u[k] = a * Math.cos(tilt) + b * Math.sin(tilt); out.r[k] = b * Math.cos(tilt) - a * Math.sin(tilt); } out.visible = t > 38; return out;
}
