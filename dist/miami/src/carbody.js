import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ==================== TABLES ====================
const Z = [-2.28,-2.12,-1.80,-1.32,-0.90,-0.40,0.10,0.60,1.00,1.36,1.70,2.00,2.18,2.29];
const SILL_X = [0.84,0.90,0.95,0.97,0.93,0.90,0.90,0.90,0.92,0.95,0.93,0.84,0.70,0.48];
const SILL_Y = [0.36,0.30,0.20,0.15,0.13,0.12,0.12,0.12,0.12,0.13,0.13,0.14,0.17,0.21];
const FLANK_X = [0.93,0.975,1.005,1.012,0.965,0.925,0.920,0.930,0.965,0.990,0.960,0.865,0.715,0.485];
const FLANK_Y = [0.58,0.58,0.58,0.57,0.52,0.46,0.44,0.44,0.45,0.47,0.43,0.38,0.33,0.30];
const CREST_X = [0.80,0.835,0.860,0.865,0.810,0.770,0.765,0.780,0.805,0.810,0.765,0.660,0.520,0.340];
const CREST_Y = [0.775,0.825,0.870,0.880,0.835,0.760,0.705,0.690,0.705,0.725,0.670,0.550,0.440,0.370];
const VALLEY_X = [0.54,0.55,0.56,0.57,0.58,0.58,0.58,0.57,0.54,0.52,0.48,0.40,0.30,0.18];
const VALLEY_Y = [0.770,0.805,0.825,0.830,0.810,0.760,0.710,0.685,0.665,0.640,0.580,0.490,0.410,0.355];
const CENTRE_Y = [0.785,0.822,0.845,0.850,0.830,0.790,0.740,0.700,0.670,0.635,0.575,0.490,0.415,0.360];

const ARCHES = [
  { z: 1.36, r: 0.385, y: 0.345 },
  { z: -1.32, r: 0.405, y: 0.345 }
];

const SECTION_N = 40;
const CANOPY_N = 90;
const CANOPY_SAMPLES = 26;

const CENTRE_PTS = [[1.08,0.672],[0.80,0.83],[0.45,1.02],[0.10,1.125],[-0.15,1.14],[-0.50,1.105],[-1.00,0.985],[-1.40,0.885],[-1.62,0.845]];
const BELT_PTS = [[1.08,0.46],[0.80,0.60],[0.45,0.69],[0.10,0.72],[-0.5,0.70],[-1.0,0.62],[-1.62,0.50]];

// ==================== MATH ====================
function pchip(xs, ys) {
  const n = xs.length;
  const h = [], d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) { h.push(xs[i+1]-xs[i]); d.push((ys[i+1]-ys[i])/h[i]); }
  m[0] = d[0]; m[n-1] = d[n-2];
  for (let i = 1; i < n-1; i++) {
    if (d[i-1]*d[i] <= 0) m[i] = 0;
    else { const w1 = 2*h[i]+h[i-1], w2 = h[i]+2*h[i-1]; m[i] = (w1+w2)/(w1/d[i-1]+w2/d[i]); }
  }
  m[0] = ((2*h[0]+h[1])*d[0]-h[0]*d[1])/(h[0]+h[1]);
  if (m[0]*d[0] <= 0) m[0] = 0; else if (d[0]*d[1] < 0 && Math.abs(m[0]) > Math.abs(3*d[0])) m[0] = 3*d[0];
  m[n-1] = ((2*h[n-2]+h[n-3])*d[n-2]-h[n-2]*d[n-3])/(h[n-2]+h[n-3]);
  if (m[n-1]*d[n-2] <= 0) m[n-1] = 0; else if (d[n-2]*d[n-3] < 0 && Math.abs(m[n-1]) > Math.abs(3*d[n-2])) m[n-1] = 3*d[n-2];
  return function(x) {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n-1]) return ys[n-1];
    let i = 0; while (i < n-2 && x > xs[i+1]) i++;
    const t = (x-xs[i])/h[i], t2 = t*t, t3 = t2*t;
    return (2*t3-3*t2+1)*ys[i] + (t3-2*t2+t)*h[i]*m[i] + (-2*t3+3*t2)*ys[i+1] + (t3-t2)*h[i]*m[i+1];
  };
}

