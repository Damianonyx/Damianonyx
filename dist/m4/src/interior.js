// interior.js — the M4 coupé cabin: seats, dashboard, console, steering wheel and rear bench.
//
// Everything is authored directly in car coordinates (+X forward, +Y up, +Z right) at its
// fitted place. Outer piece groups stay at the origin; only inner groups carry transforms
// (seat backs, wheel orientation/spin, pedal pivots). Static geometry is merged per material
// so each piece is a handful of draw calls. Upholstery is built from superellipsoid
// "pillows" (a sphere whose directions are raised to 2/n) so panels bulge softly, with
// piping loops and stitch seams that follow the same surface equation.
import * as THREE from 'three';
import { M } from './materials.js';
import {
  seg, box, cyl, ring, tube, plate, lathe, mergeGeos, at, mesh, clamp, roundPoly
} from './geo.js';
import { gear } from './elements.js';

const DEG = Math.PI / 180;
const SEAT_LEAN = 22 * DEG;      // backrest rake
const BENCH_LEAN = 20 * DEG;     // rear backrest rake
const WHEEL_TILT = 24 * DEG;     // steering wheel axis above horizontal
const PILLOW_N = 3.4;            // default superellipsoid exponent (2 = ellipsoid, 4 = box)

/* ------------------------------------------------------------------ */
/* geometry helpers                                                    */
/* ------------------------------------------------------------------ */

// Soft rounded panel: a unit sphere whose directions are raised to 2/n, then scaled.
// UVs are rescaled to metres so the leather grain keeps a constant physical size.
function pillow(sx, sy, sz, n = PILLOW_N, segs = 24) {
  const w = Math.max(12, seg(segs));
  const h = Math.max(8, Math.round(w * 0.6));
  const g = new THREE.SphereGeometry(1, w, h);
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  const v = new THREE.Vector3();
  const e = 2 / n;
  const circ = Math.PI * Math.max(sx, sz);          // metres around the equator
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    p.setXYZ(i,
      Math.sign(v.x) * Math.pow(Math.abs(v.x), e) * sx * 0.5,
      Math.sign(v.y) * Math.pow(Math.abs(v.y), e) * sy * 0.5,
      Math.sign(v.z) * Math.pow(Math.abs(v.z), e) * sz * 0.5);
    uv.setXY(i, uv.getX(i) * circ, uv.getY(i) * Math.max(sy, sz));
  }
  g.computeVertexNormals();
  return g;
}

// Height of a pillow's +Y surface above its centre (superellipsoid equation).
function surfY(x, z, hx, hy, hz, n = PILLOW_N) {
  const t = 1 - Math.pow(Math.abs(x / hx), n) - Math.pow(Math.abs(z / hz), n);
  return t > 0 ? hy * Math.pow(t, 1 / n) : 0;
}

// Same for the +X surface (used for backrests, whose thickness runs along X).
function surfX(y, z, hx, hy, hz, n = PILLOW_N) {
  const t = 1 - Math.pow(Math.abs(y / hy), n) - Math.pow(Math.abs(z / hz), n);
  return t > 0 ? hx * Math.pow(t, 1 / n) : 0;
}

// Closed superellipse loop in the XZ plane (piping). p = 2/n matches a pillow section.
function loopXZ(w, d, p, n = 48, y = 0) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
    pts.push(new THREE.Vector3(
      w * 0.5 * Math.sign(c) * Math.pow(Math.abs(c), p), y,
      d * 0.5 * Math.sign(s) * Math.pow(Math.abs(s), p)));
  }
  return pts;
}

// Closed superellipse loop in the YZ plane (piping on a backrest).
function loopYZ(h, w, p, n = 48, x = 0) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
    pts.push(new THREE.Vector3(x,
      h * 0.5 * Math.sign(c) * Math.pow(Math.abs(c), p),
      w * 0.5 * Math.sign(s) * Math.pow(Math.abs(s), p)));
  }
  return pts;
}

// A stitch seam: a very thin tube following a sampled surface path.
function seam(points) {
  return tube(points, 0.0013, { segs: seg(24), radial: 5 });
}

// Bin a geometry under its material so a piece ends up with one mesh per material.
function put(bins, mat, name, geo) {
  let b = null;
  for (let i = 0; i < bins.length; i++) if (bins[i].mat === mat) { b = bins[i]; break; }
  if (!b) { b = { mat, name, list: [] }; bins.push(b); }
  b.list.push(geo);
}

function flush(group, bins) {
  for (let i = 0; i < bins.length; i++) {
    const b = bins[i];
    if (!b.list.length) continue;
    const g = b.list.length === 1 ? b.list[0] : mergeGeos(b.list);
    group.add(mesh(g, b.mat, b.name));
  }
}

// One face of a parametric grid. Callers use u along +Z and v along +Y; `flip` selects
// the winding so the face normal points the required way.
function gridSurface(nu, nv, fn, flip) {
  const g = new THREE.BufferGeometry();
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const u = i / nu, v = j / nv;
      const p = fn(u, v);
      pos.push(p.x, p.y, p.z);
      uv.push(u, v);
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
      if (flip) idx.push(a, b, c, b, d, c);
      else idx.push(a, c, b, b, c, d);
    }
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// A gently curved slab: a box whose X coordinate bows with Z (the display glass).
function curvedSlab(w, h, thick, curve, nz = 24) {
  const hw = w / 2, hh = h / 2;
  const X = (z) => curve * (z / hw) * (z / hw);
  const faces = [
    gridSurface(nz, 2, (u, v) => new THREE.Vector3(X(-hw + u * w), -hh + v * h, -hw + u * w), true),
    gridSurface(nz, 2, (u, v) => new THREE.Vector3(X(-hw + u * w) + thick, -hh + v * h, -hw + u * w), false),
    gridSurface(nz, 1, (u, v) => new THREE.Vector3(X(-hw + u * w) + v * thick, hh, -hw + u * w), true),
    gridSurface(nz, 1, (u, v) => new THREE.Vector3(X(-hw + u * w) + v * thick, -hh, -hw + u * w), false),
    gridSurface(1, 2, (u, v) => new THREE.Vector3(X(-hw) + u * thick, -hh + v * h, -hw), false),
    gridSurface(1, 2, (u, v) => new THREE.Vector3(X(hw) + u * thick, -hh + v * h, hw), true)
  ];
  const g = mergeGeos(faces);
  g.computeVertexNormals();
  return g;
}

