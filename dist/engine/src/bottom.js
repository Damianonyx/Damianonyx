import * as THREE from 'three';
import { G, CYL, pinY, rodTilt } from './cycle.js';

const { L } = G;
import { toon, ink } from './materials.js';

function ringGeometry(outer, inner, thickness, bevel = 0.03) {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outer, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, inner, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 48,
    steps: 1
  });
  geo.rotateY(Math.PI / 2);
  geo.translate(-thickness / 2, 0, 0);
  return geo;
}

function trapezoidFrameGeometry(topHalf, bottomHalf, topY, bottomY, rim, thickness, bevel) {
  const outer = new THREE.Shape();
  outer.moveTo(-bottomHalf, bottomY);
  outer.lineTo(bottomHalf, bottomY);
  outer.lineTo(topHalf, topY);
  outer.lineTo(-topHalf, topY);
  outer.closePath();

  const iTopHalf = topHalf - rim;
  const iBottomHalf = bottomHalf - rim;
  const iTopY = topY - rim;
  const iBottomY = bottomY + rim;
  const inner = new THREE.Path();
  inner.moveTo(-iBottomHalf, iBottomY);
  inner.lineTo(-iTopHalf, iTopY);
  inner.lineTo(iTopHalf, iTopY);
  inner.lineTo(iBottomHalf, iBottomY);
  inner.closePath();
  outer.holes.push(inner);

  const geo = new THREE.ExtrudeGeometry(outer, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    steps: 1
  });
  geo.rotateY(Math.PI / 2);
  geo.translate(-thickness / 2, 0, 0);
  return geo;
}

function trapezoidWebGeometry(topHalf, bottomHalf, topY, bottomY, thickness, bevel) {
  const shape = new THREE.Shape();
  shape.moveTo(-bottomHalf, bottomY);
  shape.lineTo(bottomHalf, bottomY);
  shape.lineTo(topHalf, topY);
  shape.lineTo(-topHalf, topY);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    steps: 1
  });
  geo.rotateY(Math.PI / 2);
  geo.translate(-thickness / 2, 0, 0);
  return geo;
}