function hermite(pts, t, m0, m1) {
  const n = pts.length;
  const sf = t*(n-1);
  let s = Math.floor(sf); if (s >= n-1) s = n-2; if (s < 0) s = 0;
  const u = sf - s, p0 = pts[s], p1 = pts[s+1];
  const a0 = s === 0 ? m0 : [(pts[s+1][0]-pts[s-1][0])*0.5, (pts[s+1][1]-pts[s-1][1])*0.5];
  const a1 = s === n-2 ? m1 : [(pts[s+2][0]-pts[s][0])*0.5, (pts[s+2][1]-pts[s][1])*0.5];
  const u2 = u*u, u3 = u2*u;
  const h00 = 2*u3-3*u2+1, h10 = u3-2*u2+u, h01 = -2*u3+3*u2, h11 = u3-u2;
  return [h00*p0[0]+h10*a0[0]+h01*p1[0]+h11*a1[0], h00*p0[1]+h10*a0[1]+h01*p1[1]+h11*a1[1]];
}

// ==================== INTERPOLATORS ====================
const I = {
  sillX: pchip(Z, SILL_X), sillY: pchip(Z, SILL_Y),
  flankX: pchip(Z, FLANK_X), flankY: pchip(Z, FLANK_Y),
  crestX: pchip(Z, CREST_X), crestY: pchip(Z, CREST_Y),
  valleyX: pchip(Z, VALLEY_X), valleyY: pchip(Z, VALLEY_Y),
  centreY: pchip(Z, CENTRE_Y)
};
const CS = [...CENTRE_PTS].sort((a,b)=>a[0]-b[0]);
const BS = [...BELT_PTS].sort((a,b)=>a[0]-b[0]);
const centreYI = pchip(CS.map(p=>p[0]), CS.map(p=>p[1]));
const beltXI = pchip(BS.map(p=>p[0]), BS.map(p=>p[1]));

// ==================== LOWER SHELL SECTION ====================
function sectionControls(z) {
  const sx = I.sillX(z), sy = I.sillY(z);
  const fx = I.flankX(z), fy = I.flankY(z);
  const cx = I.crestX(z), cy = I.crestY(z);
  const vx = I.valleyX(z), vy = I.valleyY(z);
  const my = I.centreY(z);
  const dx = vx*0.45, dy = vy + (my-vy)*0.55;
  return [[sx,sy],[fx,fy],[cx,cy],[vx,vy],[dx,dy],[0,my]];
}
function sectionPoint(z, t) {
  const pts = sectionControls(z);
  const m0 = [(pts[1][0]-pts[0][0])*0.5, (pts[1][1]-pts[0][1])*0.5];
  const m1 = [-0.1, 0];
  return hermite(pts, t, m0, m1);
}
function archStart(z) {
  for (let a = 0; a < ARCHES.length; a++) {
    const ar = ARCHES[a], dz = z - ar.z;
    if (Math.abs(dz) < ar.r) {
      let ya = ar.y + Math.sqrt(ar.r*ar.r - dz*dz);
      const cy = I.crestY(z);
      if (ya > cy - 0.025) ya = cy - 0.025;
      let pt = 0, py = sectionPoint(z, 0)[1];
      for (let i = 1; i <= 80; i++) {
        const t = i/80, y = sectionPoint(z, t)[1];
        if (py <= ya && y >= ya) { const f = (ya-py)/(y-py || 1e-9); return pt + (t-pt)*f; }
        pt = t; py = y;
      }
      return 0.95;
    }
  }
  return 0;
}

// ==================== CANOPY SECTION ====================
function canopyControls(z) {
  const cy = centreYI(z), bx = beltXI(z);
  const by = topY(bx, z) - 0.02;
  const rx = bx*0.74;
  let dip = 0; if (z < 0.34 && z > -0.50) dip = 0.008;
  return [[bx,by],[bx*0.92, by+(cy-by)*0.35],[rx, cy-0.02],[rx*0.5, cy-0.005-dip*0.5],[0, cy-dip]];
}
function canopyPoint2(z, t) {
  const pts = canopyControls(z);
  const m0 = [(pts[1][0]-pts[0][0])*0.5, (pts[1][1]-pts[0][1])*0.5];
  const m1 = [-0.1, 0];
  return hermite(pts, t, m0, m1);
}