// The dashboard pad droops at its ends and slopes down towards the windscreen.
function dashWarp(g, endDrop = 0.55, frontDrop = 0.35) {
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const t = Math.max(0, Math.abs(v.z) - 0.42);
    v.y -= endDrop * t * t;
    v.y -= frontDrop * Math.max(0, v.x - 0.74);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

/* ------------------------------------------------------------------ */
/* instrument / centre display                                         */
/* ------------------------------------------------------------------ */

const screenCanvas = document.createElement('canvas');
screenCanvas.width = 1024;
screenCanvas.height = 256;
const screenCtx = screenCanvas.getContext('2d');
const screenTex = new THREE.CanvasTexture(screenCanvas);
screenTex.colorSpace = THREE.SRGBColorSpace;
screenTex.anisotropy = 8;
screenTex.minFilter = THREE.LinearMipmapLinearFilter;
screenTex.magFilter = THREE.LinearFilter;
// Private emissive screen material (the brief allows one): unlit so it reads as a display.
const screenMat = new THREE.MeshBasicMaterial({ map: screenTex, toneMapped: false });
screenMat.name = 'screen-emissive';
let screenAcc = 0;

function num(S, key, def) {
  const v = S ? S[key] : undefined;
  return typeof v === 'number' && isFinite(v) ? v : def;
}

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function bar(ctx, x, y, w, h, frac, cols) {
  ctx.fillStyle = '#101820';
  rr(ctx, x, y, w, h, 4); ctx.fill();
  const f = clamp(frac, 0, 1);
  if (f <= 0) return;
  const g = ctx.createLinearGradient(x, 0, x + w, 0);
  g.addColorStop(0, cols[0]); g.addColorStop(0.6, cols[1]); g.addColorStop(1, cols[2]);
  ctx.save();
  rr(ctx, x, y, w, h, 4); ctx.clip();
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w * f, h);
  ctx.restore();
}

// 1024 x 256: left 0..570 px is the driver display, right 570..1024 the centre panel.
function drawScreen(ctx, S) {
  S = S || {};
  const W = 1024, H = 256;
  const rpm = clamp(num(S, 'rpm', 800), 0, 8000);
  const speed = Math.max(0, num(S, 'speedKmh', 0));
  const gearTxt = S.gear == null ? 'N' : String(S.gear);
  const thr = clamp(num(S, 'throttle', 0), 0, 1);
  const temp = clamp(num(S, 'coolantC', 90), 0, 140);
  let tq = num(S, 'torqueNm', NaN);
  if (!isFinite(tq)) tq = (0.2 + 0.8 * thr) * Math.min(1, rpm / 3200) * 520;
  const power = Math.abs(tq) * rpm / 9549;          // kW

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0b1119'); bg.addColorStop(1, '#05080c');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

  /* ---- left: M rev counter ---- */
  const cx = 285, cy = 270, r = 200, a0 = Math.PI * 1.08, a1 = Math.PI * 1.92;
  const ang = (f) => a0 + (a1 - a0) * clamp(f, 0, 1);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#1d2a38'; ctx.lineWidth = 16;
  ctx.beginPath(); ctx.arc(cx, cy, r, a0, a1); ctx.stroke();
  ctx.strokeStyle = '#c3261c'; ctx.lineWidth = 6;
  ctx.beginPath(); ctx.arc(cx, cy, r + 12, ang(0.75), a1); ctx.stroke();
  for (let i = 0; i <= 16; i++) {
    const f = i / 16, a = ang(f), major = i % 2 === 0;
    const r0 = r - (major ? 16 : 10), r1 = r - 2;
    ctx.strokeStyle = f >= 0.75 ? '#ff4a3d' : (major ? '#e8eef5' : '#7d8fa3');
    ctx.lineWidth = major ? 3 : 1.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }
  const a = ang(rpm / 8000);
  ctx.strokeStyle = '#f2f6fa'; ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(cx + Math.cos(a) * 34, cy + Math.sin(a) * 34);
  ctx.lineTo(cx + Math.cos(a) * (r - 24), cy + Math.sin(a) * (r - 24));
  ctx.stroke();
  ctx.strokeStyle = '#c3261c';
  ctx.beginPath();
  ctx.moveTo(cx + Math.cos(a) * (r - 40), cy + Math.sin(a) * (r - 40));
  ctx.lineTo(cx + Math.cos(a) * (r - 24), cy + Math.sin(a) * (r - 24));
  ctx.stroke();
  ctx.fillStyle = '#16202b';
  ctx.beginPath(); ctx.arc(cx, cy, 14, 0, Math.PI * 2); ctx.fill();

  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffffff'; ctx.font = '700 64px system-ui, sans-serif';
  ctx.fillText(String(Math.round(speed)), cx, 182);
  ctx.fillStyle = '#8fa4bb'; ctx.font = '600 17px system-ui, sans-serif';
  ctx.fillText('km/h', cx, 210);
  ctx.fillStyle = '#7fb2ff'; ctx.font = '700 50px system-ui, sans-serif';
  ctx.fillText(gearTxt, 62, 205);
  ctx.fillStyle = '#8fa4bb'; ctx.font = '600 14px system-ui, sans-serif';
  ctx.fillText('GEAR', 62, 160);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#c8d6e5'; ctx.font = '600 16px system-ui, sans-serif';
  ctx.fillText(Math.round(rpm) + ' rpm', 520, 228);
  // M badge: three skewed stripes
  const stripe = (x, col) => {
    ctx.fillStyle = col; ctx.beginPath();
    ctx.moveTo(x, 54); ctx.lineTo(x + 10, 20); ctx.lineTo(x + 21, 20); ctx.lineTo(x + 11, 54);
    ctx.closePath(); ctx.fill();
  };
  stripe(24, '#6fb1ff'); stripe(37, '#2f6fd0'); stripe(50, '#c3261c');

  /* ---- right: power / torque / temperature ---- */
  ctx.strokeStyle = '#22303f'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(570, 16); ctx.lineTo(570, H - 16); ctx.stroke();
  const bx = 600, bw = 390;
  ctx.textAlign = 'left'; ctx.fillStyle = '#8fa4bb'; ctx.font = '600 15px system-ui, sans-serif';
  ctx.fillText('POWER', bx, 38);
  ctx.textAlign = 'right'; ctx.fillStyle = '#ffffff'; ctx.font = '600 19px system-ui, sans-serif';
  ctx.fillText(Math.round(power) + ' kW', bx + bw, 38);
  bar(ctx, bx, 48, bw, 28, power / 400, ['#2f7fe0', '#e0b400', '#c3261c']);
  ctx.textAlign = 'left'; ctx.fillStyle = '#8fa4bb'; ctx.font = '600 15px system-ui, sans-serif';
  ctx.fillText('TORQUE', bx, 108);
  ctx.textAlign = 'right'; ctx.fillStyle = '#ffffff'; ctx.font = '600 19px system-ui, sans-serif';
  ctx.fillText(Math.round(tq) + ' Nm', bx + bw, 108);
  bar(ctx, bx, 118, bw, 28, tq / 600, ['#2f7fe0', '#e0b400', '#c3261c']);
  ctx.textAlign = 'left'; ctx.fillStyle = '#8fa4bb'; ctx.font = '600 15px system-ui, sans-serif';
  ctx.fillText('COOLANT', bx, 186);
  bar(ctx, bx, 196, 150, 18, temp / 140, ['#2f7fe0', '#e0b400', '#c3261c']);
  ctx.fillStyle = '#e8eef5'; ctx.font = '600 18px system-ui, sans-serif';
  ctx.fillText(Math.round(temp) + ' °C', bx + 162, 212);
  ctx.textAlign = 'right'; ctx.fillStyle = '#e0b400'; ctx.font = '600 18px system-ui, sans-serif';
  ctx.fillText('M · COMFORT', bx + bw, 212);
}
drawScreen(screenCtx, {});

