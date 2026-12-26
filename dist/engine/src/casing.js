import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { CYL } from './cycle.js';

const INK = '#16181c';
const RED = '#c8321f';
const DASH = 0.26;
const GAP = 0.16;
const CHAIN = [0.7, 0.12, 0.12, 0.12];

function arc2(cx, cy, r, a0, a1, seg) {
  const pts = [];
  for (let i = 0; i <= seg; i++) {
    const a = a0 + (a1 - a0) * (i / seg);
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

function bezier2(p0, p1, p2, p3, seg) {
  const pts = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    const u = 1 - t;
    const x = u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0];
    const y = u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1];
    pts.push([x, y]);
  }
  return pts;
}

function roundPolygon(points, radii, seg) {
  const n = points.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = points[i];
    const r = radii[i] || 0;
    if (r <= 0) {
      out.push(p);
      continue;
    }
    const prev = points[(i - 1 + n) % n];
    const next = points[(i + 1) % n];
    const v1x = prev[0] - p[0], v1y = prev[1] - p[1];
    const v2x = next[0] - p[0], v2y = next[1] - p[1];
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 < 1e-6 || l2 < 1e-6) {
      out.push(p);
      continue;
    }
    const d = Math.min(r, l1 * 0.45, l2 * 0.45);
    const ax = p[0] + v1x / l1 * d, ay = p[1] + v1y / l1 * d;
    const bx = p[0] + v2x / l2 * d, by = p[1] + v2y / l2 * d;
    for (let j = 0; j <= seg; j++) {
      const t = j / seg;
      const u = 1 - t;
      out.push([
        u * u * ax + 2 * u * t * p[0] + t * t * bx,
        u * u * ay + 2 * u * t * p[1] + t * t * by
      ]);
    }
  }
  return out;
}

function dashPath(points, dash, gap, out) {
  let drawing = true;
  let remaining = dash;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-9) continue;
    let t = 0;
    while (t < len - 1e-9) {
      const step = Math.min(remaining, len - t);
      if (drawing) {
        const t0 = t / len, t1 = (t + step) / len;
        out.push(
          a.x + dx * t0, a.y + dy * t0, a.z + dz * t0,
          a.x + dx * t1, a.y + dy * t1, a.z + dz * t1
        );
      }
      t += step;
      remaining -= step;
      if (remaining <= 1e-9) {
        drawing = !drawing;
        remaining = drawing ? dash : gap;
      }
    }
  }
  return out;
}

function patternPath(p0, p1, pattern, out) {
  const dx = p1.x - p0.x, dy = p1.y - p0.y, dz = p1.z - p0.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-9) return;
  let dist = 0;
  let pi = 0;
  let isDash = true;
  while (dist < len - 1e-9) {
    const piece = pattern[pi % pattern.length];
    const step = Math.min(piece, len - dist);
    if (isDash) {
      const t0 = dist / len, t1 = (dist + step) / len;
      out.push(
        p0.x + dx * t0, p0.y + dy * t0, p0.z + dz * t0,
        p0.x + dx * t1, p0.y + dy * t1, p0.z + dz * t1
      );
    }
    dist += step;
    if (step >= piece - 1e-9) {
      pi++;
      isDash = !isDash;
    }
  }
}

function makeLineMaterial(color, opacity, cssWidth) {
  const mat = new LineMaterial({
    color: new THREE.Color(color),
    transparent: true,
    opacity: opacity,
    depthWrite: false,
    worldUnits: false,
    depthTest: true
  });
  mat.userData.cssWidth = cssWidth;
  mat.userData.baseOpacity = opacity;
  return mat;
}

function makeLineObject(positions, material) {
  const geo = new LineSegmentsGeometry();
  geo.setPositions(positions);
  const line = new LineSegments2(geo, material);
  line.frustumCulled = false;
  return line;
}