// ==================== SURF API ====================
function bodyPoint(z, t, side) {
  z = Math.max(-2.28, Math.min(2.29, z));
  const ts = archStart(z), tt = ts + t*(1-ts);
  const p = sectionPoint(z, tt);
  return new THREE.Vector3(side*p[0], p[1], z);
}
function bodyNormal(z, t, side) {
  const e = 0.002;
  const p = bodyPoint(z, t, side);
  const pz = bodyPoint(z+e, t, side);
  const pt = bodyPoint(z, Math.min(1, t+e), side);
  const dz = pz.sub(p), dt = pt.sub(p);
  const n = dz.cross(dt).normalize();
  if (n.x*(p.x) + n.y*(p.y-0.5) + n.z*(p.z-p.z) < 0) n.negate();
  return n;
}
function topY(x, z) {
  const ax = Math.abs(x); let best = -Infinity;
  const N = 100;
  let px = sectionPoint(z, 0)[0], py = sectionPoint(z, 0)[1];
  for (let i = 1; i <= N; i++) {
    const p = sectionPoint(z, i/N);
    if ((px-ax)*(p[0]-ax) <= 0) {
      const f = (ax-px)/(p[0]-px || 1e-9), y = py + (p[1]-py)*f;
      if (y > best) best = y;
    }
    px = p[0]; py = p[1];
  }
  return best === -Infinity ? 0 : best;
}
function sideX(y, z) {
  let best = -Infinity;
  const N = 100;
  let py = sectionPoint(z, 0)[1], px = sectionPoint(z, 0)[0];
  for (let i = 1; i <= N; i++) {
    const p = sectionPoint(z, i/N);
    if ((py-y)*(p[1]-y) <= 0) {
      const f = (y-py)/(p[1]-py || 1e-9), x = px + (p[0]-px)*f;
      if (x > best) best = x;
    }
    py = p[1]; px = p[0];
  }
  return best === -Infinity ? 0 : best;
}
function canopyPoint(z, t, side) {
  z = Math.max(-1.62, Math.min(1.08, z));
  const p = canopyPoint2(z, t);
  return new THREE.Vector3(side*p[0], p[1], z);
}

// ==================== BUILDER ====================
class Builder {
  constructor() { this.pos = []; this.uv = []; this.idx = []; }
  addGrid(pos, nz, ringLen, filter) {
    const base = this.pos.length/3;
    for (let i = 0; i < pos.length; i++) this.pos.push(pos[i]);
    for (let i = 0; i < pos.length; i += 3) this.uv.push(pos[i], pos[i+2]);
    for (let i = 0; i < nz-1; i++) for (let j = 0; j < ringLen-1; j++) {
      if (filter && !filter(i, j)) continue;
      const a = base+i*ringLen+j, b = base+i*ringLen+j+1, c = base+(i+1)*ringLen+j+1, d = base+(i+1)*ringLen+j;
      this.idx.push(a,b,c, a,c,d);
    }
  }
  addQuad(p0,p1,p2,p3) {
    const base = this.pos.length/3, ps = [p0,p1,p2,p3];
    for (const p of ps) { this.pos.push(p.x,p.y,p.z); this.uv.push(p.x,p.z); }
    this.idx.push(base,base+1,base+2, base,base+2,base+3);
  }
  addTri(p0,p1,p2) {
    const base = this.pos.length/3, ps = [p0,p1,p2];
    for (const p of ps) { this.pos.push(p.x,p.y,p.z); this.uv.push(p.x,p.z); }
    this.idx.push(base,base+1,base+2);
  }
  addFan(centre, ring) {
    const base = this.pos.length/3;
    this.pos.push(centre.x,centre.y,centre.z); this.uv.push(centre.x,centre.z);
    for (const p of ring) { this.pos.push(p.x,p.y,p.z); this.uv.push(p.x,p.z); }
    for (let i = 0; i < ring.length-1; i++) this.idx.push(base, base+1+i, base+2+i);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return g;
  }
}
function addQuadOut(b, p0,p1,p2,p3, ref) {
  const n = new THREE.Vector3().subVectors(p1,p0).cross(new THREE.Vector3().subVectors(p3,p0));
  const c = new THREE.Vector3().add(p0).add(p1).add(p2).add(p3).multiplyScalar(0.25);
  if (n.dot(c.sub(ref)) < 0) b.addQuad(p0,p3,p2,p1); else b.addQuad(p0,p1,p2,p3);
}
function addBox(b, cx,cy,cz, w,h,d, tiltX) {
  const c = Math.cos(tiltX), s = Math.sin(tiltX), pts = [];
  for (const sx of [-1,1]) for (const sy of [-1,1]) for (const sz of [-1,1]) {
    const x = sx*w, y = sy*h, z = sz*d;
    pts.push(new THREE.Vector3(cx+x, cy+y*c-z*s, cz+y*s+z*c));
  }
  const faces = [[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]];
  const ref = new THREE.Vector3(cx,cy,cz);
  for (const f of faces) addQuadOut(b, pts[f[0]],pts[f[1]],pts[f[2]],pts[f[3]], ref);
}