/* ------------------------------------------------------------------ */
/* seats                                                               */
/* ------------------------------------------------------------------ */

// One M carbon bucket seat, authored around its own centre (z = 0) and then placed at
// z = side * 0.36 by the inner group. side: +1 passenger, -1 driver.
function buildSeat(side) {
  const g = new THREE.Group();
  g.name = side > 0 ? 'seat-passenger' : 'seat-driver';
  g.position.set(0, 0, side * 0.36);
  const bins = [];
  const leather = M.leather, blue = M.leatherBlue, carbon = M.carbon, steel = M.steel,
        blackSteel = M.blackSteel, soft = M.softBlack, red = M.red, stitch = M.stitch,
        alu = M.machinedAlu;

  /* ---- rails, feet and base frame on the floor (y = 0.215) ---- */
  for (const s of [-1, 1]) {
    put(bins, steel, 'seat-rail', at(box(0.50, 0.028, 0.030, 0.006), { x: 0.07, y: 0.229, z: s * 0.155 }));
    put(bins, steel, 'seat-rail-foot', at(box(0.07, 0.014, 0.05, 0.004), { x: 0.27, y: 0.222, z: s * 0.155 }));
    put(bins, steel, 'seat-rail-foot', at(box(0.07, 0.014, 0.05, 0.004), { x: -0.13, y: 0.222, z: s * 0.155 }));
  }
  put(bins, blackSteel, 'seat-crossmember', at(box(0.05, 0.022, 0.34, 0.006), { x: 0.07, y: 0.236 }));
  put(bins, soft, 'seat-base-frame', at(pillow(0.46, 0.12, 0.44, 4), { x: 0.09, y: 0.30 }));

  /* ---- cushion: x 0.33 .. -0.14, y 0.36 .. 0.46, with side bolsters ---- */
  const cw = 0.47, ch = 0.10, cd = 0.46, cx = 0.095, cy = 0.41, cn = 3.2;
  put(bins, leather, 'seat-cushion', at(pillow(cw, ch, cd, cn), { x: cx, y: cy }));
  put(bins, blue, 'seat-cushion-insert', at(pillow(0.30, 0.022, 0.26, 3.0), { x: cx + 0.005, y: cy + 0.042 }));
  for (const s of [-1, 1]) {
    put(bins, leather, 'seat-bolster', at(pillow(0.40, 0.12, 0.11, 3.0), { x: 0.10, y: 0.45, z: s * 0.205 }));
  }
  // piping around the cushion waist and stitch seams on the top face
  put(bins, blue, 'seat-cushion-piping',
    at(tube(loopXZ(cw, cd, 2 / cn, 48), 0.0035, { closed: true, radial: 6, segs: seg(64) }), { x: cx, y: cy }));
  for (const s of [-1, 1]) {
    const pts = [];
    for (let i = 0; i <= 10; i++) {
      const x = -0.17 + i * 0.034;
      pts.push(new THREE.Vector3(cx + x, cy + surfY(x, s * 0.085, cw / 2, ch / 2, cd / 2, cn) + 0.0015, s * 0.085));
    }
    put(bins, stitch, 'seat-cushion-seam', seam(pts));
  }
  {
    const pts = [];
    for (let i = 0; i <= 10; i++) {
      const z = -0.14 + i * 0.028;
      pts.push(new THREE.Vector3(cx - 0.10, cy + surfY(-0.10, z, cw / 2, ch / 2, cd / 2, cn) + 0.0015, z));
    }
    put(bins, stitch, 'seat-cushion-seam', seam(pts));
  }

  /* ---- backrest: raked 22 deg, from (-0.12, 0.44) up to y 1.02 ---- */
  const back = new THREE.Group();
  back.name = 'seat-backrest';
  back.position.set(-0.12, 0.44, 0);
  back.rotation.z = SEAT_LEAN;
  g.add(back);
  const bb = [];
  // carbon shell: back panel plus side shells that stop below the shoulders (open gaps)
  put(bb, carbon, 'seat-back-shell', at(pillow(0.035, 0.60, 0.46, 4), { x: -0.055, y: 0.30 }));
  for (const s of [-1, 1]) {
    put(bb, carbon, 'seat-back-side-shell', at(pillow(0.10, 0.44, 0.03, 4), { x: -0.02, y: 0.22, z: s * 0.225 }));
  }
  put(bb, leather, 'seat-back-pad', at(pillow(0.075, 0.56, 0.40, 3.2), { x: 0.005, y: 0.30 }));
  put(bb, blue, 'seat-back-insert', at(pillow(0.02, 0.46, 0.22, 3.0), { x: 0.045, y: 0.30 }));
  for (const s of [-1, 1]) {
    put(bb, leather, 'seat-shoulder-bolster', at(pillow(0.10, 0.26, 0.10, 3.0), { x: 0.02, y: 0.40, z: s * 0.175 }));
  }
  // integrated headrest up to local y 0.775 (world y 1.16) with an illuminated badge
  put(bb, carbon, 'seat-headrest-shell', at(pillow(0.03, 0.20, 0.28, 4), { x: -0.06, y: 0.665 }));
  put(bb, leather, 'seat-headrest', at(pillow(0.11, 0.22, 0.30, 3.2), { x: 0.0, y: 0.665 }));
  put(bb, alu, 'seat-badge', at(box(0.006, 0.030, 0.052, 0.002), { x: 0.058, y: 0.665 }));
  put(bb, M.ledWhite, 'seat-badge-light', at(box(0.004, 0.016, 0.034, 0.001), { x: 0.062, y: 0.665 }));
  // belt slots, recliner knobs
  for (const s of [-1, 1]) {
    put(bb, soft, 'seat-belt-slot', at(box(0.06, 0.05, 0.014, 0.004), { x: -0.005, y: 0.40, z: s * 0.232 }));
    put(bb, blackSteel, 'seat-recliner', at(cyl(0.032, 0.022, { axis: 'z', segs: 24, bevel: 0.004 }), { x: -0.02, y: 0.06, z: s * 0.24 }));
  }
  // piping around the back pad and vertical stitch seams
  put(bb, blue, 'seat-back-piping',
    at(tube(loopYZ(0.56, 0.40, 2 / 3.2, 48), 0.0032, { closed: true, radial: 6, segs: seg(64) }), { x: 0.005 }));
  for (const s of [-1, 1]) {
    const pts = [];
    for (let i = 0; i <= 10; i++) {
      const y = 0.08 + i * 0.044;
      pts.push(new THREE.Vector3(0.005 + surfX(y, s * 0.09, 0.0375, 0.28, 0.20, 3.2) + 0.0015, y, s * 0.09));
    }
    put(bb, stitch, 'seat-back-seam', seam(pts));
  }

  /* ---- belt buckle on the outboard side ---- */
  const bz = side * 0.27;
  put(bins, soft, 'seat-buckle', at(box(0.05, 0.075, 0.032, 0.008), { x: -0.02, y: 0.47, z: bz }));
  put(bins, red, 'seat-buckle-release', at(box(0.022, 0.022, 0.034, 0.004), { x: -0.02, y: 0.495, z: bz }));
  put(bins, blackSteel, 'seat-buckle-stalk',
    tube([new THREE.Vector3(-0.02, 0.44, bz), new THREE.Vector3(-0.02, 0.36, bz * 0.9),
          new THREE.Vector3(0.02, 0.33, bz * 0.8)], 0.008, { segs: seg(16), radial: 8 }));

  flush(g, bins);
  flush(back, bb);
  return g;
}