function buildMainOutline() {
  const verts = [];
  const radii = [];
  const add = (z, y, r = 0) => {
    verts.push([z, y]);
    radii.push(r);
  };

  add(-1.1, -1.95, 0.12);
  add(1.1, -1.95, 0.12);
  add(1.75, -0.6, 0.08);
  add(1.95, -0.35, 0.05);
  add(1.75, -0.35, 0.05);
  add(1.75, 2.0, 0.08);
  add(1.55, 2.0, 0.08);
  add(1.55, 5.2, 0.08);
  add(2.0, 5.3, 0.08);
  add(2.0, 7.1, 0.08);
  add(2.3, 7.15, 0.1);

  const seg = 12;
  for (let i = 1; i <= seg; i++) {
    const t = (i / seg) * Math.PI / 2;
    const z = 1.495 + 0.805 * Math.cos(t);
    const y = 8.75 - 1.6 * (1 - Math.sin(t));
    add(z, y, 0);
  }
  for (let i = 1; i <= seg; i++) {
    const z = 1.495 * (1 - i / seg);
    const y = 8.45 + 0.15 * (1 - Math.cos(Math.PI * z / 1.495));
    add(z, y, 0);
  }
  for (let i = 1; i <= seg; i++) {
    const z = -1.495 * (i / seg);
    const y = 8.45 + 0.15 * (1 - Math.cos(Math.PI * (-z) / 1.495));
    add(z, y, 0);
  }
  for (let i = 1; i < seg; i++) {
    const t = (i / seg) * Math.PI / 2;
    const z = -1.495 - 0.805 * Math.sin(t);
    const y = 8.75 - 1.6 * (1 - Math.cos(t));
    add(z, y, 0);
  }
  add(-2.3, 7.15, 0.1);

  add(-2.0, 7.1, 0.08);
  add(-2.0, 5.3, 0.08);
  add(-1.55, 5.2, 0.08);
  add(-1.55, 2.0, 0.08);
  add(-1.75, 2.0, 0.08);
  add(-1.75, -0.35, 0.05);
  add(-1.95, -0.35, 0.05);
  add(-1.75, -0.6, 0.08);

  return { verts, radii };
}

function buildTimingCover() {
  const pts = [];
  const push = (arr, skipFirst = false) => {
    for (let i = skipFirst ? 1 : 0; i < arr.length; i++) pts.push(arr[i]);
  };
  const seg = 16;

  const crank1 = arc2(0, 0, 1.0, -Math.PI / 2, -Math.PI / 6, seg);
  push(crank1);

  const P0 = [Math.cos(-Math.PI / 6), Math.sin(-Math.PI / 6)];
  const P1 = [1.3847, 0.398];
  const P2 = [3.045, 5.1853];
  const P3 = [3.045, 7.75];
  const sideR = bezier2(P0, P1, P2, P3, seg);
  push(sideR, true);

  const camR = arc2(1.495, 7.75, 1.55, 0, Math.PI / 2, seg);
  push(camR, true);

  pts.push([-1.495, 9.3]);

  const camL = arc2(-1.495, 7.75, 1.55, Math.PI / 2, Math.PI, seg);
  push(camL, true);

  const P3L = [-3.045, 7.75];
  const P2L = [-3.045, 5.1853];
  const P1L = [-1.3847, 0.398];
  const P0L = [-0.866, -0.5];
  const sideL = bezier2(P3L, P2L, P1L, P0L, seg);
  push(sideL, true);

  const crank2 = arc2(0, 0, 1.0, Math.PI * 7 / 6, Math.PI * 3 / 2, seg);
  push(crank2, true);

  return pts;
}

function addBellHousing(out) {
  const seg = 64;
  const a0 = -25 * Math.PI / 180;
  const a1 = 205 * Math.PI / 180;
  const r1 = 2.6, x1 = 5.75;
  const r2 = 2.75, x2 = 7.0;

  const pts1 = [];
  for (let i = 0; i <= seg; i++) {
    const a = a0 + (a1 - a0) * (i / seg);
    pts1.push(new THREE.Vector3(x1, r1 * Math.sin(a), r1 * Math.cos(a)));
  }
  dashPath(pts1, DASH, GAP, out);

  const pts2 = [];
  for (let i = 0; i <= seg; i++) {
    const a = a0 + (a1 - a0) * (i / seg);
    pts2.push(new THREE.Vector3(x2, r2 * Math.sin(a), r2 * Math.cos(a)));
  }
  dashPath(pts2, DASH, GAP, out);

  const angles = [a0, 0, Math.PI, a1];
  for (let i = 0; i < angles.length; i++) {
    const a = angles[i];
    const p1 = new THREE.Vector3(x1, r1 * Math.sin(a), r1 * Math.cos(a));
    const p2 = new THREE.Vector3(x2, r2 * Math.sin(a), r2 * Math.cos(a));
    dashPath([p1, p2], DASH, GAP, out);
  }
}

function addCenterLines(out) {
  const p0 = new THREE.Vector3(-8.2, 0, 0);
  const p1 = new THREE.Vector3(8.0, 0, 0);
  patternPath(p0, p1, CHAIN, out);

  for (let i = 0; i < CYL.length; i++) {
    const x = CYL[i].x;
    patternPath(new THREE.Vector3(x, 8.3, 0), new THREE.Vector3(x, 9.3, 0), CHAIN, out);
    patternPath(new THREE.Vector3(x, -2.9, 0), new THREE.Vector3(x, -1.9, 0), CHAIN, out);
  }
}

