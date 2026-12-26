// props.js — LAST EXTRACTION
// Interactive + destructible world: explosive barrels, crates, glass panes,
// breakable barricades, vehicles (alarms / fire / explosion), hinged doors,
// generator, ladders, light fittings, gun case, rigid debris, checkpoint state.

import * as THREE from 'three';
import { clamp, lerp, damp, smoothstep } from '../core/math.js';

const UP = new THREE.Vector3(0, 1, 0);
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _e1 = new THREE.Euler();

/* Small merged-geometry accumulator for the breakable street furniture. Every
   vertex carries an explicit normal + colour so the intact prop can be drawn
   with a single G.gfx.world material (vertexColors) and hidden as one mesh. */
class GeoAcc {
  constructor () { this.pos = []; this.nor = []; this.col = []; }
  quad (a, b, c, d, n, col) {
    const P = this.pos, N = this.nor, C = this.col;
    P.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    N.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
    C.push(col[0], col[1], col[2], col[0], col[1], col[2], col[0], col[1], col[2]);
    P.push(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]);
    N.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
    C.push(col[0], col[1], col[2], col[0], col[1], col[2], col[0], col[1], col[2]);
  }
  box (cx, cy, cz, hx, hy, hz, col) {
    const F = [
      [[1, 0, 0], [[hx, -hy, -hz], [hx, -hy, hz], [hx, hy, hz], [hx, hy, -hz]]],
      [[-1, 0, 0], [[-hx, -hy, hz], [-hx, -hy, -hz], [-hx, hy, -hz], [-hx, hy, hz]]],
      [[0, 1, 0], [[-hx, hy, -hz], [hx, hy, -hz], [hx, hy, hz], [-hx, hy, hz]]],
      [[0, -1, 0], [[-hx, -hy, hz], [hx, -hy, hz], [hx, -hy, -hz], [-hx, -hy, -hz]]],
      [[0, 0, 1], [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]]],
      [[0, 0, -1], [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]]]
    ];
    for (let i = 0; i < 6; i++) {
      const n = F[i][0], v = F[i][1];
      this.quad([cx + v[0][0], cy + v[0][1], cz + v[0][2]], [cx + v[1][0], cy + v[1][1], cz + v[1][2]], [cx + v[2][0], cy + v[2][1], cz + v[2][2]], [cx + v[3][0], cy + v[3][1], cz + v[3][2]], n, col);
    }
  }
  beam (a, b, w, t, col) {
    let ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const L = Math.hypot(ux, uy, uz) || 1; ux /= L; uy /= L; uz /= L;
    let rx, ry, rz;
    if (Math.abs(uy) < 0.95) { rx = -uz; ry = 0; rz = ux; } else { rx = 1; ry = 0; rz = 0; }
    const rl = Math.hypot(rx, ry, rz) || 1; rx /= rl; ry /= rl; rz /= rl;
    const vx = ry * uz - rz * uy, vy = rz * ux - rx * uz, vz = rx * uy - ry * ux;
    const hw = w * 0.5, ht = t * 0.5;
    const C = function (P, sr, su) { return [P[0] + rx * sr * hw + vx * su * ht, P[1] + ry * sr * hw + vy * su * ht, P[2] + rz * sr * hw + vz * su * ht]; };
    const a00 = C(a, -1, -1), a01 = C(a, 1, -1), a11 = C(a, 1, 1), a10 = C(a, -1, 1);
    const b00 = C(b, -1, -1), b01 = C(b, 1, -1), b11 = C(b, 1, 1), b10 = C(b, -1, 1);
    const nr = [rx, ry, rz], nu = [vx, vy, vz], nd = [ux, uy, uz];
    const nr2 = [-rx, -ry, -rz], nu2 = [-vx, -vy, -vz], nd2 = [-ux, -uy, -uz];
    this.quad(a01, a11, b11, b01, nr, col);
    this.quad(a00, b00, b10, a10, nr2, col);
    this.quad(a10, a11, b11, b10, nu, col);
    this.quad(a00, a01, b01, b00, nu2, col);
    this.quad(b00, b01, b11, b10, nd, col);
    this.quad(a00, a10, a11, a01, nd2, col);
  }
  build () {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    return g;
  }
}

/* Muted real car colours, authored in sRGB. The vehicle models are baked with
   a light-grey base paint, so this tint is what actually decides the hue — and
   it must be desaturated or the paint reads as toy plastic. */
const CAR_TINTS_SRGB = [
  [0.24, 0.25, 0.27], // graphite
  [0.16, 0.20, 0.28], // navy
  [0.32, 0.13, 0.12], // maroon
  [0.55, 0.50, 0.42], // sand
  [0.55, 0.56, 0.57], // silver
  [0.18, 0.25, 0.20], // forest
];
const _carTint = new THREE.Color();
function carTint(seed) {
  const i = Math.abs(seed | 0) % CAR_TINTS_SRGB.length;
  const c = CAR_TINTS_SRGB[i];
  _carTint.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
  return [_carTint.r, _carTint.g, _carTint.b];
}

const PROP_SPEC = {
  v_sedan: { hx: 0.9, hz: 2.3, h: 1.45, kind: 'vehicle', hp: 120 },
  v_suv: { hx: 0.975, hz: 2.4, h: 1.7, kind: 'vehicle', hp: 140 },
  v_ambulance: { hx: 1.1, hz: 3.0, h: 2.4, kind: 'vehicle', hp: 150 },
  v_bus: { hx: 1.3, hz: 5.75, h: 3.0, kind: 'vehicle', hp: 260 },
  v_humvee: { hx: 1.15, hz: 2.45, h: 2.0, kind: 'vehicle', hp: 200 },
  v_heli: { hx: 1.4, hz: 3.0, h: 2.4, kind: 'vehicle', hp: 300 },
  v_heli_rotor: { hx: 0.2, hz: 4.0, h: 0.2, kind: 'prop', hp: Infinity },
  v_heli_tail: { hx: 0.3, hz: 2.0, h: 0.5, kind: 'prop', hp: Infinity },
  p_barrel: { hx: 0.3, hz: 0.3, h: 0.9, kind: 'barrel', hp: 40 },
  p_barrier: { hx: 1.2, hz: 0.3, h: 1.0, kind: 'prop', hp: 70, breakable: true, debris: 'concrete' },
  p_dumpster: { hx: 0.95, hz: 0.6, h: 1.3, kind: 'prop', hp: 90, breakable: true, debris: 'metal' },
  p_sandbags: { hx: 0.9, hz: 0.35, h: 1.0, kind: 'prop', hp: 60, breakable: true, debris: 'dirt' },
  p_bags: { hx: 0.7, hz: 0.5, h: 0.9, kind: 'prop', hp: 40, breakable: true, debris: 'dirt' },
  p_bed: { hx: 0.475, hz: 1.05, h: 0.7, kind: 'prop', hp: Infinity },
  p_cart: { hx: 0.475, hz: 0.3, h: 1.0, kind: 'prop', hp: 45, breakable: true, debris: 'metal' },
  p_crate: { hx: 0.5, hz: 0.5, h: 1.0, kind: 'crate', hp: 30 },
  p_generator: { hx: 0.9, hz: 0.6, h: 1.1, kind: 'generator', hp: Infinity },
  p_hydrant: { hx: 0.25, hz: 0.25, h: 0.9, kind: 'prop', hp: Infinity },
  p_guncase: { hx: 0.6, hz: 0.35, h: 0.35, kind: 'prop', hp: Infinity },
  p_lamp: { hx: 0.2, hz: 0.2, h: 6.0, kind: 'light', hp: 5 },
  p_medkit: { hx: 0.25, hz: 0.2, h: 0.3, kind: 'prop', hp: Infinity },
  p_ammo: { hx: 0.25, hz: 0.2, h: 0.3, kind: 'prop', hp: Infinity },
};