function seatPiece(side) {
  const outer = new THREE.Group();
  outer.name = side > 0 ? 'seats-passenger' : 'seats-driver';
  outer.add(buildSeat(side));
  return outer;
}

/* ------------------------------------------------------------------ */
/* dashboard                                                           */
/* ------------------------------------------------------------------ */

function buildDashboard() {
  const g = new THREE.Group();
  g.name = 'dashboard';
  const bins = [];
  const leather = M.leather, soft = M.softBlack, sat = M.satinBlack, carbon = M.carbon,
        gloss = M.glossBlack, alu = M.machinedAlu, dark = M.darkSteel;

  // lower body, layered lower edge, carbon trim strip
  put(bins, leather, 'dash-lower', dashWarp(at(pillow(0.34, 0.20, 1.32, 3.5, 32), { x: 0.70, y: 0.72 }), 0.30, 0.15));
  put(bins, sat, 'dash-lower-edge', at(pillow(0.32, 0.05, 1.28, 4), { x: 0.70, y: 0.665 }));
  put(bins, soft, 'dash-lip', at(box(0.02, 0.04, 1.24, 0.006), { x: 0.535, y: 0.625 }));
  put(bins, carbon, 'dash-trim', at(pillow(0.02, 0.05, 1.20, 4), { x: 0.528, y: 0.79 }));

  // air vents: a centre pair and two outer ones, each with a bezel, slats and a tab
  const vent = (z, y = 0.79, x = 0.52) => {
    const w = 0.13, h = 0.075, t = 0.010, d = 0.030;
    put(bins, sat, 'dash-vent-frame', at(box(d, t, w, 0.003), { x, y: y + h / 2 - t / 2, z }));
    put(bins, sat, 'dash-vent-frame', at(box(d, t, w, 0.003), { x, y: y - h / 2 + t / 2, z }));
    put(bins, sat, 'dash-vent-frame', at(box(d, h, t, 0.003), { x, y, z: z + w / 2 - t / 2 }));
    put(bins, sat, 'dash-vent-frame', at(box(d, h, t, 0.003), { x, y, z: z - w / 2 + t / 2 }));
    for (let i = -1; i <= 1; i++) {
      put(bins, dark, 'dash-vent-slat', at(box(0.006, 0.006, w - 0.02, 0.002), { x: x - 0.006, y: y + i * 0.018, z }));
    }
    put(bins, dark, 'dash-vent-tab', at(box(0.008, 0.022, 0.010, 0.002), { x: x - 0.006, y, z }));
  };
  vent(-0.10); vent(0.10); vent(-0.55); vent(0.55);

  // glove box, knee panels
  put(bins, leather, 'dash-glovebox', at(pillow(0.02, 0.16, 0.30, 4), { x: 0.525, y: 0.70, z: 0.44 }));
  put(bins, alu, 'dash-glovebox-trim', at(box(0.006, 0.012, 0.26, 0.003), { x: 0.512, y: 0.775, z: 0.44 }));
  put(bins, soft, 'dash-knee-driver', at(pillow(0.10, 0.14, 0.30, 3.5), { x: 0.50, y: 0.64, z: -0.36 }));
  put(bins, soft, 'dash-knee-passenger', at(pillow(0.08, 0.12, 0.28, 3.5), { x: 0.50, y: 0.66, z: 0.36 }));

  // flowing upper pad, display housing and instrument hood
  put(bins, leather, 'dash-upper-pad', dashWarp(at(pillow(0.30, 0.10, 1.32, 3.0, 32), { x: 0.72, y: 0.87 }), 0.55, 0.35));
  put(bins, gloss, 'dash-screen-housing', at(pillow(0.18, 0.12, 0.72, 3.5), { x: 0.65, y: 0.93, z: -0.22 }));
  put(bins, leather, 'dash-instrument-hood', at(pillow(0.20, 0.035, 0.50, 3.5), { x: 0.63, y: 1.00, z: -0.30 }));

  // one gently curved glass carrying two screens, tilted 12 deg towards the driver
  const disp = new THREE.Group();
  disp.name = 'dash-display';
  disp.position.set(0.56, 0.90, -0.22);
  disp.rotation.z = -12 * DEG;
  g.add(disp);
  const DW = 0.68, DH = 0.14, DC = 0.03;
  disp.add(mesh(at(curvedSlab(DW, DH, 0.012, DC), { x: 0.002 }), gloss, 'dash-display-housing'));
  const glassGeo = gridSurface(24, 2, (u, v) => {
    const z = -DW / 2 + u * DW;
    return new THREE.Vector3(DC * (z / (DW / 2)) * (z / (DW / 2)) - 0.001, -DH / 2 + v * DH, z);
  }, true);
  disp.add(mesh(glassGeo, screenMat, 'dash-display-glass'));

  flush(g, bins);

  return {
    group: g,
    // Redraw the canvas at most ten times a second.
    update(S, dt) {
      screenAcc += dt || 0;
      if (screenAcc < 0.1) return;
      screenAcc = 0;
      drawScreen(screenCtx, S);
      screenTex.needsUpdate = true;
    }
  };
}