export function buildCasing() {
  const group = new THREE.Group();
  const casingRoot = new THREE.Group();
  const centerRoot = new THREE.Group();
  group.add(casingRoot);
  group.add(centerRoot);

  const mainMat = makeLineMaterial(INK, 0.62, 1.0);
  const lightMat = makeLineMaterial(INK, 0.26, 1.0);
  const centerMat = makeLineMaterial(RED, 0.7, 0.9);
  centerMat.depthTest = false;

  const fadeMats = [
    { mat: mainMat, base: 0.62 },
    { mat: lightMat, base: 0.26 }
  ];
  const allMats = [mainMat, lightMat, centerMat];

  const { verts, radii } = buildMainOutline();
  const outline2D = roundPolygon(verts, radii, 5);

  const mainPositions = [];
  const lightPositions = [];

  const addOutlineAtX = (outline, x, out) => {
    const pts = [];
    for (let i = 0; i < outline.length; i++) {
      const p = outline[i];
      pts.push(new THREE.Vector3(x, p[1], p[0]));
    }
    if (outline.length > 0) {
      const p0 = outline[0];
      pts.push(new THREE.Vector3(x, p0[1], p0[0]));
    }
    dashPath(pts, DASH, GAP, out);
  };

  addOutlineAtX(outline2D, -5.75, mainPositions);
  addOutlineAtX(outline2D, 5.75, mainPositions);
  addOutlineAtX(outline2D, -2.7, lightPositions);
  addOutlineAtX(outline2D, 0, lightPositions);
  addOutlineAtX(outline2D, 2.7, lightPositions);

  const lengthwise = [
    [1.1, -1.95], [-1.1, -1.95],
    [1.95, -0.35], [-1.95, -0.35],
    [1.75, 2.0], [-1.75, 2.0],
    [1.55, 2.0], [-1.55, 2.0],
    [1.55, 5.2], [-1.55, 5.2],
    [2.0, 5.3], [-2.0, 5.3],
    [2.0, 7.1], [-2.0, 7.1],
    [2.3, 7.15], [-2.3, 7.15],
    [1.495, 8.75], [-1.495, 8.75]
  ];
  for (let i = 0; i < lengthwise.length; i++) {
    const z = lengthwise[i][0], y = lengthwise[i][1];
    const p0 = new THREE.Vector3(-5.75, y, z);
    const p1 = new THREE.Vector3(5.75, y, z);
    dashPath([p0, p1], DASH, GAP, mainPositions);
  }

  const timing2D = buildTimingCover();
  addOutlineAtX(timing2D, -6.85, mainPositions);

  const shortPts = [
    [0, -1.0], [2.15, 3.0], [1.495, 9.3],
    [0, 9.3], [-1.495, 9.3], [-2.15, 3.0]
  ];
  for (let i = 0; i < shortPts.length; i++) {
    const z = shortPts[i][0], y = shortPts[i][1];
    const p0 = new THREE.Vector3(-6.85, y, z);
    const p1 = new THREE.Vector3(-5.75, y, z);
    dashPath([p0, p1], DASH, GAP, mainPositions);
  }

  addBellHousing(mainPositions);

  const centerPositions = [];
  addCenterLines(centerPositions);

  const mainLine = makeLineObject(mainPositions, mainMat);
  const lightLine = makeLineObject(lightPositions, lightMat);
  const centerLine = makeLineObject(centerPositions, centerMat);
  mainLine.renderOrder = 5;
  lightLine.renderOrder = 5;
  centerLine.renderOrder = 10;

  casingRoot.add(mainLine);
  casingRoot.add(lightLine);
  centerRoot.add(centerLine);

  let fade = 1;

  function update(s) {
    const target = s.show.casing ? 1 : 0;
    const dt = s.dt || 0;
    if (fade < target) fade = Math.min(target, fade + 5 * dt);
    else if (fade > target) fade = Math.max(target, fade - 5 * dt);
    for (let i = 0; i < fadeMats.length; i++) {
      const f = fadeMats[i];
      f.mat.opacity = f.base * fade;
    }
    casingRoot.visible = fade > 0.001;
  }

  function setSize(widthCss, heightCss, pixelRatio) {
    const w = widthCss * pixelRatio;
    const h = heightCss * pixelRatio;
    for (let i = 0; i < allMats.length; i++) {
      const mat = allMats[i];
      mat.resolution.set(w, h);
      mat.linewidth = mat.userData.cssWidth * pixelRatio;
    }
  }

  const anchors = {
    casing: new THREE.Vector3(3.4, 8.7, 1.5)
  };

  return { group, update, anchors, setSize };
}
