import * as THREE from 'three';
import { box, cyl, plane } from './geo.js';
import { lotToWorld, signQuad, makePart } from './lots.js';

const PI = Math.PI;
const TAU = PI * 2;

/* ------------------------------------------------------------------ */
/* palettes                                                            */
/* ------------------------------------------------------------------ */
/* boulevard: warm white, sand, pastel coral, pale turquoise, soft
   yellow, light terracotta — each paired with a contrasting trim */
const BOULEVARD = [
  { body: 0xfff6e8, trim: 0x2f6f6a },
  { body: 0xe9d6b4, trim: 0x9c4a2f },
  { body: 0xf2a48e, trim: 0xfff3e0 },
  { body: 0xa9dcd6, trim: 0x1f4f5c },
  { body: 0xf4df8e, trim: 0x7a4a2a },
  { body: 0xd98a6a, trim: 0xfff1dc },
];
const LATIN = [0x2ec4b6, 0xffb703, 0xff6b6b, 0xe63994, 0x9ef01a, 0xff9f1c, 0x80ed99, 0xf15bb5, 0x4cc9f0, 0xf72585, 0x06d6a0, 0xef476f];
const TRIM = [0xffffff, 0xf8f4e8, 0xe8e0d0, 0xd0c8b8, 0xfff8e7];

function pickPalette(rng, latin) {
  if (latin) return { body: rng.pick(LATIN), trim: rng.pick(TRIM) };
  const p = rng.pick(BOULEVARD);
  return { body: p.body, trim: p.trim };
}
const ACCENT = [0x1a1a2e, 0x2b2d42, 0x3d3d3d, 0x4a4e69, 0x22223b, 0x6a040f, 0x003049];
const AWNING_COL = [0xffffff, 0xff6b6b, 0x2ec4b6, 0xffb703, 0xf15bb5, 0x80ed99, 0x4cc9f0];
const SHUTTER_COL = [0x2b2d42, 0x6a040f, 0x003049, 0x3a5a40, 0x582f0e, 0x9d0208];

/* ------------------------------------------------------------------ */
/* geometry cache                                                      */
/* ------------------------------------------------------------------ */
const _geo = new Map();
function cached(key, make) {
  let g = _geo.get(key);
  if (g === undefined) { g = make(); _geo.set(key, g); }
  return g;
}
function B(w, h, d) {
  return cached('b' + w.toFixed(2) + ',' + h.toFixed(2) + ',' + d.toFixed(2), () => box(w, h, d));
}
function P(w, h) {
  return cached('p' + w.toFixed(2) + ',' + h.toFixed(2), () => plane(w, h));
}
function C(rt, rb, h, seg) {
  return cached('c' + rt.toFixed(2) + ',' + rb.toFixed(2) + ',' + h.toFixed(2) + ',' + seg, () => cyl(rt, rb, h, seg));
}

/* lot-local placement helpers -------------------------------------- */
function pbox(part, mat, lx, y0, lz, w, h, d, opts) {
  part(lx, y0 + h * 0.5, lz, B(w, h, d), mat, opts);
}
function pcyl(part, mat, lx, y0, lz, rt, rb, h, seg, opts) {
  part(lx, y0, lz, C(rt, rb, h, seg), mat, opts);
}
function pplane(part, mat, lx, y, lz, w, h, opts) {
  part(lx, y, lz, P(w, h), mat, opts);
}