/* ------------------------------------------------------------------ */
/* centre console, carpets and pedals                                  */
/* ------------------------------------------------------------------ */

function buildConsole() {
  const g = new THREE.Group();
  g.name = 'console';
  const bins = [];
  const leather = M.leather, blue = M.leatherBlue, carbon = M.carbon, soft = M.softBlack,
        sat = M.satinBlack, gloss = M.glossBlack, alu = M.machinedAlu, dark = M.darkSteel,
        steel = M.blackSteel, red = M.red, stitch = M.stitch, carpet = M.carpet;

  // console body on the tunnel (tunnel top y = 0.48), carbon top, side trims to the floor
  put(bins, leather, 'console-body', at(pillow(1.07, 0.09, 0.28, 4), { x: -0.015, y: 0.515 }));
  put(bins, carbon, 'console-trim', at(pillow(0.62, 0.014, 0.24, 4), { x: 0.10, y: 0.560 }));
  for (const s of [-1, 1]) {
    put(bins, carbon, 'console-side-trim', at(pillow(1.07, 0.34, 0.02, 4), { x: -0.015, y: 0.385, z: s * 0.145 }));
  }
  put(bins, soft, 'console-base', at(box(1.07, 0.05, 0.28, 0.01), { x: -0.015, y: 0.235 }));

  // short gear selector lever
  put(bins, gloss, 'selector-base', at(box(0.10, 0.016, 0.11, 0.006), { x: 0.30, y: 0.565 }));
  const selector = new THREE.Group();
  selector.name = 'gear-selector';
  selector.position.set(0.30, 0.573, 0);
  selector.rotation.z = 0.22;
  g.add(selector);
  const selBins = [];
  put(selBins, alu, 'selector-lever', at(cyl(0.007, 0.05, { axis: 'y', segs: 20 }), { y: 0.025 }));
  put(selBins, leather, 'selector-knob', at(pillow(0.034, 0.032, 0.030, 3.5), { y: 0.058 }));
  put(selBins, M.caliperBlue, 'selector-badge', at(box(0.004, 0.012, 0.014, 0.001), { x: 0.016, y: 0.058 }));
  flush(selector, selBins);

  // knurled rotary iDrive controller
  put(bins, dark, 'idrive-knurl', at(gear({ teeth: 40, module: 0.0012, width: 0.016, chamfer: 0.0004 }), { x: 0.02, y: 0.573, rz: Math.PI / 2 }));
  put(bins, alu, 'idrive-cap', at(cyl(0.020, 0.004, { axis: 'y', segs: 32 }), { x: 0.02, y: 0.583 }));
  put(bins, M.caliperBlue, 'idrive-ring', at(ring(0.014, 0.018, 0.002, { axis: 'y', segs: 32 }), { x: 0.02, y: 0.585 }));
  put(bins, gloss, 'idrive-button', at(cyl(0.010, 0.004, { axis: 'y', segs: 24 }), { x: 0.02, y: 0.586 }));

  // red start button and M buttons
  put(bins, alu, 'start-ring', at(ring(0.016, 0.020, 0.006, { axis: 'y', segs: 24 }), { x: 0.46, y: 0.566, z: -0.075 }));
  put(bins, red, 'start-button', at(cyl(0.015, 0.008, { axis: 'y', segs: 24 }), { x: 0.46, y: 0.570, z: -0.075 }));
  put(bins, alu, 'm-button', at(box(0.028, 0.008, 0.02, 0.003), { x: 0.46, y: 0.566, z: 0.055 }));
  put(bins, alu, 'm-button', at(box(0.028, 0.008, 0.02, 0.003), { x: 0.46, y: 0.566, z: 0.095 }));
  put(bins, M.caliperBlue, 'm-button-stripe', at(box(0.020, 0.002, 0.006, 0.001), { x: 0.46, y: 0.571, z: 0.055 }));

  // cup holders
  for (const s of [-1, 1]) {
    put(bins, dark, 'cup-holder-rim', at(ring(0.032, 0.040, 0.014, { axis: 'y', segs: 32 }), { x: -0.10, y: 0.558, z: s * 0.070 }));
    put(bins, soft, 'cup-holder-well', at(cyl(0.031, 0.010, { axis: 'y', segs: 32 }), { x: -0.10, y: 0.552, z: s * 0.070 }));
  }

  // leather arm rest with stitching
  put(bins, leather, 'arm-rest', at(pillow(0.36, 0.07, 0.26, 3.2), { x: -0.36, y: 0.585 }));
  for (const s of [-1, 1]) {
    const pts = [];
    for (let i = 0; i <= 8; i++) {
      const x = -0.15 + i * 0.0375;
      pts.push(new THREE.Vector3(-0.36 + x, 0.585 + surfY(x, s * 0.08, 0.18, 0.035, 0.13, 3.2) + 0.0015, s * 0.08));
    }
    put(bins, stitch, 'arm-rest-seam', seam(pts));
  }

  // carpets left and right (y 0.212 .. 0.222)
  for (const s of [-1, 1]) {
    put(bins, carpet, 'floor-mat', at(pillow(1.70, 0.012, 0.56, 4), { x: 0.05, y: 0.217, z: s * 0.40 }));
  }

  // pedals: pivot at the top, pad hanging below. Accelerator 16 deg, brake 14 deg.
  const pedal = (name, px, py, pz, padGeo, padX) => {
    const pivot = new THREE.Group();
    pivot.name = name;
    pivot.position.set(px, py, pz);
    g.add(pivot);
    const pb = [];
    put(pb, dark, name + '-arm', at(box(0.014, 0.11, 0.026, 0.005), { y: -0.05 }));
    put(pb, alu, name + '-pad', at(padGeo, { x: padX, y: -0.09 }));
    flush(pivot, pb);
    return pivot;
  };
  const throttlePivot = pedal('pedal-throttle', 0.80, 0.42, -0.27, box(0.014, 0.090, 0.032, 0.005), 0.008);
  const brakePivot = pedal('pedal-brake', 0.79, 0.46, -0.38, box(0.016, 0.055, 0.085, 0.006), 0.008);
  // rubber grip strips on both pads (own meshes so they follow the pivot)
  for (const [pivot, h, w] of [[throttlePivot, 0.090, 0.032], [brakePivot, 0.055, 0.085]]) {
    const gb = [];
    for (let i = -1; i <= 1; i++) {
      put(gb, M.rubber, 'pedal-grip', at(box(0.004, 0.006, w, 0.001), { x: 0.000, y: -0.09 + i * h * 0.3, z: 0 }));
    }
    flush(pivot, gb);
  }
  // fixed pivot brackets and the dead pedal / foot rest
  put(bins, steel, 'pedal-bracket', at(box(0.05, 0.04, 0.05, 0.008), { x: 0.80, y: 0.42, z: -0.27 }));
  put(bins, steel, 'pedal-bracket', at(box(0.05, 0.04, 0.05, 0.008), { x: 0.79, y: 0.46, z: -0.38 }));
  put(bins, steel, 'foot-rest-bracket', at(box(0.04, 0.10, 0.04, 0.008), { x: 0.84, y: 0.36, z: -0.16 }));
  put(bins, alu, 'foot-rest', at(pillow(0.02, 0.10, 0.09, 4), { x: 0.82, y: 0.30, z: -0.16, rz: -0.25 }));
  put(bins, M.rubber, 'foot-rest-grip', at(box(0.006, 0.07, 0.07, 0.002), { x: 0.808, y: 0.30, z: -0.16, rz: -0.25 }));

  flush(g, bins);

  return {
    group: g,
    update(S) {
      S = S || {};
      throttlePivot.rotation.z = 16 * DEG * clamp(num(S, 'throttle', 0), 0, 1);
      brakePivot.rotation.z = 14 * DEG * clamp(num(S, 'brake', 0), 0, 1);
    }
  };
}