// ==================== GRID BUILDERS ====================
function makeStations() {
  const zs = [];
  for (let i = 0; i < 110; i++) zs.push(-2.28 + 4.57*i/109);
  for (const ar of ARCHES) for (let k = -8; k <= 8; k++) zs.push(ar.z + k*0.045);
  for (let k = 0; k < 8; k++) { zs.push(-2.28 + k*0.02); zs.push(2.29 - k*0.02); }
  zs.sort((a,b)=>a-b);
  const out = [];
  for (const z of zs) if (out.length === 0 || z - out[out.length-1] > 1e-4) out.push(z);
  return out;
}
function makeCanopyStations() {
  const zs = [];
  for (let i = 0; i < CANOPY_N; i++) zs.push(-1.62 + 2.70*i/(CANOPY_N-1));
  return zs;
}
function buildLowerGrid(stations, nz, nt, ringLen) {
  const pos = new Float32Array(nz*ringLen*3);
  for (let i = 0; i < nz; i++) {
    const z = stations[i], ts = archStart(z);
    for (let j = 0; j < nt; j++) {
      const t = ts + (j/(nt-1))*(1-ts), p = sectionPoint(z, t), idx = (i*ringLen+j)*3;
      pos[idx] = p[0]; pos[idx+1] = p[1]; pos[idx+2] = z;
    }
    for (let j = nt; j < ringLen; j++) {
      const k = j-nt, rs = nt-2-k, t = ts + (rs/(nt-1))*(1-ts), p = sectionPoint(z, t), idx = (i*ringLen+j)*3;
      pos[idx] = -p[0]; pos[idx+1] = p[1]; pos[idx+2] = z;
    }
  }
  return pos;
}
function buildCanopyGrid(stations, nz, nt, ringLen) {
  const pos = new Float32Array(nz*ringLen*3);
  for (let i = 0; i < nz; i++) {
    const z = stations[i];
    for (let j = 0; j < nt; j++) {
      const p = canopyPoint2(z, j/(nt-1)), idx = (i*ringLen+j)*3;
      pos[idx] = p[0]; pos[idx+1] = p[1]; pos[idx+2] = z;
    }
    for (let j = nt; j < ringLen; j++) {
      const k = j-nt, rs = nt-2-k, p = canopyPoint2(z, rs/(nt-1)), idx = (i*ringLen+j)*3;
      pos[idx] = -p[0]; pos[idx+1] = p[1]; pos[idx+2] = z;
    }
  }
  return pos;
}
function ringT(j, ns, ringLen) { return j < ns ? j/(ns-1) : (ringLen-1-j)/(ns-1); }
function ringPoints(z, nt, ringLen) {
  const ts = archStart(z), pts = [];
  for (let j = 0; j < nt; j++) { const p = sectionPoint(z, ts+(j/(nt-1))*(1-ts)); pts.push(new THREE.Vector3(p[0],p[1],z)); }
  for (let j = nt; j < ringLen; j++) { const k = j-nt, rs = nt-2-k, p = sectionPoint(z, ts+(rs/(nt-1))*(1-ts)); pts.push(new THREE.Vector3(-p[0],p[1],z)); }
  return pts;
}