/* scalloped awning valance (top edge y=0, hangs down) --------------- */
function valanceGeo(width, height, scallops) {
  return cached('v' + width.toFixed(2) + ',' + height.toFixed(2) + ',' + scallops, () => {
    const seg = scallops * 4;
    const amp = height * 0.55;
    const n = (seg + 1) * 2;
    const pos = new Float32Array(n * 3);
    const nor = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2);
    const idx = [];
    for (let i = 0; i <= seg; i++) {
      const t = i / seg;
      const x = -width * 0.5 + width * t;
      const phase = t * scallops * TAU;
      const by = -height + amp * (0.5 - 0.5 * Math.cos(phase));
      const k = i * 2;
      pos[k * 3] = x; pos[k * 3 + 1] = 0; pos[k * 3 + 2] = 0;
      pos[(k + 1) * 3] = x; pos[(k + 1) * 3 + 1] = by; pos[(k + 1) * 3 + 2] = 0;
      nor[k * 3 + 2] = 1; nor[(k + 1) * 3 + 2] = 1;
      uv[k * 2] = t; uv[k * 2 + 1] = 0;
      uv[(k + 1) * 2] = t; uv[(k + 1) * 2 + 1] = 1;
      if (i < seg) {
        const a = k, b = k + 1, c = k + 2, d = k + 3;
        idx.push(a, b, c, b, d, c);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  });
}

/* sloped awning quad ------------------------------------------------ */
function awningGeo(w, yA, zA, yO, zO) {
  return cached('a' + w.toFixed(2) + ',' + yA.toFixed(2) + ',' + zA.toFixed(2) + ',' + yO.toFixed(2) + ',' + zO.toFixed(2), () => {
    const hw = w * 0.5;
    const p0 = [-hw, yO, zO], p1 = [hw, yO, zO], p2 = [-hw, yA, zA], p3 = [hw, yA, zA];
    const pos = new Float32Array([...p0, ...p1, ...p2, ...p1, ...p3, ...p2]);
    const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    let nx = e1[1] * e2[2] - e1[2] * e2[1];
    let ny = e1[2] * e2[0] - e1[0] * e2[2];
    let nz = e1[0] * e2[1] - e1[1] * e2[0];
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    const nor = new Float32Array(18);
    for (let i = 0; i < 6; i++) { nor[i * 3] = nx; nor[i * 3 + 1] = ny; nor[i * 3 + 2] = nz; }
    const uv = new Float32Array([0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    return g;
  });
}

/* fire escape on a front corner ------------------------------------ */
function addFireEscape(part, W, H, F, rng) {
  const side = rng.chance(0.5) ? 1 : -1;
  const lx = side * (W / 2 - 0.9);
  const z = 0.32;
  pbox(part, 'darkmetal', lx - 0.25, 0, z, 0.05, H, 0.05, {});
  pbox(part, 'darkmetal', lx + 0.25, 0, z, 0.05, H, 0.05, {});
  for (let y = 0.6; y < H; y += 0.55) {
    pbox(part, 'darkmetal', lx, y, z, 0.5, 0.04, 0.04, {});
  }
  for (let f = 0; f < F; f++) {
    const y = 4.2 + f * 3.0;
    pbox(part, 'darkmetal', lx, y, z + 0.35, 1.2, 0.06, 0.8, {});
    pbox(part, 'darkmetal', lx - 0.6, y, z + 0.72, 0.05, 0.9, 0.05, {});
    pbox(part, 'darkmetal', lx + 0.6, y, z + 0.72, 0.05, 0.9, 0.05, {});
    pbox(part, 'darkmetal', lx, y + 0.9, z + 0.72, 1.2, 0.05, 0.05, {});
    if (f < F - 1) {
      part(lx, y + 1.5, z + 0.35, B(0.7, 0.06, 1.5), 'darkmetal', { rx: -0.62 });
    }
  }
}

/* ------------------------------------------------------------------ */
/* a shop lot: recessed storefront, awning, lit sign, upper floors     */
/* ------------------------------------------------------------------ */
function buildShopLot(ctx, lots, lot, signName) {
  const { s, x, z, h, w } = lot;
  const rng = ctx.rng;
  const W = w;
  const D = rng.range(11, 15);
  if (!lots.reserve(x, z, h, W, D, { margin: 0 })) return;
  const part = makePart(ctx.batch, x, z, h);

  const latin = s >= 1750;
  const pal = pickPalette(rng, latin);
  const bodyCol = pal.body;
  const trimCol = pal.trim;
  const accentCol = rng.pick(ACCENT);
  const wallT = 0.3;
  const gh = 4.2;            // ground floor height incl. sign band
  const storeTop = 3.4;      // top of storefront opening
  const F = rng.chance(0.65) ? rng.int(1, 2) : 0;   // 65 % of lots are 2- or 3-storey
  const fh = 3.0;
  const H = gh + F * fh;
  const bays = W >= 10 ? 3 : 2;
  const bw = W / bays;
  const doorBay = rng.int(0, bays - 1);

  /* shell ---------------------------------------------------------- */
  pbox(part, 'plaster', -W / 2 + wallT / 2, 0, -D / 2, wallT, H, D, { color: bodyCol });
  pbox(part, 'plaster', W / 2 - wallT / 2, 0, -D / 2, wallT, H, D, { color: bodyCol });
  pbox(part, 'plaster', 0, 0, -D + wallT / 2, W, H, wallT, { color: bodyCol });
  pbox(part, 'concrete', 0, H - 0.2, -D / 2, W - 0.2, 0.2, D - 0.2, {});
  pbox(part, 'plaster', 0, storeTop, -wallT / 2, W, gh - storeTop, wallT, { color: bodyCol });

  /* corner piers + capitals ---------------------------------------- */
  for (const sx of [-1, 1]) {
    pbox(part, 'plaster', sx * (W / 2 - 0.3), 0, -0.1, 0.6, storeTop, 0.6, { color: trimCol });
    pbox(part, 'plaster', sx * (W / 2 - 0.3), storeTop - 0.25, -0.1, 0.75, 0.25, 0.75, { color: trimCol });
  }

  /* intermediate pilasters ----------------------------------------- */
  for (let i = 1; i < bays; i++) {
    const lx = -W / 2 + i * bw;
    pbox(part, 'plaster', lx, 0, -0.3, 0.45, storeTop, 0.8, { color: trimCol });
    pbox(part, 'plaster', lx, storeTop - 0.22, -0.3, 0.6, 0.22, 0.9, { color: trimCol });
  }

  /* storefront bays ------------------------------------------------ */
  for (let i = 0; i < bays; i++) {
    const cx = -W / 2 + (i + 0.5) * bw;
    const gw = bw - 0.2;
    const gh0 = 0.45, gh1 = storeTop - 0.3;
    const ghc = (gh0 + gh1) / 2, ghh = gh1 - gh0;
    pbox(part, 'stone', cx, 0, -0.62, bw - 0.1, 0.45, 0.16, { color: 0x8a8070 });
    pplane(part, 'shopglass', cx, ghc, -0.68, gw, ghh, {});
    pbox(part, 'plaster', cx, storeTop - 0.3, -0.62, bw - 0.1, 0.3, 0.16, { color: bodyCol });
    pbox(part, 'darkmetal', cx, gh0, -0.63, 0.07, ghh, 0.1, {});
    pbox(part, 'darkmetal', cx, 2.6, -0.63, gw, 0.07, 0.1, {});
    pbox(part, 'plaster', cx, storeTop - 0.12, -0.35, bw - 0.1, 0.12, 0.75, { color: 0xf0e8d8 });
    pbox(part, 'pavers', cx, 0, -0.35, bw - 0.1, 0.12, 0.75, {});
    if (i === doorBay) {
      pbox(part, 'darkmetal', cx - 0.55, 0.15, -0.6, 0.08, 2.3, 0.12, {});
      pbox(part, 'darkmetal', cx + 0.55, 0.15, -0.6, 0.08, 2.3, 0.12, {});
      pbox(part, 'darkmetal', cx, 2.45, -0.6, 1.18, 0.08, 0.12, {});
      pbox(part, 'wood', cx, 0.15, -0.66, 1.0, 2.3, 0.06, { color: 0x3a2a1a });
      pbox(part, 'chrome', cx + 0.35, 1.1, -0.58, 0.04, 0.25, 0.04, {});
    }
  }

  /* cornice above ground floor ------------------------------------- */
  pbox(part, 'plaster', 0, gh - 0.12, -0.05, W + 0.3, 0.24, 0.5, { color: trimCol });

  /* sign board + lit sign ------------------------------------------ */
  pbox(part, 'paint', 0, 3.4, 0.05, W - 0.5, 0.8, 0.25, { color: accentCol });
  {
    const sp = lotToWorld(x, z, h, 0, 0.18);
    signQuad(ctx, signName, W - 0.7, 0.68, sp.x, 3.8, sp.z, h, { emissive: 0.9 });
  }

  /* awning + scalloped valance ------------------------------------- */
  const awnCol = rng.pick(AWNING_COL);
  const yA = 3.3, zA = 0.1, yO = 2.6, zO = 1.6;
  part(0, 0, 0, awningGeo(W - 0.4, yA, zA, yO, zO), 'awning', { color: awnCol });
  part(0, yO, zO, valanceGeo(W - 0.4, 0.35, 5), 'awning', { color: awnCol });

  /* gooseneck lamps ------------------------------------------------ */
  const nLamps = W > 11 ? 2 : 1;
  for (let i = 0; i < nLamps; i++) {
    const lx = nLamps === 1 ? 0 : (i === 0 ? -1 : 1) * (W / 2 - 1.2);
    pbox(part, 'darkmetal', lx, 4.45, 0.25, 0.06, 0.06, 0.5, {});
    pcyl(part, 'metal', lx, 4.35, 0.5, 0.03, 0.18, 0.16, 4, {});
    pbox(part, 'lampglow', lx, 4.33, 0.5, 0.1, 0.04, 0.1, {});
  }

  /* upper floors --------------------------------------------------- */
  for (let f = 0; f < F; f++) {
    const yBase = gh + f * fh;
    pbox(part, 'plaster', 0, yBase, -wallT / 2, W, fh, wallT, { color: bodyCol });
    for (let i = 0; i < bays; i++) {
      const cx = -W / 2 + (i + 0.5) * bw;
      const ww = Math.min(1.2, bw - 0.8);
      const wh = 1.6;
      const wy = yBase + (fh - wh) / 2 + 0.1;
      pplane(part, 'window', cx, wy, 0.005, ww, wh, {});
      pbox(part, 'paint', cx - ww / 2, wy - wh / 2 - 0.05, 0.05, 0.08, wh + 0.1, 0.12, { color: trimCol });
      pbox(part, 'paint', cx + ww / 2, wy - wh / 2 - 0.05, 0.05, 0.08, wh + 0.1, 0.12, { color: trimCol });
      pbox(part, 'paint', cx, wy - wh / 2 - 0.1, 0.08, ww + 0.3, 0.1, 0.25, { color: trimCol });
      if (rng.chance(0.35)) {
        const sc = rng.pick(SHUTTER_COL);
        pbox(part, 'paint', cx - ww / 2 - 0.28, wy - wh / 2, 0.02, 0.45, wh, 0.06, { color: sc });
        pbox(part, 'paint', cx + ww / 2 + 0.28, wy - wh / 2, 0.02, 0.45, wh, 0.06, { color: sc });
      }
      if (rng.chance(0.12)) {
        const ax = cx + ww / 2 + 0.55;
        pbox(part, 'metal', ax, wy - wh / 2 - 0.35, 0.15, 0.6, 0.45, 0.5, {});
        pplane(part, 'darkmetal', ax, wy - wh / 2 - 0.35, 0.41, 0.5, 0.35, {});
      }
    }
    pbox(part, 'plaster', 0, yBase + fh - 0.12, -0.05, W + 0.2, 0.24, 0.4, { color: trimCol });
  }

  /* side-wall windows + AC (visible from the road, first 6 m) ------ */
  for (let f = 0; f < F; f++) {
    const yBase = gh + f * fh;
    const wy = yBase + (fh - 1.4) / 2 + 0.1;
    for (const side of [-1, 1]) {
      const wx = side * (W / 2 + 0.01);
      for (const wz of [-1.6, -4.4]) {
        pbox(part, 'window', wx, wy - 0.7, wz, 0.04, 1.4, 0.9, {});
        pbox(part, 'stone', side * (W / 2 + 0.06), wy - 0.78, wz, 0.14, 0.1, 1.1, { color: 0xd8d0c0 });
        pbox(part, 'paint', side * (W / 2 + 0.05), wy + 0.72, wz, 0.06, 0.08, 1.0, { color: trimCol });
        const sc = rng.pick(SHUTTER_COL);
        pbox(part, 'paint', side * (W / 2 + 0.05), wy - 0.7, wz - 0.68, 0.06, 1.4, 0.4, { color: sc });
        pbox(part, 'paint', side * (W / 2 + 0.05), wy - 0.7, wz + 0.68, 0.06, 1.4, 0.4, { color: sc });
      }
    }
  }
  for (const sd of [-1, 1]) {
    const ay = gh - 0.7;
    pbox(part, 'metal', sd * (W / 2 + 0.28), ay, -5.3, 0.55, 0.5, 0.7, {});
    pbox(part, 'darkmetal', sd * (W / 2 + 0.56), ay + 0.05, -5.3, 0.04, 0.4, 0.6, {});
    pbox(part, 'darkmetal', sd * (W / 2 + 0.1), ay - 0.3, -5.3, 0.2, 0.1, 0.5, {});
  }

  /* parapet + coping ----------------------------------------------- */
  pbox(part, 'plaster', 0, H, -0.15, W, 0.7, 0.3, { color: bodyCol });
  pbox(part, 'plaster', 0, H, -D + 0.15, W, 0.7, 0.3, { color: bodyCol });
  pbox(part, 'plaster', -W / 2 + 0.15, H, -D / 2, 0.3, 0.7, D, { color: bodyCol });
  pbox(part, 'plaster', W / 2 - 0.15, H, -D / 2, 0.3, 0.7, D, { color: bodyCol });
  pbox(part, 'stone', 0, H + 0.7, -0.15, W + 0.2, 0.12, 0.5, { color: 0xd8d0c0 });

  /* roof clutter --------------------------------------------------- */
  const ax = rng.range(-W / 2 + 1, W / 2 - 1);
  const az = rng.range(-D + 1, -1);
  pbox(part, 'metal', ax, H, az, 0.9, 0.7, 0.7, {});
  pplane(part, 'darkmetal', ax, H + 0.35, az + 0.36, 0.7, 0.5, {});

  if (rng.chance(0.12)) {
    const tx = rng.range(-W / 2 + 1.5, W / 2 - 1.5);
    const tz = rng.range(-D + 1.5, -1.5);
    for (const dx of [-0.6, 0.6]) for (const dz of [-0.6, 0.6]) {
      pbox(part, 'darkmetal', tx + dx, H, tz + dz, 0.1, 0.6, 0.1, {});
    }
    pcyl(part, 'wood', tx, H + 0.6, tz, 0.9, 0.9, 1.5, 8, { color: 0x6b4a2a });
    pcyl(part, 'metal', tx, H + 2.1, tz, 0.05, 1.0, 0.4, 8, {});
  }

  if (F >= 1 && rng.chance(0.07)) {
    addFireEscape(part, W, H, F, rng);
  }

  /* blade sign ----------------------------------------------------- */
  if (F >= 1 && rng.chance(0.3)) {
    const bs = rng.chance(0.5) ? 1 : -1;
    const lx = bs * (W / 2 - 0.5);
    const wp = lotToWorld(x, z, h, lx, 0.5);
    const by = gh + 1.2;
    signQuad(ctx, signName, 0.9, 1.3, wp.x, by, wp.z, h + PI / 2, { emissive: 0.5, doubleSide: true });
    pbox(part, 'darkmetal', lx, by + 0.5, 0.25, 0.05, 0.05, 0.5, {});
    pbox(part, 'darkmetal', lx, by - 0.5, 0.25, 0.05, 0.05, 0.5, {});
  }

  /* side-wall mural ------------------------------------------------ */
  if (rng.chance(0.12)) {
    const ss = rng.chance(0.5) ? 1 : -1;
    const lx = ss * (W / 2 + 0.02);
    const lz = -D * 0.45;
    const wp = lotToWorld(x, z, h, lx, lz);
    const heading = h + ss * PI / 2;
    const mn = 'mural' + (Math.floor(s / 250) % 4);
    signQuad(ctx, mn, D * 0.55, H * 0.45, wp.x, H * 0.5, wp.z, heading, { emissive: 0.1 });
  }
}

/* ------------------------------------------------------------------ */
/* a blank facade carrying a big mural                                 */
/* ------------------------------------------------------------------ */
function buildMuralLot(ctx, lots, lot, name) {
  const { s, x, z, h, w } = lot;
  const rng = ctx.rng;
  const W = w;
  const D = rng.range(11, 15);
  if (!lots.reserve(x, z, h, W, D, { margin: 0 })) return false;
  const part = makePart(ctx.batch, x, z, h);
  const H = rng.range(6, 10);
  const pal = pickPalette(rng, s >= 1750);
  const bodyCol = pal.body;
  const trimCol = pal.trim;
  const wallT = 0.3;

  pbox(part, 'plaster', -W / 2 + wallT / 2, 0, -D / 2, wallT, H, D, { color: bodyCol });
  pbox(part, 'plaster', W / 2 - wallT / 2, 0, -D / 2, wallT, H, D, { color: bodyCol });
  pbox(part, 'plaster', 0, 0, -D + wallT / 2, W, H, wallT, { color: bodyCol });
  pbox(part, 'plaster', 0, 0, -wallT / 2, W, H, wallT, { color: bodyCol });
  pbox(part, 'concrete', 0, H - 0.2, -D / 2, W - 0.2, 0.2, D - 0.2, {});

  pbox(part, 'plaster', 0, H, -0.15, W, 0.7, 0.3, { color: bodyCol });
  pbox(part, 'plaster', 0, H, -D + 0.15, W, 0.7, 0.3, { color: bodyCol });
  pbox(part, 'plaster', -W / 2 + 0.15, H, -D / 2, 0.3, 0.7, D, { color: bodyCol });
  pbox(part, 'plaster', W / 2 - 0.15, H, -D / 2, 0.3, 0.7, D, { color: bodyCol });
  pbox(part, 'stone', 0, H + 0.7, -0.15, W + 0.2, 0.12, 0.5, { color: 0xd8d0c0 });

  /* base plinth + cornice ------------------------------------------ */
  pbox(part, 'stone', 0, 0, -0.04, W, 0.5, 0.12, { color: 0x9c9080 });
  pbox(part, 'plaster', 0, H - 0.45, 0.06, W + 0.3, 0.45, 0.5, { color: trimCol });
  pbox(part, 'plaster', 0, H - 0.12, 0.02, W + 0.15, 0.14, 0.3, { color: trimCol });

  const mp = lotToWorld(x, z, h, 0, 0.02);
  signQuad(ctx, name, W - 2.4, H - 3.0, mp.x, H * 0.5 + 0.9, mp.z, h, { emissive: 0.12 });

  /* two barred windows flanking the mural -------------------------- */
  const wcy = H * 0.6;
  for (const side of [-1, 1]) {
    const cx = side * (W / 2 - 0.7);
    pplane(part, 'window', cx, wcy, 0.005, 0.8, 1.4, {});
    pbox(part, 'stone', cx, wcy - 0.75, 0.08, 1.0, 0.1, 0.2, { color: 0xd8d0c0 });
    pbox(part, 'paint', cx, wcy + 0.72, 0.04, 0.9, 0.08, 0.1, { color: trimCol });
    for (let k = -1; k <= 1; k++) {
      pbox(part, 'darkmetal', cx + k * 0.26, wcy - 0.7, 0.06, 0.04, 1.4, 0.04, {});
    }
    pbox(part, 'darkmetal', cx, wcy, 0.06, 0.8, 0.04, 0.04, {});
  }

  /* door with canopy ----------------------------------------------- */
  const dx = -W / 2 + 1.2;
  pbox(part, 'darkmetal', dx - 0.55, 0, 0.05, 0.08, 2.3, 0.12, {});
  pbox(part, 'darkmetal', dx + 0.55, 0, 0.05, 0.08, 2.3, 0.12, {});
  pbox(part, 'darkmetal', dx, 2.3, 0.05, 1.18, 0.08, 0.12, {});
  pbox(part, 'wood', dx, 0, 0.02, 1.0, 2.3, 0.06, { color: 0x3a2a1a });
  pbox(part, 'chrome', dx + 0.35, 1.1, 0.08, 0.04, 0.25, 0.04, {});
  part(dx, 0, 0, awningGeo(1.9, 2.75, 0.05, 2.45, 1.0), 'awning', { color: rng.pick(AWNING_COL) });
  pbox(part, 'paint', dx, 2.42, 1.0, 1.9, 0.16, 0.08, { color: trimCol });
  pbox(part, 'darkmetal', dx - 0.85, 0, 0.55, 0.07, 2.6, 0.07, {});
  pbox(part, 'darkmetal', dx + 0.85, 0, 0.55, 0.07, 2.6, 0.07, {});
  return true;
}

/* ------------------------------------------------------------------ */
/* entry point                                                         */
/* ------------------------------------------------------------------ */
export function buildShops(ctx, lots) {
  const rng = ctx.rng;
  let shopIndex = 0;
  const muralPlan = { '1': [1250, 1750], '-1': [1500, 2000] };
  const muralDone = { '1': 0, '-1': 0 };

  const cb = (lot) => {
    const plan = muralPlan[lot.side];
    const done = muralDone[lot.side];
    if (plan && done < plan.length && lot.s >= plan[done]) {
      const idx = lot.side === 1 ? done : 2 + done;
      if (buildMuralLot(ctx, lots, lot, 'mural' + idx)) muralDone[lot.side]++;
      return;
    }
    const name = 'shop' + (shopIndex % 12);
    shopIndex++;
    buildShopLot(ctx, lots, lot, name);
  };

  for (const side of [1, -1]) {
    lots.walk(1110, 2140, side, 17, () => rng.range(8, 14), rng.range(0, 0.6), cb);
  }
}