/* ------------------------------------------------------------------ */
/* M sports steering wheel and column                                  */
/* ------------------------------------------------------------------ */

function buildSteeringWheel() {
  const g = new THREE.Group();
  g.name = 'steering-wheel';

  // Orient a group so its local +Z is the wheel axis (towards the driver, 24 deg up),
  // local +Y is 12 o'clock and local +X is the car's +Z (the driver's right).
  const orient = new THREE.Group();
  orient.name = 'wheel-orient';
  const t = WHEEL_TILT;
  const basis = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(Math.sin(t), Math.cos(t), 0),
    new THREE.Vector3(-Math.cos(t), Math.sin(t), 0)
  );
  orient.quaternion.setFromRotationMatrix(basis);
  orient.position.set(0.40, 0.80, -0.36);
  g.add(orient);
  const spin = new THREE.Group();
  spin.name = 'wheel-spin';
  orient.add(spin);
  const bins = [];
  const leather = M.leather, carbon = M.carbon, alu = M.machinedAlu, red = M.red,
        sat = M.satinBlack, gloss = M.glossBlack;

  // thick flattened rim: a closed lathe profile, wider axially than radially
  const rimProfile = [
    [-0.016, 0.175], [-0.016, 0.187], [-0.010, 0.193], [0.010, 0.193],
    [0.016, 0.187], [0.016, 0.175], [0.010, 0.169], [-0.010, 0.169]
  ];
  put(bins, leather, 'wheel-rim', lathe(rimProfile, { axis: 'z', segs: seg(72), closed: true, crease: 0.5 }));
  put(bins, red, 'wheel-12oclock', at(box(0.016, 0.026, 0.004, 0.001), { y: 0.181, z: 0.017 }));

  // three tapered carbon spokes
  const spokeOutline = roundPoly([
    [0.030, -0.030], [0.110, -0.020], [0.168, -0.024], [0.180, -0.014],
    [0.180, 0.014], [0.168, 0.024], [0.110, 0.020], [0.030, 0.030]
  ], 0.008, 3);
  for (const a of [0, Math.PI, -Math.PI / 2]) {
    put(bins, carbon, 'wheel-spoke', at(plate(spokeOutline, 0.020, { axis: 'z', bevel: 0.0015 }), { rz: a }));
  }
  // airbag boss with a small blue-white disc
  put(bins, leather, 'wheel-hub', at(cyl(0.058, 0.030, { axis: 'z', segs: 48, bevel: 0.006 }), { z: 0.004 }));
  put(bins, leather, 'wheel-airbag', at(cyl(0.045, 0.016, { axis: 'z', segs: 48, bevel: 0.004 }), { z: 0.022 }));
  put(bins, M.caliperBlue, 'wheel-disc-ring', at(ring(0.020, 0.026, 0.004, { axis: 'z', segs: 40 }), { z: 0.031 }));
  put(bins, M.ledWhite, 'wheel-disc', at(cyl(0.019, 0.004, { axis: 'z', segs: 40 }), { z: 0.032 }));
  // two red M buttons and multifunction keys
  for (const s of [-1, 1]) {
    put(bins, red, 'wheel-m-button', at(box(0.020, 0.014, 0.010, 0.003), { x: s * 0.075, z: 0.014 }));
  }
  put(bins, sat, 'wheel-key', at(box(0.022, 0.010, 0.008, 0.002), { x: -0.105, y: 0.012, z: 0.012 }));
  put(bins, sat, 'wheel-key', at(box(0.022, 0.010, 0.008, 0.002), { x: -0.105, y: -0.012, z: 0.012 }));
  put(bins, sat, 'wheel-rocker', at(box(0.030, 0.016, 0.008, 0.002), { x: 0.105, z: 0.012 }));
  put(bins, M.ledWhite, 'wheel-rocker-led', at(box(0.006, 0.004, 0.002, 0.001), { x: 0.118, z: 0.017 }));
  // carbon shift paddles behind the wheel
  const paddleOutline = roundPoly([
    [0.085, -0.055], [0.150, -0.040], [0.175, 0.010], [0.150, 0.060], [0.100, 0.045], [0.080, 0.000]
  ], 0.010, 3);
  put(bins, carbon, 'wheel-paddle', at(plate(paddleOutline, 0.006, { axis: 'z', bevel: 0.001 }), { z: -0.030 }));
  put(bins, carbon, 'wheel-paddle', at(plate(paddleOutline, 0.006, { axis: 'z', bevel: 0.001 }), { sx: -1, z: -0.030 }));

  flush(spin, bins);

  // column: upper leg along the wheel axis, U-joint, lower leg to the bulkhead (0.89, 0.53)
  const col = [];
  put(col, M.blackSteel, 'column-upper',
    tube([new THREE.Vector3(0.40, 0.80, -0.36), new THREE.Vector3(0.62, 0.702, -0.36)], 0.030, { segs: seg(24), radial: 16 }));
  put(col, M.darkSteel, 'column-u-joint', at(box(0.055, 0.055, 0.055, 0.012), { x: 0.62, y: 0.702, z: -0.36 }));
  put(col, M.blackSteel, 'column-lower',
    tube([new THREE.Vector3(0.62, 0.702, -0.36), new THREE.Vector3(0.89, 0.53, -0.36)], 0.027, { segs: seg(24), radial: 16 }));
  put(col, M.softBlack, 'column-shroud',
    tube([new THREE.Vector3(0.40, 0.80, -0.36), new THREE.Vector3(0.55, 0.731, -0.36)], 0.042, { segs: seg(20), radial: 16 }));
  put(col, sat, 'column-adjuster', at(cyl(0.026, 0.055, { axis: 'x', segs: 24, bevel: 0.004 }), { x: 0.73, y: 0.638, z: -0.36 }));
  put(col, sat, 'column-stalk',
    tube([new THREE.Vector3(0.52, 0.745, -0.38), new THREE.Vector3(0.51, 0.725, -0.47)], 0.007, { segs: seg(12), radial: 8 }));
  put(col, M.softBlack, 'column-stalk-knob', at(pillow(0.03, 0.02, 0.02, 4), { x: 0.505, y: 0.722, z: -0.485 }));
  flush(g, col);

  return {
    group: g,
    // positive S.handwheel = clockwise as seen by the driver = a right turn
    update(S) {
      spin.rotation.z = -num(S, 'handwheel', 0);
    }
  };
}