function arcShellGeometry(rIn, rOut, y0, y1, start, length, segments = 64, caps = true) {
  const pos = [];
  const nor = [];
  const idx = [];
  const add = (x, y, z, nx, ny, nz) => {
    pos.push(x, y, z);
    nor.push(nx, ny, nz);
    return pos.length / 3 - 1;
  };

  const outerBase = pos.length / 3;
  for (let i = 0; i <= segments; i++) {
    const a = start + length * i / segments;
    const s = Math.sin(a), c = Math.cos(a);
    add(rOut * s, y0, rOut * c, s, 0, c);
    add(rOut * s, y1, rOut * c, s, 0, c);
  }
  for (let i = 0; i < segments; i++) {
    const a = outerBase + i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, c, b, c, d, b);
  }

  const innerBase = pos.length / 3;
  for (let i = 0; i <= segments; i++) {
    const a = start + length * i / segments;
    const s = Math.sin(a), c = Math.cos(a);
    add(rIn * s, y0, rIn * c, -s, 0, -c);
    add(rIn * s, y1, rIn * c, -s, 0, -c);
  }
  for (let i = 0; i < segments; i++) {
    const a = innerBase + i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, b, c, c, b, d);
  }

  const topBase = pos.length / 3;
  for (let i = 0; i <= segments; i++) {
    const a = start + length * i / segments;
    const s = Math.sin(a), c = Math.cos(a);
    add(rIn * s, y1, rIn * c, 0, 1, 0);
    add(rOut * s, y1, rOut * c, 0, 1, 0);
  }
  for (let i = 0; i < segments; i++) {
    const a = topBase + i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, b, c, b, d, c);
  }

  const botBase = pos.length / 3;
  for (let i = 0; i <= segments; i++) {
    const a = start + length * i / segments;
    const s = Math.sin(a), c = Math.cos(a);
    add(rIn * s, y0, rIn * c, 0, -1, 0);
    add(rOut * s, y0, rOut * c, 0, -1, 0);
  }
  for (let i = 0; i < segments; i++) {
    const a = botBase + i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, c, b, b, c, d);
  }

  if (caps) {
    const a0 = start;
    const s0 = Math.sin(a0), c0 = Math.cos(a0);
    const n0x = -c0, n0z = s0;
    const cs = pos.length / 3;
    add(rIn * s0, y0, rIn * c0, n0x, 0, n0z);
    add(rOut * s0, y0, rOut * c0, n0x, 0, n0z);
    add(rIn * s0, y1, rIn * c0, n0x, 0, n0z);
    add(rOut * s0, y1, rOut * c0, n0x, 0, n0z);
    idx.push(cs, cs + 1, cs + 2, cs + 1, cs + 3, cs + 2);

    const a1 = start + length;
    const s1 = Math.sin(a1), c1 = Math.cos(a1);
    const n1x = c1, n1z = -s1;
    const ce = pos.length / 3;
    add(rIn * s1, y0, rIn * c1, n1x, 0, n1z);
    add(rOut * s1, y0, rOut * c1, n1x, 0, n1z);
    add(rIn * s1, y1, rIn * c1, n1x, 0, n1z);
    add(rOut * s1, y1, rOut * c1, n1x, 0, n1z);
    idx.push(ce, ce + 2, ce + 1, ce + 1, ce + 2, ce + 3);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

function pistonCrownGeometry() {
  const pts = [];
  pts.push(new THREE.Vector2(0, 0.28));
  pts.push(new THREE.Vector2(0.975, 0.28));
  pts.push(new THREE.Vector2(0.975, 0.36));
  pts.push(new THREE.Vector2(0.925, 0.36));
  pts.push(new THREE.Vector2(0.925, 0.41));
  pts.push(new THREE.Vector2(0.975, 0.41));
  pts.push(new THREE.Vector2(0.975, 0.46));
  pts.push(new THREE.Vector2(0.925, 0.46));
  pts.push(new THREE.Vector2(0.925, 0.51));
  pts.push(new THREE.Vector2(0.975, 0.51));
  pts.push(new THREE.Vector2(0.975, 0.56));
  pts.push(new THREE.Vector2(0.925, 0.56));
  pts.push(new THREE.Vector2(0.925, 0.61));
  pts.push(new THREE.Vector2(0.975, 0.61));
  pts.push(new THREE.Vector2(0.975, 0.68));
  pts.push(new THREE.Vector2(0.90, 0.75));
  pts.push(new THREE.Vector2(0, 0.75));
  return new THREE.LatheGeometry(pts, 64);
}

export function buildBottom() {
  const group = new THREE.Group();

  const rodMat = toon({ color: '#dfe2e5' });
  const pistonMat = toon({ color: '#eceeef' });
  const ringMat = toon({ color: '#7c8187' });
  const linerMat = toon({ color: '#e9ebed' });
  const hatchMat = toon({ hatch: true, color: '#f4f5f6' });
  const pinMat = toon({ color: '#c9ced3' });
  const darkMat = toon({ color: '#7c8187' });
  const blockMat = toon({ color: '#e2e5e8' });

  const smallRingGeo = ringGeometry(0.34, 0.19, 0.42);
  const bigRingGeo = ringGeometry(0.62, 0.39, 0.42);
  const shankFrameGeo = trapezoidFrameGeometry(0.20, 0.30, -0.22, -L + 0.55, 0.08, 0.42, 0.02);
  const shankWebGeo = trapezoidWebGeometry(0.20 - 0.08, 0.30 - 0.08, -0.22 - 0.08, -L + 0.55 + 0.08, 0.16, 0.02);
  const capLineGeo = new THREE.BoxGeometry(0.44, 0.02, 1.24);
  const boltShaftGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.6, 16);
  const boltHeadGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.07, 6);

  const rods = [];
  for (let i = 0; i < 4; i++) {
    const rod = new THREE.Group();

    const small = new THREE.Mesh(smallRingGeo, rodMat);
    ink(small);
    rod.add(small);

    const big = new THREE.Mesh(bigRingGeo, rodMat);
    big.position.y = -L;
    ink(big);
    rod.add(big);

    const frame = new THREE.Mesh(shankFrameGeo, rodMat);
    ink(frame);
    rod.add(frame);

    const web = new THREE.Mesh(shankWebGeo, rodMat);
    ink(web);
    rod.add(web);

    const cap = new THREE.Mesh(capLineGeo, darkMat);
    cap.position.y = -L;
    ink(cap);
    rod.add(cap);

    for (const z of [-0.45, 0.45]) {
      const shaft = new THREE.Mesh(boltShaftGeo, darkMat);
      shaft.position.set(0, -L - 0.2, z);
      ink(shaft);
      rod.add(shaft);

      const head = new THREE.Mesh(boltHeadGeo, darkMat);
      head.position.set(0, -L - 0.5, z);
      ink(head);
      rod.add(head);
    }

    group.add(rod);
    rods.push(rod);
  }

  const crownGeo = pistonCrownGeometry();
  const skirtGeo = arcShellGeometry(0.885, 0.975, -0.5, 0.28, Math.PI - 95 * Math.PI / 180, 190 * Math.PI / 180, 64, true);
  const ringBandGeo = new THREE.CylinderGeometry(0.927, 0.927, 0.05, 64, 1, true);
  const bossGeo = new THREE.CylinderGeometry(0.3, 0.3, 0.3, 48);
  bossGeo.rotateZ(Math.PI / 2);
  const pinGeo = new THREE.CylinderGeometry(0.18, 0.18, 1.7, 48);
  pinGeo.rotateZ(Math.PI / 2);

  const pistons = [];
  for (let i = 0; i < 4; i++) {
    const piston = new THREE.Group();

    const crown = new THREE.Mesh(crownGeo, pistonMat);
    ink(crown);
    piston.add(crown);

    for (const y of [0.385, 0.485, 0.585]) {
      const band = new THREE.Mesh(ringBandGeo, ringMat);
      band.position.y = y;
      ink(band);
      piston.add(band);
    }

    const skirt = new THREE.Mesh(skirtGeo, pistonMat);
    ink(skirt);
    piston.add(skirt);

    for (const x of [-0.6, 0.6]) {
      const boss = new THREE.Mesh(bossGeo, pistonMat);
      boss.position.set(x, 0, 0);
      ink(boss);
      piston.add(boss);
    }

    const pin = new THREE.Mesh(pinGeo, pinMat);
    ink(pin);
    piston.add(pin);

    group.add(piston);
    pistons.push(piston);
  }

  const linerGeo = arcShellGeometry(1.0, 1.16, G.linerBottom, G.deckY, Math.PI / 2, Math.PI, 64, false);
  const cutFaceGeo = new THREE.BoxGeometry(0.16, G.deckY - G.linerBottom, 0.02);
  for (let i = 0; i < 4; i++) {
    const linerGroup = new THREE.Group();
    linerGroup.position.x = CYL[i].x;

    const liner = new THREE.Mesh(linerGeo, linerMat);
    ink(liner);
    linerGroup.add(liner);

    for (const x of [-1.08, 1.08]) {
      const cut = new THREE.Mesh(cutFaceGeo, hatchMat);
      cut.position.set(x, (G.linerBottom + G.deckY) / 2, 0);
      ink(cut);
      linerGroup.add(cut);
    }

    group.add(linerGroup);
  }

  const webGeo = new THREE.BoxGeometry(11.2, 2.75, 0.15);
  const web = new THREE.Mesh(webGeo, blockMat);
  web.position.set(0, 3.725, -1.275);
  ink(web);
  group.add(web);

  // Rear-face ribs and core plugs.
  const vRibGeo = new THREE.BoxGeometry(0.14, 2.55, 0.12);
  for (const x of [-5.4, -2.7, 0, 2.7, 5.4]) {
    const rib = new THREE.Mesh(vRibGeo, blockMat);
    rib.position.set(x, 3.725, -1.41);
    ink(rib);
    group.add(rib);
  }

  const hRibGeo = new THREE.BoxGeometry(11.2, 0.12, 0.1);
  for (const y of [2.6, 4.9]) {
    const rib = new THREE.Mesh(hRibGeo, blockMat);
    rib.position.set(0, y, -1.40);
    ink(rib);
    group.add(rib);
  }

  const plugShape = new THREE.Shape();
  plugShape.absarc(0, 0, 0.42, 0, Math.PI * 2, false);
  const plugHole = new THREE.Path();
  plugHole.absarc(0, 0, 0.34, 0, Math.PI * 2, true);
  plugShape.holes.push(plugHole);
  const plugRingGeo = new THREE.ExtrudeGeometry(plugShape, {
    depth: 0.06,
    bevelEnabled: false,
    curveSegments: 64,
    steps: 1
  });
  plugRingGeo.translate(0, 0, -0.03);
  const plugInnerGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.06, 64);
  plugInnerGeo.rotateX(Math.PI / 2);
  for (let i = 0; i < CYL.length; i++) {
    const plugRing = new THREE.Mesh(plugRingGeo, blockMat);
    plugRing.position.set(CYL[i].x, 3.75, -1.38);
    ink(plugRing);
    group.add(plugRing);

    const plugInner = new THREE.Mesh(plugInnerGeo, blockMat);
    plugInner.position.set(CYL[i].x, 3.75, -1.37);
    ink(plugInner);
    group.add(plugInner);
  }

  const deckShape = new THREE.Shape();
  deckShape.moveTo(-5.6, -1.9);
  deckShape.lineTo(5.6, -1.9);
  deckShape.lineTo(5.6, 0);
  const xs = CYL.map(c => c.x).sort((a, b) => b - a);
  for (const cx of xs) {
    const r = G.linerOuter;
    deckShape.lineTo(cx + r, 0);
    deckShape.absarc(cx, 0, r, 0, Math.PI, true);
  }
  deckShape.lineTo(-5.6, 0);
  deckShape.lineTo(-5.6, -1.9);
  deckShape.closePath();

  const deckGeo = new THREE.ExtrudeGeometry(deckShape, { depth: 0.16, bevelEnabled: false });
  deckGeo.rotateX(Math.PI / 2);
  deckGeo.translate(0, 5.25, 0);
  const deck = new THREE.Mesh(deckGeo, blockMat);
  ink(deck);
  group.add(deck);

  const segs = [[-5.6, -5.21], [-2.89, -2.51], [-0.19, 0.19], [2.51, 2.89], [5.21, 5.6]];
  for (const [a, b] of segs) {
    const w = b - a;
    const geo = new THREE.BoxGeometry(w, 0.16, 0.02);
    const mesh = new THREE.Mesh(geo, hatchMat);
    mesh.position.set((a + b) / 2, 5.17, 0.002);
    ink(mesh);
    group.add(mesh);
  }

  function update(s) {
    for (let i = 0; i < 4; i++) {
      const a = s.A + CYL[i].offset;
      const y = pinY(a);
      rods[i].position.set(CYL[i].x, y, 0);
      rods[i].rotation.x = rodTilt(a);
      pistons[i].position.set(CYL[i].x, y, 0);
      pistons[i].rotation.x = 0;
    }
  }

  const anchors = {
    rod(s, out) {
      const i = 1;
      const a = s.A + CYL[i].offset;
      const y = pinY(a);
      const t = rodTilt(a);
      const ly = -0.85;
      const lz = 0.26;
      out.set(
        CYL[i].x,
        y + ly * Math.cos(t) - lz * Math.sin(t),
        ly * Math.sin(t) + lz * Math.cos(t)
      );
      return out;
    },
    piston(s, out) {
      const i = 0;
      const a = s.A + CYL[i].offset;
      out.set(CYL[i].x, pinY(a) + 0.5, 0.97);
      return out;
    },
    liner(s, out) {
      out.set(4.05 + 1.08, 4.4, 0);
      return out;
    }
  };

  return { group, update, anchors };
}