// ==================== DETAILS ====================
function addNoseCap(b, z, nt, ringLen) {
  const ring = ringPoints(z, nt, ringLen);
  const centre = new THREE.Vector3(0, 0.30, z + 0.03);
  const a = ring[0].clone().sub(centre), bb = ring[1].clone().sub(centre);
  if (a.cross(bb).z < 0) ring.reverse();
  b.addFan(centre, ring);
  b.addTri(centre, ring[ring.length-1], ring[0]);
}
function addTailPanel(b, z, nt, ringLen) {
  const ring = ringPoints(z, nt, ringLen);
  const centre = new THREE.Vector3(0, 0.50, z + 0.065);
  const a = ring[0].clone().sub(centre), bb = ring[1].clone().sub(centre);
  if (a.cross(bb).z > 0) ring.reverse();
  b.addFan(centre, ring);
  b.addTri(centre, ring[ring.length-1], ring[0]);
  // diffuser extension down to y=0.2
  const y0 = 0.2, y1 = 0.36, x0 = -0.84, x1 = 0.84, zz = z + 0.065;
  b.addQuad(new THREE.Vector3(x0,y0,zz), new THREE.Vector3(x1,y0,zz), new THREE.Vector3(x1,y1,zz), new THREE.Vector3(x0,y1,zz));
}
function addArch(paintB, blackB, arch, side) {
  const z0 = arch.z - arch.r, z1 = arch.z + arch.r, n = 30, edge = [];
  for (let i = 0; i <= n; i++) {
    const z = z0 + (z1-z0)*i/n, ts = archStart(z), p = sectionPoint(z, ts);
    edge.push({ P: new THREE.Vector3(side*p[0], p[1], z), N: bodyNormal(z, 0, side) });
  }
  const I = new THREE.Vector3(-side, 0, 0);
  const prof = edge.map(e => {
    const A = e.P.clone(), B = e.P.clone().addScaledVector(e.N, 0.022);
    const C = B.clone().addScaledVector(I, 0.02), D = e.P.clone().addScaledVector(I, 0.05);
    return [A,B,C,D];
  });
  const ref = new THREE.Vector3(0, 0.5, arch.z);
  for (let i = 0; i < n; i++) {
    const p0 = prof[i], p1 = prof[i+1];
    for (let k = 0; k < 3; k++) addQuadOut(paintB, p0[k],p0[k+1],p1[k+1],p1[k], ref);
  }
  for (let i = 0; i < n; i++) {
    const D0 = prof[i][3], D1 = prof[i+1][3];
    const L0 = new THREE.Vector3(side*0.58, edge[i].P.y, edge[i].P.z);
    const L1 = new THREE.Vector3(side*0.58, edge[i+1].P.y, edge[i+1].P.z);
    addQuadOut(blackB, D0,D1,L1,L0, ref);
  }
  const centre = new THREE.Vector3(side*0.58, arch.y, arch.z);
  const ring = edge.map(e => new THREE.Vector3(side*0.58, e.P.y, e.P.z));
  const a = ring[0].clone().sub(centre), bb = ring[1].clone().sub(centre);
  if (a.cross(bb).x*side < 0) ring.reverse();
  blackB.addFan(centre, ring);
}
function addUnderbody(b) {
  const y = 0.12;
  b.addQuad(new THREE.Vector3(-0.9,y,-2.28), new THREE.Vector3(0.9,y,-2.28), new THREE.Vector3(0.9,y,2.29), new THREE.Vector3(-0.9,y,2.29));
}
function addIntakes(b) {
  const patches = [
    { side: 1, z0: 2.05, z1: 2.25, t0: 0.08, t1: 0.35 },
    { side: -1, z0: 2.05, z1: 2.25, t0: 0.08, t1: 0.35 },
    { side: 1, z0: 2.15, z1: 2.27, t0: 0.85, t1: 0.98 }
  ];
  for (const pa of patches) {
    const nz = 4, nt = 3, pts = [];
    for (let i = 0; i <= nz; i++) {
      const row = [], z = pa.z0 + (pa.z1-pa.z0)*i/nz;
      for (let j = 0; j <= nt; j++) {
        const t = pa.t0 + (pa.t1-pa.t0)*j/nt;
        const p = bodyPoint(z, t, pa.side), n = bodyNormal(z, t, pa.side);
        p.addScaledVector(n, -0.01); row.push(p);
      }
      pts.push(row);
    }
    const ref = new THREE.Vector3(0, 0.4, 2.1);
    for (let i = 0; i < nz; i++) for (let j = 0; j < nt; j++)
      addQuadOut(b, pts[i][j], pts[i+1][j], pts[i+1][j+1], pts[i][j+1], ref);
  }
}
function addSplitter(b) {
  const yT = 0.11, yB = 0.092, z0 = 2.0, z1 = 2.34, n = 8, top = [], bot = [];
  for (let i = 0; i <= n; i++) {
    const z = z0 + (z1-z0)*i/n, half = 0.6 - 0.15*(i/n);
    top.push([new THREE.Vector3(-half,yT,z), new THREE.Vector3(half,yT,z)]);
    bot.push([new THREE.Vector3(-half,yB,z), new THREE.Vector3(half,yB,z)]);
  }
  const ref = new THREE.Vector3(0, 0.1, 2.2);
  for (let i = 0; i < n; i++) {
    addQuadOut(b, top[i][0], top[i][1], top[i+1][1], top[i+1][0], ref);
    addQuadOut(b, bot[i][0], bot[i+1][0], bot[i+1][1], bot[i][1], ref);
    addQuadOut(b, top[i][0], top[i+1][0], bot[i+1][0], bot[i][0], ref);
    addQuadOut(b, top[i][1], bot[i][1], bot[i+1][1], top[i+1][1], ref);
  }
  addQuadOut(b, top[n][0], bot[n][0], bot[n][1], top[n][1], ref);
}
function addLouvres(b) {
  for (let k = 0; k < 6; k++) {
    const z = -0.62 - k*0.14;
    const y = canopyPoint(z, 0.7, 1).y + 0.012;
    addBox(b, 0, y, z, 0.30, 0.008, 0.05, 24*Math.PI/180);
  }
}