/* ------------------------------------------------------------------ */
/* rear bench                                                          */
/* ------------------------------------------------------------------ */

function buildRearBench() {
  const g = new THREE.Group();
  g.name = 'rear-bench';
  const bins = [];
  const leather = M.leather, blue = M.leatherBlue, carbon = M.carbon, soft = M.softBlack,
        stitch = M.stitch;

  // base, two sculpted cushions and a centre tray
  put(bins, leather, 'bench-base', at(pillow(0.40, 0.09, 1.16, 3.5), { x: -0.92, y: 0.465 }));
  for (const s of [-1, 1]) {
    put(bins, leather, 'bench-cushion', at(pillow(0.38, 0.08, 0.48, 3.2), { x: -0.92, y: 0.50, z: s * 0.30 }));
    for (const dz of [-0.12, 0.12]) {
      const pts = [];
      for (let i = 0; i <= 10; i++) {
        const x = -0.17 + i * 0.034;
        pts.push(new THREE.Vector3(-0.92 + x,
          0.50 + surfY(x, dz, 0.19, 0.04, 0.24, 3.2) + 0.0015, s * 0.30 + dz));
      }
      put(bins, stitch, 'bench-cushion-seam', seam(pts));
    }
  }
  put(bins, leather, 'bench-tray', at(pillow(0.36, 0.07, 0.14, 3.5), { x: -0.92, y: 0.525 }));
  put(bins, carbon, 'bench-tray-lid', at(pillow(0.30, 0.012, 0.12, 4), { x: -0.92, y: 0.562 }));
  for (const s of [-1, 1]) {
    put(bins, carbon, 'bench-side-trim', at(pillow(0.36, 0.34, 0.03, 4), { x: -0.90, y: 0.62, z: s * 0.585 }));
  }

  // two raked backrests with carbon shells, blue inserts and side bolsters
  const back = new THREE.Group();
  back.name = 'bench-backrest';
  back.position.set(-1.08, 0.50, 0);
  back.rotation.z = BENCH_LEAN;
  g.add(back);
  const bb = [];
  for (const s of [-1, 1]) {
    put(bb, carbon, 'bench-back-shell', at(pillow(0.03, 0.44, 0.50, 4), { x: -0.055, y: 0.23, z: s * 0.30 }));
    put(bb, leather, 'bench-back', at(pillow(0.09, 0.46, 0.50, 3.2), { x: 0, y: 0.23, z: s * 0.30 }));
    put(bb, blue, 'bench-back-insert', at(pillow(0.02, 0.36, 0.26, 3.0), { x: 0.048, y: 0.23, z: s * 0.30 }));
    put(bb, leather, 'bench-bolster', at(pillow(0.10, 0.30, 0.09, 3.0), { x: 0.01, y: 0.18, z: s * 0.545 }));
    for (const dz of [-0.13, 0.13]) {
      const pts = [];
      for (let i = 0; i <= 8; i++) {
        const y = 0.06 + i * 0.05;
        pts.push(new THREE.Vector3(surfX(y, dz, 0.045, 0.23, 0.25, 3.2) + 0.0015, y, s * 0.30 + dz));
      }
      put(bb, stitch, 'bench-back-seam', seam(pts));
    }
  }
  put(bb, soft, 'bench-centre-trim', at(pillow(0.08, 0.46, 0.10, 4), { x: 0, y: 0.23 }));

  flush(g, bins);
  flush(back, bb);
  return g;
}