function modelMaterial(G, model, tint) {
  const gfx = G.gfx;
  if (!gfx || !gfx.surface) return null;
  if (typeof gfx.surface.get !== 'function') return null;
  return gfx.surface.get({ skinned: false, tint: tint || null });
}

export class Props {
  constructor(G) {
    this.G = G;
    this.ents = [];
    this.byId = new Map();
    this.nextId = 1;
    this.interactables = [];
    this.prompt = null;
    this.nearest = null;
    this._holdT = 0;
    this._holdTarget = null;
    this._climb = null;
    this._exploding = false;
    this._boxGeos = {};

    this.matModel = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.08 });
    this.matBreakable = this._makeBreakableMat();
    const gw = (G.gfx && G.gfx.world) ? G.gfx.world : null;
    this.matGlass = (gw && gw.glass) ? gw.glass : new THREE.MeshStandardMaterial({
      color: 0x9fc4d8, transparent: true, opacity: 0.22, roughness: 0.05,
      metalness: 0.0, side: THREE.DoubleSide, depthWrite: false,
    });
    this.matGlassCracked = this.matGlass.clone();
    this.matGlassCracked.opacity = 0.42;
    this.matGlassCracked.color = new THREE.Color(0xcfe8f0);
    this.matDoor = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.8 });
    this.matFrame = new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.5, metalness: 0.6 });
    this.matBurnt = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.95 });
    this.fixtureGeo = new THREE.BoxGeometry(0.5, 0.12, 0.2);

    this._build();
  }

  // ---------------- helpers ----------------
  _model(name) {
    const m = this.G.models;
    if (!m) return null;
    if (typeof m.get === 'function') return m.get(name) || null;
    return m[name] || null;
  }

  _matFor(model, tint) {
    return modelMaterial(this.G, model, tint) || this.matModel;
  }

  _mesh(name, opts) {
    opts = opts || {};
    const G = this.G;
    const model = this._model(name);
    let mesh;
    if (model && model.lods && model.lods[0]) {
      let mat;
      if (opts.tint !== undefined) {
        const c = new THREE.Color(opts.tint);
        mat = this._matFor(model, [c.r, c.g, c.b]);
      } else {
        mat = this._matFor(model);
      }
      mesh = new THREE.Mesh(model.lods[0], mat);
    } else {
      const w = opts.w || 1, h = opts.h || 1, d = opts.d || 1;
      const key = w + '_' + h + '_' + d;
      let geo = this._boxGeos[key];
      if (!geo) { geo = new THREE.BoxGeometry(w, h, d); geo.translate(0, h * 0.5, 0); this._boxGeos[key] = geo; }
      mesh = new THREE.Mesh(geo, this.matModel);
    }
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (G.scene) G.scene.add(mesh);
    return mesh;
  }

  _groundY(x, z) { return this.G.physics.ground(x, z); }

  _register(e) {
    this.ents.push(e);
    this.byId.set(e.id, e);
    return e;
  }

  _newId() { return this.nextId++; }

  // ---------------- build ----------------
  _build() {
    const L = this.G.level;
    if (!L) return;
    for (let i = 0; i < L.barrels.length; i++) this._addBarrel(L.barrels[i]);
    for (let i = 0; i < L.crates.length; i++) this._addCrate(L.crates[i]);
    for (let i = 0; i < L.panes.length; i++) this._addGlass(L.panes[i]);
    for (let i = 0; i < L.props.length; i++) this._addProp(L.props[i]);
    for (let i = 0; i < L.walls.length; i++) {
      const w = L.walls[i];
      const ops = w.openings || [];
      for (let j = 0; j < ops.length; j++) {
        if (ops[j].kind === 'door' || ops[j].kind === 'double') this._addDoor(w, ops[j]);
      }
    }
    this._addGenerator();
    for (let i = 0; i < L.furniture.length; i++) {
      const f = L.furniture[i];
      if (f.kind === 'ladder') this._addLadder(f);
      else if (f.kind === 'barricade' || f.kind === 'jersey' || f.kind === 'hesco' || f.kind === 'fence') this._addFurnitureBreakable(f);
    }
    /* The level lists some street poles more than once (9/6/56, 9/6/-28);
       registering each position once keeps a pole from owning three
       fixtures, three colliders and three pooled lights. */
    const seenLamp = new Set();
    for (let i = 0; i < L.lamps.length; i++) {
      const l = L.lamps[i];
      const key = Math.round(l.x * 4) + ':' + Math.round(l.z * 4);
      if (seenLamp.has(key)) continue;
      seenLamp.add(key);
      this._addLightFixture(l, true);
    }
    for (let i = 0; i < L.lights.length; i++) this._addLightFixture(L.lights[i], false);
    this._buildNav();
  }

  // The nav grid is baked once at boot from the live collider set, so it has
  // to happen after every prop (and every nav flag) exists. Doors register
  // with nav:false and are therefore skipped by NavGrid._markCollider.
  _buildNav() {
    const G = this.G;
    const nav = G.nav || (G.navgrid && G.navgrid.grid);
    if (!nav) return;
    if (typeof nav.build === 'function') { nav.build(); return; }
    if (typeof nav.refresh === 'function') {
      const b = (G.level && G.level.bounds) || {};
      const cx = ((b.minX !== undefined ? b.minX : (b.x0 !== undefined ? b.x0 : -62)) + (b.maxX !== undefined ? b.maxX : (b.x1 !== undefined ? b.x1 : 62))) * 0.5;
      const cz = ((b.minZ !== undefined ? b.minZ : (b.z0 !== undefined ? b.z0 : -86)) + (b.maxZ !== undefined ? b.maxZ : (b.z1 !== undefined ? b.z1 : 84))) * 0.5;
      nav.refresh(cx, cz, 200);
    }
  }

  // Called by the game when a door leaf is destroyed / removed for good.
  rebuildNav() { this._buildNav(); }

  _addBarrel(b) {
    const G = this.G;
    const x = b.x, z = b.z, yaw = b.yaw || 0;
    const y = this._groundY(x, z);
    const e = {
      id: this._newId(), kind: 'barrel', tag: 'barrel', model: 'p_barrel',
      x: x, y: y, z: z, yaw: yaw, hp: 40, maxHp: 40, h: 0.9, hx: 0.3, hz: 0.3,
      dead: false, exploded: false, burnT: -1, fireHandle: null, colId: -1, colSpec: null, mesh: null,
    };
    e.mesh = this._mesh('p_barrel', { w: 0.6, h: 0.9, d: 0.6 });
    e.mesh.position.set(x, y, z);
    e.mesh.rotation.y = yaw;
    e.colSpec = { x: x, y: y + 0.45, z: z, hx: 0.3, hy: 0.45, hz: 0.3, yaw: yaw, mat: 'metal', tag: e.id };
    e.colId = G.physics.addBox(e.colSpec);
    this._register(e);
  }

  _addCrate(c) {
    const G = this.G;
    const x = c.x, z = c.z, yaw = c.yaw || 0;
    const y = this._groundY(x, z);
    const e = {
      id: this._newId(), kind: 'crate', tag: 'crate', model: 'p_crate',
      x: x, y: y, z: z, yaw: yaw, hp: 30, maxHp: 30, h: 1.0, hx: 0.5, hz: 0.5,
      dead: false, colId: -1, colSpec: null, mesh: null,
    };
    e.mesh = this._mesh('p_crate', { w: 1.0, h: 1.0, d: 1.0 });
    e.mesh.position.set(x, y, z);
    e.mesh.rotation.y = yaw;
    e.colSpec = { x: x, y: y + 0.5, z: z, hx: 0.5, hy: 0.5, hz: 0.5, yaw: yaw, mat: 'wood', tag: e.id };
    e.colId = G.physics.addBox(e.colSpec);
    this._register(e);
  }

  _addGlass(p) {
    const G = this.G;
    const x0 = Math.min(p.x0, p.x1), x1 = Math.max(p.x0, p.x1);
    const z0 = Math.min(p.z0, p.z1), z1 = Math.max(p.z0, p.z1);
    const y0 = p.y0, y1 = p.y1;
    const cx = (x0 + x1) * 0.5, cz = (z0 + z1) * 0.5, cy = (y0 + y1) * 0.5;
    const alongX = (z1 - z0) < 0.01;
    const width = alongX ? (x1 - x0) : (z1 - z0);
    const height = y1 - y0;
    const nx = alongX ? 0 : 1, nz = alongX ? 1 : 0;
    const tx = alongX ? 1 : 0, tz = alongX ? 0 : 1;

    const geo = new THREE.PlaneGeometry(width, height);
    const mesh = new THREE.Mesh(geo, this.matGlass);
    mesh.position.set(cx, cy, cz);
    if (!alongX) mesh.rotation.y = Math.PI / 2;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    if (G.scene) G.scene.add(mesh);

    const frame = new THREE.Group();
    const t = 0.06;
    const mkBar = (w, h, d, ox, oy, oz) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.matFrame);
      m.position.set(ox, oy, oz);
      frame.add(m);
    };
    if (alongX) {
      mkBar(width + t, t, t, 0, height * 0.5, 0);
      mkBar(width + t, t, t, 0, -height * 0.5, 0);
      mkBar(t, height, t, -width * 0.5, 0, 0);
      mkBar(t, height, t, width * 0.5, 0, 0);
    } else {
      mkBar(t, t, width + t, 0, height * 0.5, 0);
      mkBar(t, t, width + t, 0, -height * 0.5, 0);
      mkBar(t, height, t, 0, 0, -width * 0.5);
      mkBar(t, height, t, 0, 0, width * 0.5);
    }
    frame.position.set(cx, cy, cz);
    if (G.scene) G.scene.add(frame);

    const e = {
      id: this._newId(), kind: 'glass', tag: 'glass',
      x: cx, y: y0, z: cz, yaw: 0, hp: 1, maxHp: 1, h: height,
      cx: cx, cy: cy, cz: cz, y0: y0, y1: y1, width: width, height: height,
      nx: nx, nz: nz, tx: tx, tz: tz,
      cracked: false, shattered: false, dead: false,
      mesh: mesh, frame: frame, colId: -1, colSpec: null,
    };
    e.colSpec = {
      x: cx, y: cy, z: cz,
      hx: alongX ? (x1 - x0) * 0.5 : 0.05,
      hy: height * 0.5,
      hz: alongX ? 0.05 : (z1 - z0) * 0.5,
      yaw: 0, mat: 'glass', see: false, tag: e.id,
    };
    e.colId = G.physics.addBox(e.colSpec);
    this._register(e);
  }

  _addProp(p) {
    const G = this.G;
    const spec = PROP_SPEC[p.model];
    if (!spec) return;
    if (p.model === 'p_generator') return; // handled by _addGenerator
    const x = p.x, z = p.z, yaw = p.yaw || 0;
    const y = (p.y !== undefined) ? p.y : this._groundY(x, z);
    const e = {
      id: this._newId(), kind: spec.kind, tag: p.tag || p.model, model: p.model,
      x: x, y: y, z: z, yaw: yaw, hp: spec.hp, maxHp: spec.hp, h: spec.h, hx: spec.hx, hz: spec.hz,
      breakable: !!spec.breakable, debris: spec.debris || 'concrete',
      dead: false, exploded: false, colId: -1, colSpec: null, mesh: null,
    };
    if (spec.kind === 'vehicle') {
      e.alarmCapable = (p.tag === 'wreck');
      e.alarm = false; e.alarmT = 0; e.alarmHandle = null; e.alarmLights = null; e.alarmNoiseT = 0;
      e.burning = false; e.fireHandle = null; e.fireAudio = null;
    }
    // Every wreck gets a muted real car colour unless the level pins one.
    const tint = (spec.kind === 'vehicle' && p.tint === undefined)
      ? carTint(e.id * 2654435761)
      : p.tint;
    e.mesh = this._mesh(p.model, { w: spec.hx * 2, h: spec.h, d: spec.hz * 2, tint: tint });
    e.mesh.position.set(x, y, z);
    e.mesh.rotation.y = yaw;
    let mat = 'concrete';
    if (spec.kind === 'vehicle') mat = 'metal';
    else if (spec.debris === 'wood') mat = 'wood';
    else if (spec.debris === 'dirt') mat = 'dirt';
    else if (spec.debris === 'metal') mat = 'metal';
    e.colSpec = { x: x, y: y + spec.h * 0.5, z: z, hx: spec.hx, hy: spec.h * 0.5, hz: spec.hz, yaw: yaw, mat: mat, tag: e.id };
    e.colId = G.physics.addBox(e.colSpec);
    if (p.model === 'p_guncase') {
      this.interactables.push({ x: x, y: y + 0.3, z: z, r: 1.8, label: 'Open gun case', hold: 0.6, fn: () => this._openGuncase(e), enabled: true, entity: e });
    }
    this._register(e);
  }

  // Breakable street furniture is drawn HERE (single owner) with a merged,
  // vertex-coloured geometry and a G.gfx.world material, so the intact prop is
  // one hideable mesh. city.js skips drawing + collider for these kinds.
  _makeBreakableMat() {
    const w = (this.G.gfx && this.G.gfx.world) || {};
    const src = w.metal || w.concrete || w.wood || null;
    let m;
    if (src && src.isMaterial) m = src.clone();
    else m = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.1 });
    m.vertexColors = true;
    m.side = THREE.DoubleSide;
    if ('metalness' in m) m.metalness = 0.12;
    if ('roughness' in m) m.roughness = 0.82;
    m.needsUpdate = true;
    return m;
  }

  _breakableMesh(acc, x, y, z, yaw) {
    const mesh = new THREE.Mesh(acc.build(), this.matBreakable);
    mesh.position.set(x, y, z);
    mesh.rotation.y = yaw;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (this.G.scene) this.G.scene.add(mesh);
    return mesh;
  }

  // Two A-frame legs, three weathered planks (0.18 m) with gaps, alternating
  // faded white / orange-red diagonal stripes, and a small warning lamp on top.
  _geoBarricade(acc, w, d, h) {
    const white = [0.80, 0.78, 0.72], orange = [0.70, 0.26, 0.10];
    const wood = [0.55, 0.48, 0.36], metal = [0.32, 0.33, 0.35], lamp = [0.95, 0.75, 0.15];
    const halfL = w * 0.5 - 0.12;
    for (let s = 0; s < 2; s++) {
      const sx = s === 0 ? -1 : 1;
      const x = sx * halfL;
      acc.beam([x, 0, d * 0.5], [x, h * 0.97, 0], 0.07, 0.05, wood);
      acc.beam([x, 0, -d * 0.5], [x, h * 0.97, 0], 0.07, 0.05, wood);
      acc.box(x, h * 0.97, 0, 0.06, 0.04, 0.06, metal);
      acc.box(x, 0.03, 0, 0.09, 0.03, d * 0.5 + 0.05, metal);
    }
    const plankH = 0.18, gap = 0.14, L = halfL * 2;
    const ys = [0.30, 0.30 + plankH + gap, 0.30 + 2 * (plankH + gap)];
    for (let p = 0; p < 3; p++) {
      const yc = ys[p];
      acc.box(0, yc, 0, L * 0.5, plankH * 0.5, 0.03, wood);
      const n = Math.max(4, Math.round(L / 0.34));
      const step = L / n, skew = plankH;
      for (let i = 0; i < n; i++) {
        const x0 = -L * 0.5 + i * step;
        const col = (i % 2 === 0) ? white : orange;
        const zf = 0.032, zb = -0.032, yb = yc - plankH * 0.5, yt = yc + plankH * 0.5;
        acc.quad([x0, yb, zf], [x0 + step, yb, zf], [x0 + step + skew, yt, zf], [x0 + skew, yt, zf], [0, 0, 1], col);
        acc.quad([x0 + skew, yt, zb], [x0 + step + skew, yt, zb], [x0 + step, yb, zb], [x0, yb, zb], [0, 0, -1], col);
      }
    }
    acc.beam([0, h * 0.97, 0], [0, h + 0.02, 0], 0.03, 0.03, metal);
    acc.box(0, h + 0.08, 0, 0.07, 0.06, 0.07, lamp);
  }

  _geoJersey(acc, w, d, h) {
    const c = [0.70, 0.68, 0.64], c2 = [0.66, 0.64, 0.60], stripe = [0.85, 0.70, 0.15];
    acc.box(0, h * 0.15, 0, w * 0.5, h * 0.15, d * 0.5, c);
    acc.box(0, h * 0.45, 0, w * 0.5, h * 0.15, d * 0.375, c2);
    acc.box(0, h * 0.78, 0, w * 0.5, h * 0.17, d * 0.225, c);
    acc.box(0, h * 0.55, d * 0.38, w * 0.45, 0.05, 0.01, stripe);
  }

  _geoHesco(acc, w, d, h) {
    const soil = [0.55, 0.49, 0.37], steel = [0.42, 0.42, 0.44];
    acc.box(0, h * 0.5, 0, w * 0.5 - 0.04, h * 0.5 - 0.04, d * 0.5 - 0.04, soil);
    for (let s = 0; s < 2; s++) {
      const sy = s === 0 ? 0.03 : h - 0.03;
      acc.box(0, sy, d * 0.5, w * 0.5, 0.03, 0.03, steel);
      acc.box(0, sy, -d * 0.5, w * 0.5, 0.03, 0.03, steel);
      acc.box(w * 0.5, sy, 0, 0.03, 0.03, d * 0.5, steel);
      acc.box(-w * 0.5, sy, 0, 0.03, 0.03, d * 0.5, steel);
    }
    for (let sx = 0; sx < 2; sx++) for (let sz = 0; sz < 2; sz++) {
      acc.box((sx ? 1 : -1) * w * 0.5, h * 0.5, (sz ? 1 : -1) * d * 0.5, 0.03, h * 0.5, 0.03, steel);
    }
  }

  _geoFence(acc, w, d, h) {
    const steel = [0.40, 0.40, 0.42], mesh = [0.30, 0.30, 0.32];
    const nPost = Math.max(2, Math.round(w / 2.5));
    for (let i = 0; i <= nPost; i++) {
      const lx = -w * 0.5 + i * w / nPost;
      acc.box(lx, h * 0.5, 0, 0.05, h * 0.5, 0.05, steel);
    }
    acc.box(0, h * 0.5, 0, w * 0.5, h * 0.5 - 0.1, 0.012, mesh);
    for (let i = 0; i < 3; i++) acc.box(0, h + 0.1 + i * 0.12, 0, w * 0.5, 0.015, 0.015, steel);
  }

  _addFurnitureBreakable(f) {
    const G = this.G;
    const x = f.x, z = f.z, yaw = f.yaw || 0;
    const y = this._groundY(x, z);
    const w = f.w || 1, d = f.d || 1, h = f.h || 1;
    const acc = new GeoAcc();
    if (f.kind === 'barricade') this._geoBarricade(acc, w, d, h);
    else if (f.kind === 'jersey') this._geoJersey(acc, w, d, h);
    else if (f.kind === 'hesco') this._geoHesco(acc, w, d, h);
    else this._geoFence(acc, w, d, h);
    const e = {
      id: this._newId(), kind: 'prop', tag: f.kind, model: null,
      x: x, y: y, z: z, yaw: yaw, hp: 60, maxHp: 60, h: h, hx: w * 0.5, hz: d * 0.5,
      breakable: true, debris: (f.kind === 'fence') ? 'metal' : 'concrete',
      dead: false, colId: -1, colSpec: null, mesh: null,
    };
    e.mesh = this._breakableMesh(acc, x, y, z, yaw);
    const mat = (f.kind === 'fence') ? 'metal' : 'concrete';
    e.colSpec = { x: x, y: y + h * 0.5, z: z, hx: w * 0.5, hy: h * 0.5, hz: d * 0.5, yaw: yaw, mat: mat, nav: true, tag: e.id };
    e.colId = G.physics.addBox(e.colSpec);
    this._register(e);
  }

  _addDoor(wall, op) {
    const G = this.G;
    const dx = wall.x1 - wall.x0, dz = wall.z1 - wall.z0;
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len, uz = dz / len;
    const a = op.a, b = op.b;
    const width = b - a;
    const y0 = op.y0, y1 = op.y1;
    const height = y1 - y0;
    const thick = wall.t || 0.3;
    const hx = wall.x0 + ux * a;
    const hz = wall.z0 + uz * a;
    const cx = wall.x0 + ux * (a + b) * 0.5;
    const cz = wall.z0 + uz * (a + b) * 0.5;
    const yaw = Math.atan2(-uz, ux);

    const geo = new THREE.BoxGeometry(width, height, thick);
    geo.translate(width * 0.5, height * 0.5, 0);
    const mesh = new THREE.Mesh(geo, this.matDoor);
    mesh.position.set(hx, y0, hz);
    mesh.rotation.y = yaw;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (G.scene) G.scene.add(mesh);

    const e = {
      id: this._newId(), kind: 'door', tag: 'door',
      x: cx, y: y0, z: cz, yaw: yaw, hx: width * 0.5, hy: height * 0.5, hz: thick * 0.5,
      h: height, hingeX: hx, hingeZ: hz, width: width, height: height, thick: thick,
      nx: uz, nz: -ux,
      angle: 0, angVel: 0, dead: false, colId: -1, colSpec: null, mesh: mesh,
    };
    // nav: false — a hinged door must never wall off a room in the nav grid.
    // The grid is baked once at boot from the collider set, and doors swing
    // open as actors approach, so marking it as an obstacle would permanently
    // seal the storeroom / wards / pharmacy / hospital / supermarket.
    e.colSpec = { x: cx, y: y0 + height * 0.5, z: cz, hx: width * 0.5, hy: height * 0.5, hz: thick * 0.5, yaw: yaw, mat: 'wood', tag: e.id, nav: false };
    e.colId = G.physics.addBox(e.colSpec);
    this._register(e);
  }

  _addGenerator() {
    const G = this.G;
    const g = G.level.generator || { x: -9, z: -19.5 };
    const x = g.x, z = g.z;
    const y = this._groundY(x, z);
    const e = {
      id: this._newId(), kind: 'generator', tag: 'generator',
      x: x, y: y, z: z, yaw: 0, hp: Infinity, maxHp: Infinity, h: 1.1, hx: 0.9, hz: 0.6,
      on: false, shakeT: 0, dead: false, colId: -1, colSpec: null, mesh: null, audio: null, beacon: null,
    };
    e.mesh = this._mesh('p_generator', { w: 1.8, h: 1.1, d: 1.2 });
    e.mesh.position.set(x, y, z);
    e.colSpec = { x: x, y: y + 0.55, z: z, hx: 0.9, hy: 0.55, hz: 0.6, yaw: 0, mat: 'metal', tag: e.id };
    e.colId = G.physics.addBox(e.colSpec);
    this.interactables.push({ x: x, y: y + 1, z: z, r: 2.4, label: 'Hold to start generator', hold: 3, fn: () => this._startGenerator(e), enabled: true, entity: e });
    this._register(e);
  }

  _addLadder(f) {
    const G = this.G;
    const x = f.x, z = f.z, yaw = f.yaw || 0;
    const y = this._groundY(x, z);
    const h = f.h || 4.5;
    const e = { id: this._newId(), kind: 'ladder', tag: 'ladder', x: x, y: y, z: z, yaw: yaw, h: h, dead: false, mesh: null };
    e.mesh = this._mesh(null, { w: 0.6, h: h, d: 0.3 });
    e.mesh.position.set(x, y, z);
    e.mesh.rotation.y = yaw;
    this.interactables.push({ x: x, y: y + 1, z: z, r: 1.8, label: 'Climb', hold: 0, fn: () => this._climbLadder(e), enabled: true, entity: e });
    this._register(e);
  }

  _addLightFixture(l, isLamp) {
    const G = this.G;
    const x = l.x, z = l.z;
    const y = isLamp ? 6.0 : l.y;
    const on = !!l.on && !l.broken;
    const e = {
      id: this._newId(), kind: 'light', tag: 'light',
      x: x, y: y, z: z, yaw: l.yaw || 0, hp: 5, maxHp: 5, h: 0.3,
      on: on, dead: false, handle: null, mesh: null, mat: null,
    };
    const mat = new THREE.MeshStandardMaterial({
      color: 0x222222, emissive: on ? (l.color || 0xffb066) : 0x000000,
      emissiveIntensity: on ? 2 : 0, roughness: 0.5,
    });
    const mesh = new THREE.Mesh(this.fixtureGeo, mat);
    mesh.position.set(x, y, z);
    if (G.scene) G.scene.add(mesh);
    e.mesh = mesh; e.mat = mat;
    if (on && G.gfx && G.gfx.lights) {
      e.handle = G.gfx.lights.add({
        x: x, y: y - 0.1, z: z,
        color: l.color || 0xffb066, intensity: l.intensity || 12, radius: l.radius || 14,
        flicker: l.flicker || 0, fog: (l.fog === undefined) ? 1 : l.fog,
      });
    }
    this._register(e);
  }

  // ---------------- update ----------------
  update(dt) {
    this._updateBarrels(dt);
    this._updateVehicles(dt);
    this._updateDoors(dt);
    this._updateGlass(dt);
    this._updateRigid(dt);
    this._updateGenerator(dt);
    this._updateLights(dt);
    this._updateInteract(dt);
    this._updateClimb(dt);
  }

  _updateBarrels(dt) {
    const G = this.G;
    for (let i = 0; i < this.ents.length; i++) {
      const e = this.ents[i];
      if (e.kind !== 'barrel' || e.dead || e.exploded) continue;
      if (e.burnT > 0) {
        e.burnT -= dt;
        if (e.fireHandle) e.fireHandle.size = 0.8 + 0.4 * Math.sin(G.time * 20 + e.id);
        if (e.burnT <= 0) this._detonateBarrel(e);
      }
    }
  }

  _updateVehicles(dt) {
    const G = this.G;
    for (let i = 0; i < this.ents.length; i++) {
      const e = this.ents[i];
      if (e.kind !== 'vehicle' || e.dead) continue;
      if (e.alarmT > 0) {
        e.alarmT -= dt;
        const on = ((G.time * 6) % 1) < 0.5;
        if (e.alarmLights) { e.alarmLights[0].on = on; e.alarmLights[1].on = !on; }
        e.alarmNoiseT -= dt;
        if (e.alarmNoiseT <= 0) { e.alarmNoiseT = 1.0; G.events.emit('noise', { x: e.x, z: e.z, r: 30 }); }
        if (e.alarmT <= 0) {
          if (e.alarmHandle) { e.alarmHandle.stop(); e.alarmHandle = null; }
          if (e.alarmLights) { for (let k = 0; k < e.alarmLights.length; k++) e.alarmLights[k].remove(); e.alarmLights = null; }
        }
      }
    }
  }

  _updateDoors(dt) {
    const G = this.G, p = G.player;
    for (let i = 0; i < this.ents.length; i++) {
      const e = this.ents[i];
      if (e.kind !== 'door' || e.dead) continue;
      let near = false, side = 0;
      const dx = p.pos.x - e.x, dz = p.pos.z - e.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < 2.2 * 2.2 && Math.abs(p.pos.y - e.y) < 2.0) {
        near = true;
        side = Math.sign(dx * e.nx + dz * e.nz) || 1;
      }
      if (!near && G.zombies && G.zombies.list) {
        for (let k = 0; k < G.zombies.list.length; k++) {
          const z = G.zombies.list[k];
          if (!z || z.state === 'dead' || !z.pos) continue;
          const zx = z.pos.x - e.x, zz = z.pos.z - e.z;
          if (zx * zx + zz * zz < 1.4 * 1.4) { near = true; side = Math.sign(zx * e.nx + zz * e.nz) || 1; break; }
        }
      }
      if (near) {
        e.angle = damp(e.angle, -side * 1.4, 5, dt);
        e.angVel = 0;
      } else {
        e.angVel += (-6.0 * e.angle - 3.0 * e.angVel) * dt;
        e.angle += e.angVel * dt;
      }
      e.angle = clamp(e.angle, -1.7, 1.7);
      if (Math.abs(e.angle) < 0.01 && Math.abs(e.angVel) < 0.05) { e.angle = 0; e.angVel = 0; }
      e.mesh.rotation.y = e.yaw + e.angle;
      if (Math.abs(e.angle) > 0.6 && e.colId >= 0) { G.physics.remove(e.colId); e.colId = -1; }
      else if (Math.abs(e.angle) <= 0.6 && e.colId < 0 && !this._doorBlocked(e)) { e.colId = G.physics.addBox(e.colSpec); }
    }
  }

  // True when the player, a zombie or a civilian is standing in the door's
  // swing / closing volume. The collider must stay removed in that case or
  // the door would spawn inside a body and trap (or shove) the actor.
  _doorBlocked(e) {
    const G = this.G;
    const p = G.player;
    if (p && p.pos && p.mode !== 'dead' && this._doorNear(e, p.pos.x, p.pos.z, p.pos.y)) return true;
    const zl = G.zombies && G.zombies.list;
    if (zl) {
      for (let k = 0; k < zl.length; k++) {
        const z = zl[k];
        if (!z || z.state === 'dead' || !z.pos) continue;
        if (this._doorNear(e, z.pos.x, z.pos.z, z.pos.y)) return true;
      }
    }
    const cl = G.civilians && (G.civilians.list || G.civilians.ents);
    if (cl) {
      for (let k = 0; k < cl.length; k++) {
        const c = cl[k];
        if (!c || c.dead || c.state === 'dead' || !c.pos) continue;
        if (this._doorNear(e, c.pos.x, c.pos.z, c.pos.y)) return true;
      }
    }
    return false;
  }

  _doorNear(e, x, z, y) {
    if (y !== undefined && Math.abs(y - e.y) > 2.0) return false;
    const dx = x - e.x, dz = z - e.z;
    const d2 = dx * dx + dz * dz;
    if (d2 > 0.9 * 0.9) return false;
    // distance to the door's centre line (the leaf plane), not just its origin
    const tx = dx * e.nx + dz * e.nz;
    const lx = dx - tx * e.nx, lz = dz - tx * e.nz;
    const along2 = lx * lx + lz * lz;
    const half = (e.hx || 0) + 0.45;
    return along2 <= half * half;
  }

  _updateGlass(dt) {
    const G = this.G, p = G.player;
    const speed = Math.hypot(p.vel.x, p.vel.z);
    for (let i = 0; i < this.ents.length; i++) {
      const e = this.ents[i];
      if (e.kind !== 'glass' || e.dead || !e.cracked) continue;
      if (p.mode !== 'dead' && speed > 4.0) {
        const dx = p.pos.x - e.cx, dz = p.pos.z - e.cz;
        const dist = Math.abs(dx * e.nx + dz * e.nz);
        const tx = dx * e.tx + dz * e.tz;
        if (dist < 0.7 && Math.abs(tx) < e.width * 0.5 && p.pos.y < e.y1 && p.pos.y + 1.6 > e.y0) {
          this._shatterGlass(e, dx, dz);
        }
      }
    }
  }

  _updateRigid(dt) {
    const G = this.G;
    for (let i = 0; i < this.ents.length; i++) {
      const e = this.ents[i];
      if (!e.rigid || e.sleep) continue;
      e.vel.y -= 9.81 * dt;
      e.pos.addScaledVector(e.vel, dt);
      const touched = G.physics.pushSphere(e.pos, e.r);
      if (touched) {
        const n = G.physics.n;
        const vn = e.vel.x * n.x + e.vel.y * n.y + e.vel.z * n.z;
        if (vn < 0) {
          const rest = 0.25;
          e.vel.x -= (1 + rest) * vn * n.x;
          e.vel.y -= (1 + rest) * vn * n.y;
          e.vel.z -= (1 + rest) * vn * n.z;
          e.vel.multiplyScalar(0.7);
          e.angVel.multiplyScalar(0.7);
        }
      }
      const al = e.angVel.length();
      if (al > 1e-4) {
        _q1.setFromAxisAngle(_v1.copy(e.angVel).normalize(), al * dt);
        e.quat.premultiply(_q1);
      }
      if (e.vel.lengthSq() < 0.02 && e.angVel.lengthSq() < 0.05) {
        e.sleepT = (e.sleepT || 0) + dt;
        if (e.sleepT > 0.6) { e.sleep = true; e.vel.set(0, 0, 0); e.angVel.set(0, 0, 0); }
      } else e.sleepT = 0;
      if (e.pivot) { e.pivot.position.copy(e.pos); e.pivot.quaternion.copy(e.quat); }
      e.x = e.pos.x; e.y = e.pos.y - (e.h || 0) * 0.5; e.z = e.pos.z;
    }
  }

  _updateGenerator(dt) {
    const G = this.G;
    for (let i = 0; i < this.ents.length; i++) {
      const e = this.ents[i];
      if (e.kind !== 'generator') continue;
      if (e.shakeT > 0) {
        e.shakeT -= dt;
        e.mesh.position.x = e.x + Math.sin(G.time * 60) * 0.02 * e.shakeT;
        e.mesh.position.y = e.y + Math.cos(G.time * 50) * 0.01 * e.shakeT;
      } else {
        e.mesh.position.x = e.x;
        e.mesh.position.y = e.y;
      }
    }
  }

  _updateLights(dt) {
    // flicker handled by gfx; nothing per-frame required here
  }

  _updateInteract(dt) {
    const G = this.G, p = G.player;
    if (!p || !p.pos) { this.nearest = null; this.prompt = null; return; }
    let best = null, bestD = Infinity;
    for (let i = 0; i < this.interactables.length; i++) {
      const it = this.interactables[i];
      if (it.enabled === false) continue;
      const dx = p.pos.x - it.x, dz = p.pos.z - it.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d < it.r && d < bestD) { bestD = d; best = it; }
    }
    this.nearest = best;
    this.prompt = best ? { label: best.label, x: best.x, y: best.y, z: best.z, hold: best.hold || 0 } : null;
    this._holdT = 0;
    this._holdTarget = null;
  }

  _updateClimb(dt) {
    if (!this._climb) return;
    const c = this._climb, p = this.G.player;
    c.t += dt;
    const k = clamp(c.t / c.dur, 0, 1);
    p.pos.x = c.x;
    p.pos.z = c.z + 0.35;
    p.pos.y = lerp(c.y0, c.y1, smoothstep(0, 1, k));
    p.vel.set(0, 0, 0);
    if (k >= 1) { p.mode = 'ground'; this._climb = null; }
  }

  // ---------------- interactions ----------------
  _startGenerator(e) {
    const G = this.G;
    if (e.on) return;
    e.on = true;
    e.shakeT = 1.2;
    e.audio = G.audio.play('generator', { x: e.x, y: e.y, z: e.z, vol: 0.7, loop: true });
    G.events.emit('message', { text: 'Generator online', sub: 'Evacuation beacon powered', time: 4 });
    G.events.emit('noise', { x: e.x, z: e.z, r: 40 });
    G.events.emit('generator', {});
    if (G.gfx && G.gfx.lights) {
      e.beacon = G.gfx.lights.add({ x: -16, y: 6, z: -40, color: 0x3388ff, intensity: 10, radius: 20, flicker: 0.2, fog: 1 });
    }
  }

  _climbLadder(e) {
    const G = this.G, p = G.player;
    this._climb = { e: e, t: 0, dur: 0.9, y0: p.pos.y, y1: e.y + e.h, x: e.x, z: e.z };
    p.mode = 'climb';
    G.audio.play('climb', { x: e.x, y: e.y, z: e.z, vol: 0.6 });
  }

  _openGuncase(e) {
    const G = this.G;
    if (e.opened) return;
    e.opened = true;
    if (G.pickups && typeof G.pickups.dropItem === 'function') {
      G.pickups.dropItem('ammo_rifle', e.x, e.y + 0.4, e.z, 60);
      G.pickups.dropItem('grenade', e.x + 0.4, e.y + 0.4, e.z, 1);
    }
    G.audio.play('pickup', { x: e.x, y: e.y, z: e.z, vol: 0.7 });
    G.events.emit('message', { text: 'Gun case', sub: 'Rifle ammo + grenade', time: 3 });
    e.mesh.rotation.x = -0.5;
  }

  // ---------------- damage ----------------
  isThin(tag) {
    if (typeof tag !== 'number') return false;
    const e = this.byId.get(tag);
    return !!e && e.kind === 'glass';
  }

  damage(tag, dmg, x, y, z, dx, dy, dz) {
    let e = null;
    if (typeof tag === 'number') e = this.byId.get(tag) || null;
    else if (typeof tag === 'string') {
      for (let i = 0; i < this.ents.length; i++) { if (this.ents[i].tag === tag) { e = this.ents[i]; break; } }
    }
    if (!e || e.dead || e.exploded) return;
    switch (e.kind) {
      case 'barrel': this._damageBarrel(e, dmg, x, y, z, dx, dy, dz); break;
      case 'crate': this._damageCrate(e, dmg, x, y, z, dx, dy, dz); break;
      case 'glass': this._damageGlass(e, dmg, x, y, z, dx, dy, dz); break;
      case 'vehicle': this._damageVehicle(e, dmg, x, y, z, dx, dy, dz); break;
      case 'prop': if (e.hp !== Infinity && e.breakable) this._damageProp(e, dmg, x, y, z, dx, dy, dz); break;
      case 'light': this._damageLight(e, dmg, x, y, z, dx, dy, dz); break;
      default: break;
    }
  }

  _damageBarrel(e, dmg, x, y, z, dx, dy, dz) {
    const G = this.G;
    e.hp -= dmg;
    if (e.hp <= 0 && e.burnT < 0) {
      e.burnT = 1.2;
      if (G.fx && typeof G.fx.fire === 'function') e.fireHandle = G.fx.fire({ x: e.x, y: e.y + 0.5, z: e.z, size: 0.8 });
      G.audio.play('fire', { x: e.x, y: e.y, z: e.z, vol: 0.5 });
      G.events.emit('noise', { x: e.x, z: e.z, r: 20 });
    }
  }

  _detonateBarrel(e) {
    const G = this.G;
    e.exploded = true;
    e.hp = 0;
    if (e.fireHandle) { e.fireHandle.remove(); e.fireHandle = null; }
    if (e.colId >= 0) { G.physics.remove(e.colId); e.colId = -1; }
    if (e.mesh) e.mesh.material = this.matBurnt;
    this._launchRigid(e, _v1.set(G.rng.range(-2, 2), G.rng.range(3, 6), G.rng.range(-2, 2)));
    this._detonate(e.x, e.y + 0.5, e.z, 6.5, 260);
    for (let i = 0; i < this.ents.length; i++) {
      const o = this.ents[i];
      if (o.kind === 'barrel' && !o.dead && !o.exploded && o.burnT <= 0) {
        const d = Math.hypot(o.x - e.x, o.z - e.z);
        if (d < 6.5) o.burnT = G.rng.range(0.15, 0.35);
      }
    }
  }

  _damageCrate(e, dmg, x, y, z, dx, dy, dz) {
    const G = this.G;
    if (this._exploding) {
      this._launchRigid(e, _v1.set(dx * 6, 4 + G.rng.range(0, 3), dz * 6));
      return;
    }
    e.hp -= dmg;
    if (e.hp <= 0) {
      e.dead = true;
      if (e.colId >= 0) { G.physics.remove(e.colId); e.colId = -1; }
      if (e.mesh) e.mesh.visible = false;
      G.fx.debris('wood', e.x, e.y + 0.5, e.z, 6, 3);
      G.audio.play('wood_break', { x: e.x, y: e.y, z: e.z, vol: 0.7, rate: 0.95 + G.rngFx.range(-0.05, 0.05) });
      G.events.emit('noise', { x: e.x, z: e.z, r: 14 });
      if (G.rng.chance(0.35) && G.pickups && typeof G.pickups.dropItem === 'function') {
        G.pickups.dropItem('ammo_rifle', e.x, e.y + 0.3, e.z, 20);
      }
    }
  }

  _damageGlass(e, dmg, x, y, z, dx, dy, dz) {
    const G = this.G;
    if (e.shattered) return;
    if (!e.cracked) {
      e.cracked = true;
      e.mesh.material = this.matGlassCracked;
      G.fx.impact('glass', x, y, z, -dx, -dy, -dz);
      G.audio.play('impact_glass', { x: x, y: y, z: z, vol: 0.5, rate: 0.95 + G.rngFx.range(-0.05, 0.05) });
    } else {
      this._shatterGlass(e, dx, dz);
    }
  }

  _shatterGlass(e, dx, dz) {
    const G = this.G;
    if (e.shattered) return;
    e.shattered = true;
    e.dead = true;
    if (e.colId >= 0) { G.physics.remove(e.colId); e.colId = -1; }
    if (e.mesh) e.mesh.visible = false;
    if (e.frame) e.frame.visible = false;
    const cy = (e.y0 + e.y1) * 0.5;
    G.fx.glass(e.cx, cy, e.cz, e.nx, e.nz, e.width, e.y1 - e.y0, dx, 0, dz);
    G.audio.play('glass_break', { x: e.cx, y: cy, z: e.cz, vol: 0.8, rate: 0.95 + G.rngFx.range(-0.05, 0.05) });
    G.events.emit('noise', { x: e.cx, z: e.cz, r: 18 });
  }

  _damageProp(e, dmg, x, y, z, dx, dy, dz) {
    const G = this.G;
    e.hp -= dmg;
    if (e.hp <= 0) {
      e.dead = true;
      if (e.colId >= 0) { G.physics.remove(e.colId); e.colId = -1; }
      if (e.mesh) e.mesh.visible = false;
      G.fx.debris(e.debris, e.x, e.y + e.h * 0.5, e.z, 6, 3);
      G.audio.play(e.debris === 'metal' ? 'impact_metal' : 'wood_break', { x: e.x, y: e.y, z: e.z, vol: 0.7, rate: 0.95 + G.rngFx.range(-0.05, 0.05) });
      G.events.emit('noise', { x: e.x, z: e.z, r: 16 });
    }
  }

  // A wreck only screams once in a while: an endless siren per car would stack
  // three or four of them on top of each other and bury the whole mix.
  _startAlarm(e) {
    const G = this.G;
    const now = G.time || 0;
    if (this._lastAlarmT !== undefined && now - this._lastAlarmT < 9) return;
    this._lastAlarmT = now;
    e.alarmHandle = G.audio.play('siren_far', { x: e.x, y: e.y + 1, z: e.z, vol: 0.20, loop: false });
  }

  _damageVehicle(e, dmg, x, y, z, dx, dy, dz) {
    const G = this.G;
    e.hp -= dmg;
    if (e.alarmCapable && !e.alarm) {
      e.alarm = true;
      e.alarmT = 12;
      e.alarmNoiseT = 0;
      if (G.gfx && G.gfx.lights) {
        e.alarmLights = [
          G.gfx.lights.add({ x: e.x - 0.8, y: e.y + 1.2, z: e.z, color: 0xff2222, intensity: 6, radius: 8 }),
          G.gfx.lights.add({ x: e.x + 0.8, y: e.y + 1.2, z: e.z, color: 0x2244ff, intensity: 6, radius: 8 }),
        ];
      }
      G.events.emit('noise', { x: e.x, z: e.z, r: 30 });
    }
    if (!e.burning && e.hp < e.maxHp * 0.4) {
      e.burning = true;
      if (G.fx && typeof G.fx.fire === 'function') e.fireHandle = G.fx.fire({ x: e.x, y: e.y + 0.6, z: e.z, size: 1.6 });
      e.fireAudio = G.audio.play('fire', { x: e.x, y: e.y, z: e.z, vol: 0.5, loop: true });
    }
    if (!e.exploded && e.hp <= 0) {
      e.exploded = true;
      if (e.fireAudio) { e.fireAudio.stop(); e.fireAudio = null; }
      this._startAlarm(e);
      this._detonate(e.x, e.y + 0.8, e.z, 5, 150);
    }
  }

  _damageLight(e, dmg, x, y, z, dx, dy, dz) {
    const G = this.G;
    e.hp -= dmg;
    if (e.hp <= 0 && !e.dead) {
      e.dead = true;
      e.on = false;
      if (e.handle) { e.handle.on = false; }
      if (e.mat) e.mat.emissive.setHex(0x000000);
      if (e.mesh) e.mesh.visible = false;
      G.fx.debris('glass', e.x, e.y, e.z, 4, 2);
      G.audio.play('glass_break', { x: e.x, y: e.y, z: e.z, vol: 0.5, rate: 0.9 + G.rngFx.range(-0.05, 0.05) });
      G.events.emit('noise', { x: e.x, z: e.z, r: 12 });
    }
  }

  // ---------------- explosions ----------------
  explode(x, y, z, r, dmg) {
    this._exploding = true;
    for (let i = 0; i < this.ents.length; i++) {
      const e = this.ents[i];
      if (e.dead || e.exploded) continue;
      const ex = e.x, ey = e.y + (e.h || 0) * 0.5, ez = e.z;
      const dx = ex - x, dy = ey - y, dz = ez - z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d > r) continue;
      const f = 1 - (d / r) * 0.7;
      const inv = d > 1e-4 ? 1 / d : 0;
      this.damage(e.id, dmg * f, x, y, z, dx * inv, dy * inv, dz * inv);
    }
    this._exploding = false;
  }

  _detonate(x, y, z, r, dmg) {
    const G = this.G;
    G.fx.explosion(x, y, z, r * 0.5);
    G.audio.play('explosion', { x: x, y: y, z: z, vol: 1, rate: 0.95 + G.rngFx.range(-0.05, 0.05) });
    G.events.emit('explosion', { x: x, y: y, z: z, r: r });
    if (G.zombies) G.zombies.explode(x, y, z, r, dmg);
    if (G.boss && G.boss.active && G.boss.pos) {
      const d = Math.hypot(G.boss.pos.x - x, G.boss.pos.y - y, G.boss.pos.z - z);
      if (d < r) {
        const f = 1 - (d / r) * 0.6;
        _v2.set(0, 1, 0);
        G.boss.hit(dmg * f, 'body', _v2, x, y, z);
      }
    }
    const p = G.player;
    if (p && p.mode !== 'dead') {
      p.eye(_v2);
      const d = Math.hypot(_v2.x - x, _v2.y - y, _v2.z - z);
      if (d < r) p.damage(dmg * (1 - (d / r) * 0.7) * 0.6, x, z, 'explosion');
    }
    this.explode(x, y, z, r, dmg);
    if (G.camCtl && typeof G.camCtl.kick === 'function') G.camCtl.kick(0.03, 0);
  }

  // ---------------- rigid bodies ----------------
  _launchRigid(e, impulse) {
    const G = this.G;
    if (e.rigid) return;
    e.rigid = true;
    e.sleep = false;
    e.sleepT = 0;
    if (e.colId >= 0) { G.physics.remove(e.colId); e.colId = -1; }
    e.pos = new THREE.Vector3(e.x, e.y + (e.h || 0) * 0.5, e.z);
    e.vel = new THREE.Vector3(impulse.x, impulse.y, impulse.z);
    e.quat = new THREE.Quaternion().setFromEuler(_e1.set(0, e.yaw || 0, 0));
    e.angVel = new THREE.Vector3(G.rng.range(-6, 6), G.rng.range(-6, 6), G.rng.range(-6, 6));
    e.r = (e.kind === 'barrel') ? 0.3 : 0.5;
    const pivot = new THREE.Object3D();
    pivot.position.copy(e.pos);
    if (G.scene) G.scene.add(pivot);
    if (e.mesh) {
      if (G.scene) G.scene.remove(e.mesh);
      e.mesh.position.set(0, -(e.h || 0) * 0.5, 0);
      e.mesh.rotation.set(0, 0, 0);
      pivot.add(e.mesh);
    }
    e.pivot = pivot;
  }

  // ---------------- checkpoint ----------------
  snapshot() {
    const ents = [];
    for (let i = 0; i < this.ents.length; i++) {
      const e = this.ents[i];
      const a = {
        id: e.id, kind: e.kind, hp: e.hp, dead: !!e.dead, exploded: !!e.exploded,
        cracked: !!e.cracked, shattered: !!e.shattered, on: !!e.on, opened: !!e.opened,
        burnT: e.burnT || 0, alarmT: e.alarmT || 0, angle: e.angle || 0, angVel: e.angVel || 0,
        x: e.x, y: e.y, z: e.z, yaw: e.yaw || 0,
        rigid: null,
      };
      if (e.rigid) {
        a.rigid = {
          px: e.pos.x, py: e.pos.y, pz: e.pos.z,
          vx: e.vel.x, vy: e.vel.y, vz: e.vel.z,
          qx: e.quat.x, qy: e.quat.y, qz: e.quat.z, qw: e.quat.w,
          sleep: !!e.sleep,
        };
      }
      ents.push(a);
    }
    return { ents: ents, nextId: this.nextId };
  }

  restore(s) {
    if (!s) return;
    const G = this.G;
    this._lastAlarmT = -Infinity;
    for (let i = 0; i < s.ents.length; i++) {
      const a = s.ents[i];
      const e = this.byId.get(a.id);
      if (!e) continue;
      e.hp = a.hp; e.dead = !!a.dead; e.exploded = !!a.exploded;
      e.cracked = !!a.cracked; e.shattered = !!a.shattered; e.on = !!a.on; e.opened = !!a.opened;
      e.burnT = a.burnT || 0; e.alarmT = a.alarmT || 0; e.angle = a.angle || 0; e.angVel = a.angVel || 0;
      e.x = a.x; e.y = a.y; e.z = a.z; e.yaw = a.yaw || 0;
      if (e.kind === 'glass') e.mesh.material = e.cracked ? this.matGlassCracked : this.matGlass;
      if (e.mesh) {
        e.mesh.visible = !(e.dead || e.shattered);
        if (!e.rigid) { e.mesh.position.set(e.x, e.y, e.z); e.mesh.rotation.set(0, e.yaw, 0); }
      }
      if (e.frame) e.frame.visible = !e.shattered;
      if (e.kind === 'door') e.mesh.rotation.y = e.yaw + e.angle;
      if (e.colId >= 0 && (e.dead || e.shattered)) { G.physics.remove(e.colId); e.colId = -1; }
      if (e.colId < 0 && !e.dead && !e.shattered && e.colSpec && e.kind !== 'door') e.colId = G.physics.addBox(e.colSpec);
      if (e.kind === 'door' && e.colId < 0 && Math.abs(e.angle) <= 0.6 && e.colSpec) e.colId = G.physics.addBox(e.colSpec);
      if (e.kind === 'light') {
        if (e.handle) e.handle.on = e.on && !e.dead;
        if (e.mat) e.mat.emissive.setHex(e.on && !e.dead ? (e.mat.emissive.getHex() || 0xffcc88) : 0x000000);
      }
      if (a.rigid) {
        if (!e.rigid) this._launchRigid(e, _v1.set(0, 0, 0));
        e.pos.set(a.rigid.px, a.rigid.py, a.rigid.pz);
        e.vel.set(a.rigid.vx, a.rigid.vy, a.rigid.vz);
        e.quat.set(a.rigid.qx, a.rigid.qy, a.rigid.qz, a.rigid.qw);
        e.sleep = !!a.rigid.sleep;
        if (e.pivot) { e.pivot.position.copy(e.pos); e.pivot.quaternion.copy(e.quat); }
      } else if (e.rigid) {
        e.sleep = true;
        if (e.pivot) { e.pivot.position.set(e.x, e.y + (e.h || 0) * 0.5, e.z); }
      }
    }
    this.nextId = s.nextId || this.nextId;
    this._climb = null;
    this._holdT = 0;
    this._holdTarget = null;
  }

  dispose() {
    for (let i = 0; i < this.ents.length; i++) {
      const e = this.ents[i];
      if (e.fireHandle) e.fireHandle.remove();
      if (e.alarmHandle) e.alarmHandle.stop();
      if (e.audio) e.audio.stop();
    }
  }
}