// ==================== CANOPY CLASSIFICATION ====================
function classifyCanopy(z, t) {
  if (z > 0.34) return t > 0.42 ? 'glass' : 'black';
  if (z > -0.50) {
    if (t > 0.42) return 'paint';
    if (z < 0.72 && z > -0.52) {
      let tMax = 0.40;
      if (z < -0.30) tMax = 0.40*(z+0.52)/0.22;
      if (t < tMax) return 'glass';
    }
    return 'black';
  }
  return t < 0.45 ? 'paint' : 'black';
}

// ==================== MAIN ====================
export function buildCarBody() {
  // lower shell
  const stations = makeStations(), nz = stations.length, nt = SECTION_N, ringLen = 2*nt-1;
  const pos = buildLowerGrid(stations, nz, nt, ringLen);
  const paintB = new Builder();
  paintB.addGrid(pos, nz, ringLen, null);
  addNoseCap(paintB, stations[nz-1], nt, ringLen);
  const blackB = new Builder();
  addTailPanel(blackB, stations[0], nt, ringLen);
  for (const ar of ARCHES) for (const side of [1,-1]) addArch(paintB, blackB, ar, side);
  addUnderbody(blackB);
  addIntakes(blackB);
  const carbonB = new Builder();
  addSplitter(carbonB);
  addLouvres(carbonB);
  const paintLower = paintB.build(), blackLower = blackB.build(), carbon = carbonB.build();

  // canopy
  const cst = makeCanopyStations(), cnz = cst.length, cnt = CANOPY_SAMPLES, cring = 2*cnt-1;
  const cpos = buildCanopyGrid(cst, cnz, cnt, cring);
  const cp = new Builder(), cg = new Builder(), cb = new Builder();
  cp.addGrid(cpos, cnz, cring, (i,j) => {
    const z = (cst[i]+cst[i+1])*0.5, t = (ringT(j,cnt,cring)+ringT(j+1,cnt,cring))*0.5;
    return classifyCanopy(z,t) === 'paint';
  });
  cg.addGrid(cpos, cnz, cring, (i,j) => {
    const z = (cst[i]+cst[i+1])*0.5, t = (ringT(j,cnt,cring)+ringT(j+1,cnt,cring))*0.5;
    return classifyCanopy(z,t) === 'glass';
  });
  cb.addGrid(cpos, cnz, cring, (i,j) => {
    const z = (cst[i]+cst[i+1])*0.5, t = (ringT(j,cnt,cring)+ringT(j+1,cnt,cring))*0.5;
    return classifyCanopy(z,t) === 'black';
  });
  const paintCanopy = cp.build(), glass = cg.build(), blackCanopy = cb.build();

  const paint = mergeGeometries([paintLower, paintCanopy], false);
  const black = mergeGeometries([blackLower, blackCanopy], false);

  const surf = { bodyPoint, bodyNormal, topY, sideX, canopyPoint };
  return { paint, black, glass, carbon, surf };
}