/* ------------------------------------------------------------------ */
/* public entry point                                                  */
/* ------------------------------------------------------------------ */

export function buildInterior() {
  const dash = buildDashboard();
  const con = buildConsole();
  const wheel = buildSteeringWheel();
  return [
    {
      id: 'seats',
      pieces: [{ group: seatPiece(1), side: 1 }, { group: seatPiece(-1), side: -1 }],
      anchor: new THREE.Vector3(-0.205, 0.837, 0.535)   // passenger shoulder bolster
    },
    {
      id: 'dashboard',
      pieces: [{ group: dash.group, side: 0 }],
      anchor: new THREE.Vector3(0.603, 0.962, 0.12),    // right end of the display glass
      update: dash.update
    },
    {
      id: 'console',
      pieces: [{ group: con.group, side: 0 }],
      anchor: new THREE.Vector3(0.287, 0.638, 0),       // gear selector knob
      update: con.update
    },
    {
      id: 'steering-wheel',
      pieces: [{ group: wheel.group, side: 0 }],
      anchor: new THREE.Vector3(0.479, 0.976, -0.36),   // rim at 12 o'clock
      update: wheel.update
    },
    {
      id: 'rear-bench',
      pieces: [{ group: buildRearBench(), side: 0 }],
      anchor: new THREE.Vector3(-1.140, 0.797, 0.30)    // +Z backrest front face
    }
  ];
}
