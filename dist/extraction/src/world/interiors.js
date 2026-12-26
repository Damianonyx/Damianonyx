import * as THREE from 'three';
import { LEVEL } from './layout.js';

/* ============================================================================
   LAST EXTRACTION — interiors
   ----------------------------------------------------------------------------
   Builds every indoor surface from LEVEL.walls / ceilings / floors and the
   indoor furniture kinds: walls with thickness and openings cut correctly,
   door frames, skirting, hospital wall tiles + stripe, suspended ceiling grid
   with ducts and fallen tiles, fluorescent fittings, shopfront mullions,
   fascia, the hospital canopy + EMERGENCY sign, a half-down roller shutter,
   and real constructed furniture (gondolas with products, freezers, checkouts,
   hospital reception / wards / theatre, pharmacy).  Colliders are added for
   every wall piece and furniture item.  Glass is merged into one mesh.
   No Math.random / Date / timers: a fixed local LCG drives all scatter.
   ========================================================================== */

const PI = Math.PI;
const TAU = PI * 2;
const UP = new THREE.Vector3(0, 1, 0);

function lcg (seed) {
    let s = seed >>> 0;
    return function () {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

const PHYS = {
    plaster: 'concrete', wall_tile: 'tile', concrete: 'concrete', glass: 'glass',
    metal: 'metal', wood: 'wood', fabric: 'fabric', dirt: 'dirt', tile: 'tile',
    stone: 'concrete', brick_red: 'concrete', brick_brown: 'concrete'
};

const PALETTE = [
    [0.85, 0.82, 0.74], [0.78, 0.30, 0.24], [0.24, 0.42, 0.72], [0.92, 0.78, 0.20],
    [0.30, 0.62, 0.36], [0.88, 0.88, 0.86], [0.55, 0.36, 0.20], [0.40, 0.30, 0.55],
    [0.95, 0.55, 0.20], [0.20, 0.55, 0.60], [0.70, 0.20, 0.35], [0.50, 0.50, 0.52]
];

/* ------------------------------------------------------------- merging ---- */
function mergeGeos (geos) {
    let total = 0;
    const parts = [];
    for (let i = 0; i < geos.length; i++) {
        const g = geos[i];
        const ng = g.index ? g.toNonIndexed() : g;
        parts.push(ng);
        total += ng.attributes.position.count;
    }
    const pos = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    const uv = new Float32Array(total * 2);
    let o = 0;
    for (let i = 0; i < parts.length; i++) {
        const g = parts[i];
        pos.set(g.attributes.position.array, o * 3);
        if (g.attributes.normal) nor.set(g.attributes.normal.array, o * 3);
        if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
        o += g.attributes.position.count;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    return out;
}

class GeoCollector {
    constructor (material) { this.material = material; this.geos = []; }
    addBox (cx, cy, cz, hx, hy, hz, yaw) {
        const g = new THREE.BoxGeometry(1, 1, 1);
        const m = new THREE.Matrix4();
        const q = new THREE.Quaternion().setFromAxisAngle(UP, yaw || 0);
        m.compose(new THREE.Vector3(cx, cy, cz), q, new THREE.Vector3(hx * 2, hy * 2, hz * 2));
        g.applyMatrix4(m);
        this.geos.push(g);
    }
    build (parent) {
        if (!this.geos.length) return null;
        const merged = mergeGeos(this.geos);
        for (let i = 0; i < this.geos.length; i++) this.geos[i].dispose();
        this.geos.length = 0;
        const mesh = new THREE.Mesh(merged, this.material);
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        parent.add(mesh);
        return mesh;
    }
}

/* ------------------------------------------------------------- helpers ---- */
function lw (cx, cz, yaw, lx, lz) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    return [cx + lx * c + lz * s, cz - lx * s + lz * c];
}

function lbox (batch, layer, cx, cz, yaw, lx, ly, lz, hx, hy, hz, opts) {
    const p = lw(cx, cz, yaw, lx, lz);
    const o = Object.assign({ yaw: yaw }, opts || {});
    batch.box(layer, p[0], ly, p[1], hx, hy, hz, o);
}

function lcol (G, cx, cz, yaw, lx, ly, lz, hx, hy, hz, mat, climb, see) {
    const p = lw(cx, cz, yaw, lx, lz);
    G.physics.addBox({
        x: p[0], y: ly, z: p[1], hx: hx, hy: hy, hz: hz, yaw: yaw,
        mat: mat, climb: !!climb, see: see !== false, nav: true
    });
}

function groundY (G, x, z) {
    if (G.level && G.level.groundY) return G.level.groundY(x, z);
    return LEVEL.groundY(x, z);
}

/* ============================================================ buildInteriors */
export function buildInteriors (G, batch, group) {
    const rng = lcg(0x51ee7);
    const glass = new GeoCollector(G.gfx.world.glass);
    const ctx = {
        G: G, batch: batch, group: group, glass: glass, rng: rng,
        emissive: function (cx, cy, cz, hx, hy, hz, color, strength) {
            const g = new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2);
            const m = G.gfx.world.lampGlow(color, strength);
            const mesh = new THREE.Mesh(g, m);
            mesh.position.set(cx, cy, cz);
            group.add(mesh);
            return mesh;
        }
    };

    /* walls */
    for (let i = 0; i < LEVEL.walls.length; i++) buildWall(ctx, LEVEL.walls[i]);

    /* ceilings */
    for (let i = 0; i < LEVEL.ceilings.length; i++) buildCeiling(ctx, LEVEL.ceilings[i]);

    /* floors */
    for (let i = 0; i < LEVEL.floors.length; i++) {
        const f = LEVEL.floors[i];
        if (f.y > 1) continue;
        const y = f.y + 0.004;
        const layer = f.mat === 'tile' ? 'floor_vinyl' : 'concrete';
        batch.quad(layer,
            [f.x0, y, f.z1], [f.x1, y, f.z1], [f.x1, y, f.z0], [f.x0, y, f.z0],
            { color: [1, 1, 1], n: [0, 1, 0] });
    }

    /* furniture */
    for (let i = 0; i < LEVEL.furniture.length; i++) buildFurniture(ctx, LEVEL.furniture[i]);

    /* exterior glass panes */
    for (let i = 0; i < LEVEL.panes.length; i++) buildPane(ctx, LEVEL.panes[i]);

    /* shopfront dressing, canopy, shutter */
    buildShopfront(ctx);

    /* fluorescent fittings where LEVEL.lights is indoors */
    for (let i = 0; i < LEVEL.lights.length; i++) {
        const L = LEVEL.lights[i];
        if (isIndoor(L.x, L.y, L.z)) addFluorescent(ctx, L);
    }

    glass.build(group);
    return { glass: glass };
}

function isIndoor (x, y, z) {
    for (let i = 0; i < LEVEL.interiors.length; i++) {
        const r = LEVEL.interiors[i];
        if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1 && y >= r.y0 && y <= r.y1 + 0.5) return true;
    }
    return false;
}

/* ---------------------------------------------------------------- walls ---- */
function buildWall (ctx, w) {
    const G = ctx.G, batch = ctx.batch;
    const dx = w.x1 - w.x0, dz = w.z1 - w.z0;
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len, uz = dz / len;
    const yaw = Math.atan2(-uz, ux);
    const t = w.t || 0.3;
    const y0 = w.y0 || 0, y1 = w.y1 || 3;
    const ops = (w.openings || []).slice().sort(function (a, b) { return a.a - b.a; });

    let s = 0;
    const segs = [];
    for (let i = 0; i < ops.length; i++) {
        const o = ops[i];
        if (o.a > s + 0.001) segs.push({ a: s, b: o.a, open: null });
        segs.push({ a: o.a, b: o.b, open: o });
        s = Math.max(s, o.b);
    }
    if (s < len - 0.001) segs.push({ a: s, b: len, open: null });

    let hasGlass = false;
    for (let i = 0; i < segs.length; i++) {
        const seg = segs[i];
        const slen = seg.b - seg.a;
        if (slen <= 0.001) continue;
        const smid = (seg.a + seg.b) * 0.5;
        const cx = w.x0 + ux * smid, cz = w.z0 + uz * smid;
        if (!seg.open) {
            wallPiece(ctx, w, cx, cz, yaw, slen, y0, y1);
            /* skirting */
            batch.box('plaster', cx, y0 + 0.05, cz, slen / 2, 0.05, t / 2 + 0.012,
                { yaw: yaw, color: [0.32, 0.30, 0.28] });
        } else {
            const o = seg.open;
            if (o.y0 > y0 + 0.001) wallPiece(ctx, w, cx, cz, yaw, slen, y0, o.y0);
            if (o.y1 < y1 - 0.001) wallPiece(ctx, w, cx, cz, yaw, slen, o.y1, y1);
            if (o.kind === 'glass') { hasGlass = true; addGlassOpening(ctx, w, cx, cz, yaw, slen, o); }
            else if (o.kind === 'door' || o.kind === 'double' || o.kind === 'gap') addDoorFrame(ctx, w, cx, cz, yaw, slen, o);
            else if (o.kind === 'broken') addBroken(ctx, w, cx, cz, yaw, slen, o);
        }
    }

    /* fascia band above shopfronts */
    if (hasGlass && y1 >= 4.0) {
        const cx = (w.x0 + w.x1) * 0.5, cz = (w.z0 + w.z1) * 0.5;
        batch.box('metal_paint', cx, 4.35, cz, len / 2, 0.22, t / 2 + 0.07,
            { yaw: yaw, color: [0.10, 0.10, 0.12] });
        batch.box('metal_paint', cx, 4.12, cz, len / 2, 0.03, t / 2 + 0.09,
            { yaw: yaw, color: [0.55, 0.55, 0.58] });
    }
}

function wallPiece (ctx, w, cx, cz, yaw, slen, ya, yb) {
    const G = ctx.G, batch = ctx.batch;
    const t = w.t || 0.3;
    const hx = slen / 2, hz = t / 2;
    if (w.mat === 'wall_tile') {
        const split = 1.5;
        if (ya < split) {
            const y1 = Math.min(yb, split);
            if (y1 > ya + 0.001) batch.box('wall_tile', cx, (ya + y1) / 2, cz, hx, (y1 - ya) / 2, hz, { yaw: yaw, color: [1, 1, 1] });
        }
        if (yb > split) {
            const y0 = Math.max(ya, split);
            if (yb > y0 + 0.001) batch.box('plaster', cx, (y0 + yb) / 2, cz, hx, (yb - y0) / 2, hz, { yaw: yaw, color: [0.92, 0.92, 0.90] });
        }
        if (ya < 1.32 && yb > 1.20) {
            batch.box('wall_tile', cx, 1.26, cz, hx, 0.06, hz + 0.016, { yaw: yaw, color: [0.12, 0.42, 0.48] });
        }
    } else {
        const layer = w.mat === 'concrete' ? 'concrete' : (w.mat === 'stone' ? 'stone' : 'plaster');
        batch.box(layer, cx, (ya + yb) / 2, cz, hx, (yb - ya) / 2, hz, { yaw: yaw, color: [1, 1, 1] });
    }
    G.physics.addBox({
        x: cx, y: (ya + yb) / 2, z: cz, hx: hx, hy: (yb - ya) / 2, hz: hz, yaw: yaw,
        mat: PHYS[w.mat] || 'concrete', see: true, nav: true
    });
}

function addGlassOpening (ctx, w, cx, cz, yaw, slen, o) {
    const G = ctx.G, batch = ctx.batch;
    const t = w.t || 0.3;
    const cy = (o.y0 + o.y1) / 2, hy = (o.y1 - o.y0) / 2;
    ctx.glass.addBox(cx, cy, cz, slen / 2, hy, 0.02, yaw);
    /* aluminium mullions */
    const ux = Math.cos(yaw), uz = -Math.sin(yaw);
    for (let k = -1; k <= 1; k++) {
        const ds = k * slen / 2;
        const mx = cx + ux * ds, mz = cz + uz * ds;
        batch.box('metal_paint', mx, cy, mz, 0.035, hy, t / 2 + 0.02, { yaw: yaw, color: [0.62, 0.63, 0.66] });
    }
    batch.box('metal_paint', cx, o.y1 - 0.04, cz, slen / 2, 0.04, t / 2 + 0.02, { yaw: yaw, color: [0.62, 0.63, 0.66] });
    batch.box('metal_paint', cx, o.y0 + 0.04, cz, slen / 2, 0.04, t / 2 + 0.02, { yaw: yaw, color: [0.50, 0.51, 0.54] });
    G.physics.addBox({ x: cx, y: cy, z: cz, hx: slen / 2, hy: hy, hz: t / 2, yaw: yaw, mat: 'glass', see: false, nav: true });
}

function addDoorFrame (ctx, w, cx, cz, yaw, slen, o) {
    const batch = ctx.batch;
    const t = w.t || 0.3;
    const ux = Math.cos(yaw), uz = -Math.sin(yaw);
    const h = o.y1 - o.y0;
    const cy = (o.y0 + o.y1) / 2;
    for (let k = -1; k <= 1; k += 2) {
        const ds = k * slen / 2;
        const mx = cx + ux * ds, mz = cz + uz * ds;
        batch.box('metal_paint', mx, cy, mz, 0.05, h / 2, t / 2 + 0.03, { yaw: yaw, color: [0.30, 0.28, 0.26] });
    }
    batch.box('metal_paint', cx, o.y1 - 0.05, cz, slen / 2, 0.05, t / 2 + 0.03, { yaw: yaw, color: [0.30, 0.28, 0.26] });
    batch.box('metal_paint', cx, o.y0 + 0.015, cz, slen / 2, 0.015, t / 2 + 0.02, { yaw: yaw, color: [0.40, 0.38, 0.36] });
    if (o.kind === 'double') {
        /* two open glass leaves */
        const leafW = slen * 0.45;
        for (let k = -1; k <= 1; k += 2) {
            const ds = k * (slen / 2 - leafW / 2);
            const mx = cx + ux * ds, mz = cz + uz * ds;
            ctx.glass.addBox(mx, cy, mz, leafW / 2, h / 2 - 0.05, 0.02, yaw + k * 1.1);
        }
    }
}

function addBroken (ctx, w, cx, cz, yaw, slen, o) {
    const batch = ctx.batch;
    const t = w.t || 0.3;
    const ux = Math.cos(yaw), uz = -Math.sin(yaw);
    const rng = ctx.rng;
    /* jagged plaster lips */
    for (let i = 0; i < 7; i++) {
        const ds = (rng() - 0.5) * slen;
        const mx = cx + ux * ds, mz = cz + uz * ds;
        const yy = o.y0 + rng() * (o.y1 - o.y0);
        batch.box('plaster', mx, yy, mz, 0.06 + rng() * 0.1, 0.05 + rng() * 0.1, t / 2 + 0.02,
            { yaw: yaw, color: [0.80, 0.78, 0.74] });
    }
    /* rubble at the sill */
    for (let i = 0; i < 6; i++) {
        const ds = (rng() - 0.5) * slen;
        const mx = cx + ux * ds, mz = cz + uz * ds;
        batch.box('rubble', mx, 0.06 + rng() * 0.1, mz, 0.10 + rng() * 0.12, 0.06, 0.10 + rng() * 0.1,
            { yaw: rng() * TAU, color: [0.7, 0.68, 0.64] });
    }
}

/* ------------------------------------------------------------- ceilings ---- */
function buildCeiling (ctx, c) {
    const batch = ctx.batch;
    const panel = 2.4;
    const nx = Math.max(1, Math.round((c.x1 - c.x0) / panel));
    const nz = Math.max(1, Math.round((c.z1 - c.z0) / panel));
    const sx = (c.x1 - c.x0) / nx, sz = (c.z1 - c.z0) / nz;
    for (let i = 0; i < nx; i++) {
        for (let j = 0; j < nz; j++) {
            const cx = c.x0 + (i + 0.5) * sx;
            const cz = c.z0 + (j + 0.5) * sz;
            let hole = false;
            for (let k = 0; k < c.broken.length; k++) {
                const b = c.broken[k];
                if (Math.hypot(cx - b.x, cz - b.z) < b.r) { hole = true; break; }
            }
            if (hole) {
                /* fallen tiles on the floor */
                for (let k = 0; k < 2; k++) {
                    const fx = cx + (ctx.rng() - 0.5) * 1.6;
                    const fz = cz + (ctx.rng() - 0.5) * 1.6;
                    const gy = groundY(ctx.G, fx, fz);
                    batch.box('ceiling_tile', fx, gy + 0.03, fz, 0.5, 0.03, 0.5,
                        { yaw: ctx.rng() * TAU, color: [0.75, 0.72, 0.66] });
                }
                continue;
            }
            batch.box('ceiling_tile', cx, c.y, cz, sx / 2 - 0.01, 0.03, sz / 2 - 0.01, { color: [1, 1, 1] });
            /* T-bar edges */
            batch.box('metal_paint', cx, c.y - 0.045, c.z0 + j * sz, sx / 2, 0.02, 0.02, { color: [0.55, 0.55, 0.58] });
            batch.box('metal_paint', c.x0 + i * sx, c.y - 0.045, cz, 0.02, 0.02, sz / 2, { color: [0.55, 0.55, 0.58] });
        }
    }
    /* ducts */
    const zmid = (c.z0 + c.z1) / 2;
    batch.cyl('metal_paint', [c.x0 + 1, c.y + 0.45, c.z0 + (c.z1 - c.z0) * 0.3],
        [c.x1 - 1, c.y + 0.45, c.z0 + (c.z1 - c.z0) * 0.3], 0.34, 0.34, 10, { color: [0.52, 0.53, 0.55] });
    batch.cyl('metal_paint', [c.x0 + 1, c.y + 0.45, c.z0 + (c.z1 - c.z0) * 0.7],
        [c.x1 - 1, c.y + 0.45, c.z0 + (c.z1 - c.z0) * 0.7], 0.28, 0.28, 10, { color: [0.48, 0.49, 0.51] });
    /* pipes */
    batch.cyl('metal_paint', [c.x0 + 0.5, c.y + 0.25, zmid], [c.x1 - 0.5, c.y + 0.25, zmid], 0.06, 0.06, 6, { color: [0.35, 0.30, 0.26] });
    batch.cyl('metal_paint', [c.x0 + 0.5, c.y + 0.25, zmid + 0.4], [c.x1 - 0.5, c.y + 0.25, zmid + 0.4], 0.04, 0.04, 6, { color: [0.30, 0.32, 0.34] });
    /* cables */
    for (let i = 0; i < 3; i++) {
        const zz = c.z0 + (c.z1 - c.z0) * (0.2 + i * 0.3);
        batch.cyl('metal_paint', [c.x0 + 0.5, c.y + 0.15, zz], [c.x1 - 0.5, c.y + 0.15, zz], 0.015, 0.015, 4, { color: [0.08, 0.08, 0.09] });
    }
}

function addFluorescent (ctx, L) {
    const batch = ctx.batch, group = ctx.group;
    const x = L.x, y = L.y, z = L.z;
    batch.box('metal_paint', x, y + 0.07, z, 0.62, 0.05, 0.16, { color: [0.70, 0.70, 0.72] });
    batch.box('metal_paint', x, y + 0.02, z, 0.58, 0.02, 0.12, { color: [0.40, 0.40, 0.42] });
    ctx.emissive(x, y - 0.01, z, 0.55, 0.025, 0.05, L.color, 2.2);
}

/* -------------------------------------------------------------- panes ------ */
function buildPane (ctx, p) {
    const G = ctx.G;
    const cx = (p.x0 + p.x1) / 2, cz = (p.z0 + p.z1) / 2;
    const cy = (p.y0 + p.y1) / 2;
    const hx = Math.abs(p.x1 - p.x0) / 2, hz = Math.abs(p.z1 - p.z0) / 2;
    const hy = (p.y1 - p.y0) / 2;
    const yaw = hx > hz ? 0 : PI / 2;
    ctx.glass.addBox(cx, cy, cz, Math.max(hx, 0.02), hy, Math.max(hz, 0.02), yaw);
    G.physics.addBox({ x: cx, y: cy, z: cz, hx: Math.max(hx, 0.02), hy: hy, hz: Math.max(hz, 0.02), yaw: yaw, mat: 'glass', see: false, nav: true });
}

/* ---------------------------------------------------------- shopfront ------ */
function buildShopfront (ctx) {
    const batch = ctx.batch;
    /* hospital entrance canopy (ho_w opening a=12..16 -> z -12..-8, x=10.5) */
    batch.box('concrete', 9.25, 3.25, -10, 1.3, 0.10, 2.3, { color: [0.80, 0.80, 0.78] });
    batch.box('metal_paint', 9.25, 3.12, -10, 1.3, 0.03, 2.3, { color: [0.30, 0.30, 0.32] });
    for (let k = 0; k < 2; k++) {
        const zz = -12 + k * 4;
        batch.cyl('metal_paint', [8.2, 0, zz], [8.2, 3.2, zz], 0.09, 0.09, 8, { color: [0.55, 0.56, 0.58] });
    }
    batch.sign('EMERGENCY', 7.95, 3.0, -10, -1, 0, 0, 1.5, { glow: true });
    /* roller shutter half down at supermarket bay z 42..47 (sm_e a=16..21) */
    batch.box('corrugated', -10.5, 3.0, 44.5, 0.07, 1.0, 2.5, { color: [0.62, 0.63, 0.66] });
    for (let i = 0; i < 8; i++) {
        batch.box('metal_paint', -10.5, 2.1 + i * 0.25, 44.5, 0.08, 0.02, 2.5, { color: [0.45, 0.46, 0.48] });
    }
    batch.cyl('metal_paint', [-10.5, 4.05, 42], [-10.5, 4.05, 47], 0.12, 0.12, 8, { color: [0.40, 0.41, 0.43] });
}

/* ----------------------------------------------------------- furniture ----- */
function buildFurniture (ctx, item) {
    const kind = item.kind;
    switch (kind) {
        case 'shelf': return shelf(ctx, item);
        case 'freezer': return freezer(ctx, item);
        case 'checkout': return checkout(ctx, item);
        case 'counter': return counter(ctx, item);
        case 'chairs': return chairs(ctx, item);
        case 'stretcher': return stretcher(ctx, item);
        case 'iv': return ivStand(ctx, item);
        case 'monitor': return monitor(ctx, item);
        case 'cabinet': return cabinet(ctx, item);
        case 'locker': return locker(ctx, item);
        case 'curtain': return curtain(ctx, item);
        case 'desk': return desk(ctx, item);
        case 'tent': return tent(ctx, item);
        case 'tentsmall': return tent(ctx, item);
        case 'watchtower': return watchtower(ctx, item);
        case 'floodlight': return floodlight(ctx, item);
        case 'hesco': return hesco(ctx, item);
        case 'fence': return fence(ctx, item);
        case 'jersey': return jersey(ctx, item);
        case 'bench': return bench(ctx, item);
        case 'rubble': return rubble(ctx, item);
        case 'container': return container(ctx, item);
        case 'scaffold': return scaffold(ctx, item);
        case 'ladder': return ladder(ctx, item);
        case 'pallet': return pallet(ctx, item);
        case 'antenna': return antenna(ctx, item);
        case 'collapsed_overpass': return overpass(ctx, item);
        case 'barricade': return barricade(ctx, item);
        case 'boxes': return boxes(ctx, item);
        default: return fallback(ctx, item);
    }
}

function shelf (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 16, d = item.d || 0.9, h = item.h || 1.9;
    const metal = 'metal_paint';
    if (!item.fallen) {
        const ux = w / 2 - 0.05, uz = d / 2 - 0.05;
        for (let sx = -1; sx <= 1; sx += 2) {
            for (let sz = -1; sz <= 1; sz += 2) {
                lbox(batch, metal, x, z, yaw, sx * ux, h / 2, sz * uz, 0.04, h / 2, 0.04, { color: [0.34, 0.35, 0.37] });
            }
        }
        lbox(batch, 'plywood', x, z, yaw, 0, h / 2, -d / 2 + 0.02, w / 2, h / 2, 0.02, { color: [0.48, 0.43, 0.38] });
        const levels = 5;
        for (let i = 0; i < levels; i++) {
            const y = 0.16 + i * (h - 0.22) / levels;
            lbox(batch, metal, x, z, yaw, 0, y, 0, w / 2, 0.02, d / 2, { color: [0.40, 0.41, 0.43] });
            lbox(batch, metal, x, z, yaw, 0, y + 0.035, d / 2 - 0.01, w / 2, 0.03, 0.012, { color: [0.82, 0.82, 0.82] });
            populateShelf(ctx, item, y, i);
        }
        lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'metal', false);
    } else {
        /* toppled: leaning frame approximated by low boxes + spill */
        lbox(batch, 'plywood', x, z, yaw, 0, 0.32, 0, w / 2, 0.32, d / 2, { color: [0.44, 0.39, 0.34] });
        lbox(batch, metal, x, z, yaw, 0, 0.66, 0, w / 2, 0.05, d / 2, { color: [0.34, 0.35, 0.37] });
        lbox(batch, metal, x, z, yaw, 0, 0.10, d / 2 + 0.2, w / 2, 0.04, 0.04, { color: [0.34, 0.35, 0.37] });
        const rng = ctx.rng;
        for (let i = 0; i < 46; i++) {
            const lx = (rng() - 0.5) * w;
            const lz = (rng() - 0.5) * (d + 1.6);
            const p = lw(x, z, yaw, lx, lz);
            const gy = groundY(G, p[0], p[1]);
            const col = PALETTE[Math.floor(rng() * PALETTE.length)];
            batch.box('plywood', p[0], gy + 0.05, p[1], 0.06, 0.05, 0.04, { yaw: rng() * TAU, color: col });
        }
        lcol(G, x, z, yaw, 0, 0.4, 0, w / 2, 0.4, d / 2 + 0.4, 'metal', true);
    }
}

function populateShelf (ctx, item, shelfY, level) {
    const batch = ctx.batch;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 16, d = item.d || 0.9;
    const rng = ctx.rng;
    const n = Math.floor(w / 0.16);
    for (let i = 0; i < n; i++) {
        if (rng() < 0.18) continue;
        const lx = -w / 2 + 0.1 + i * 0.16 + rng() * 0.04;
        const lz = d / 2 - 0.12 - rng() * 0.10;
        const p = lw(x, z, yaw, lx, lz);
        const t = rng();
        const col = PALETTE[Math.floor(rng() * PALETTE.length)];
        if (t < 0.45) {
            const pw = 0.10 + rng() * 0.05, ph = 0.16 + rng() * 0.12, pd = 0.08 + rng() * 0.04;
            batch.box('plywood', p[0], shelfY + ph / 2, p[1], pw / 2, ph / 2, pd / 2, { yaw: yaw, color: col, bevel: 0.008 });
            if (level === 0 && i % 7 === 0) {
                batch.sign('PRODUCT' + ((i % 8) + 1), p[0], shelfY + ph / 2, p[1] + 0.05,
                    Math.sin(yaw), 0, Math.cos(yaw), 0.09, { yaw: yaw });
            }
        } else if (t < 0.70) {
            batch.cyl('metal_paint', [p[0], shelfY, p[1]], [p[0], shelfY + 0.11, p[1]], 0.035, 0.035, 8, { color: col });
        } else if (t < 0.90) {
            batch.cyl('metal_paint', [p[0], shelfY, p[1]], [p[0], shelfY + 0.20, p[1]], 0.030, 0.024, 8, { color: col });
            batch.cyl('metal_paint', [p[0], shelfY + 0.20, p[1]], [p[0], shelfY + 0.25, p[1]], 0.012, 0.012, 6, { color: [0.2, 0.2, 0.2] });
        } else {
            batch.box('fabric', p[0], shelfY + 0.10, p[1], 0.06, 0.10, 0.03, { yaw: yaw, color: col, bevel: 0.02 });
        }
        if (rng() < 0.04) {
            const fp = lw(x, z, yaw, lx, d / 2 + 0.3 + rng() * 0.4);
            const gy = groundY(ctx.G, fp[0], fp[1]);
            batch.box('plywood', fp[0], gy + 0.05, fp[1], 0.06, 0.05, 0.04, { yaw: yaw + rng() * 3, color: col });
        }
    }
}

function freezer (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 4.5, d = item.d || 0.8, h = item.h || 2.2;
    lbox(batch, 'metal_paint', x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, { color: [0.80, 0.81, 0.83] });
    lbox(batch, 'metal_paint', x, z, yaw, 0, h - 0.05, 0, w / 2, 0.05, d / 2, { color: [0.60, 0.61, 0.63] });
    /* glass lid */
    const p = lw(x, z, yaw, 0, 0);
    ctx.glass.addBox(p[0], h + 0.01, p[1], w / 2 - 0.05, 0.02, d / 2 - 0.05, yaw);
    /* products inside */
    const rng = ctx.rng;
    for (let i = 0; i < 14; i++) {
        const lx = (rng() - 0.5) * (w - 0.4);
        const lz = (rng() - 0.5) * (d - 0.3);
        const q = lw(x, z, yaw, lx, lz);
        const col = PALETTE[Math.floor(rng() * PALETTE.length)];
        batch.box('fabric', q[0], h - 0.15, q[1], 0.08, 0.08, 0.06, { yaw: yaw, color: col });
    }
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'metal', false);
}

function checkout (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 2.0, d = item.d || 0.7, h = item.h || 1.0;
    lbox(batch, 'metal_paint', x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, { color: [0.30, 0.31, 0.33] });
    lbox(batch, 'metal_paint', x, z, yaw, 0, h + 0.02, 0, w / 2, 0.02, d / 2, { color: [0.16, 0.16, 0.18] });
    /* conveyor */
    lbox(batch, 'rubber', x, z, yaw, -w * 0.15, h + 0.04, 0, w * 0.32, 0.015, d / 2 - 0.06, { color: [0.10, 0.10, 0.11] });
    /* till + screen */
    lbox(batch, 'metal_paint', x, z, yaw, w * 0.32, h + 0.10, 0, 0.14, 0.08, 0.12, { color: [0.55, 0.56, 0.58] });
    lbox(batch, 'metal_paint', x, z, yaw, w * 0.32, h + 0.24, -0.02, 0.12, 0.08, 0.02, { color: [0.20, 0.20, 0.22] });
    ctx.emissive(x + Math.cos(yaw) * w * 0.32, h + 0.24, z - Math.sin(yaw) * w * 0.32, 0.10, 0.06, 0.005, 0x66ccff, 1.2);
    /* dividers */
    for (let k = -1; k <= 1; k += 2) {
        lbox(batch, 'metal_paint', x, z, yaw, k * (w / 2 - 0.05), h + 0.18, 0, 0.02, 0.16, d / 2, { color: [0.70, 0.70, 0.72] });
    }
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'metal', true);
}

function counter (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 3.0, d = item.d || 1.2, h = item.h || 1.0;
    lbox(batch, 'wood_planks', x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, { color: [0.42, 0.34, 0.26] });
    lbox(batch, 'metal_paint', x, z, yaw, 0, h + 0.02, 0, w / 2 + 0.03, 0.02, d / 2 + 0.03, { color: [0.75, 0.75, 0.76] });
    /* monitors + papers */
    const rng = ctx.rng;
    for (let i = 0; i < 2; i++) {
        const lx = (i - 0.5) * w * 0.5;
        lbox(batch, 'metal_paint', x, z, yaw, lx, h + 0.16, -0.1, 0.12, 0.12, 0.02, { color: [0.18, 0.18, 0.20] });
        ctx.emissive(x + Math.cos(yaw) * lx, h + 0.16, z - Math.sin(yaw) * lx, 0.10, 0.09, 0.004, 0x88bbff, 1.0);
    }
    for (let i = 0; i < 6; i++) {
        const lx = (rng() - 0.5) * w * 0.8, lz = (rng() - 0.5) * d * 0.6;
        lbox(batch, 'cloth', x, z, yaw, lx, h + 0.035, lz, 0.10, 0.004, 0.14, { yaw: yaw + rng(), color: [0.92, 0.92, 0.90] });
    }
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'wood', true);
}

function chairs (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 3.0, d = item.d || 0.6;
    const rng = ctx.rng;
    const n = Math.max(2, Math.floor(w / 0.6));
    for (let i = 0; i < n; i++) {
        const lx = -w / 2 + 0.3 + i * (w - 0.6) / Math.max(1, n - 1);
        const toppled = rng() < 0.2;
        const p = lw(x, z, yaw, lx, 0);
        if (toppled) {
            batch.box('metal_paint', p[0], 0.22, p[1], 0.24, 0.03, 0.24, { yaw: yaw + rng() * 2, color: [0.30, 0.32, 0.36] });
            batch.box('fabric', p[0], 0.26, p[1], 0.22, 0.03, 0.22, { yaw: yaw + rng() * 2, color: [0.20, 0.24, 0.34] });
        } else {
            batch.box('metal_paint', p[0], 0.22, p[1], 0.22, 0.03, 0.22, { yaw: yaw, color: [0.30, 0.32, 0.36] });
            batch.box('fabric', p[0], 0.26, p[1], 0.20, 0.03, 0.20, { yaw: yaw, color: [0.20, 0.24, 0.34] });
            const bp = lw(x, z, yaw, lx, -0.22);
            batch.box('fabric', bp[0], 0.50, bp[1], 0.20, 0.22, 0.03, { yaw: yaw, color: [0.20, 0.24, 0.34] });
            for (let k = -1; k <= 1; k += 2) {
                for (let m = -1; m <= 1; m += 2) {
                    const lp = lw(x, z, yaw, lx + k * 0.18, m * 0.18);
                    batch.cyl('metal_paint', [lp[0], 0, lp[1]], [lp[0], 0.22, lp[1]], 0.015, 0.015, 5, { color: [0.25, 0.26, 0.28] });
                }
            }
        }
    }
    lcol(G, x, z, yaw, 0, 0.4, 0, w / 2, 0.4, d / 2, 'metal', true);
}

function stretcher (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 0.8, d = item.d || 2.0, h = item.h || 0.7;
    lbox(batch, 'metal_paint', x, z, yaw, 0, h - 0.05, 0, w / 2, 0.03, d / 2, { color: [0.60, 0.61, 0.63] });
    lbox(batch, 'fabric', x, z, yaw, 0, h, 0, w / 2 - 0.04, 0.06, d / 2 - 0.04, { color: [0.80, 0.82, 0.84] });
    for (let k = -1; k <= 1; k += 2) {
        for (let m = -1; m <= 1; m += 2) {
            const p = lw(x, z, yaw, k * (w / 2 - 0.06), m * (d / 2 - 0.15));
            batch.cyl('metal_paint', [p[0], 0, p[1]], [p[0], h - 0.05, p[1]], 0.02, 0.02, 6, { color: [0.50, 0.51, 0.53] });
            batch.cyl('rubber', [p[0], 0.05, p[1]], [p[0], 0.05, p[1] + 0.001], 0.06, 0.06, 8, { color: [0.10, 0.10, 0.11] });
        }
    }
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'metal', true);
}

function ivStand (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const h = item.h || 1.8;
    batch.cyl('metal_paint', [x, 0, z], [x, h, z], 0.02, 0.02, 6, { color: [0.65, 0.66, 0.68] });
    batch.cyl('metal_paint', [x, h, z], [x + 0.3, h, z], 0.015, 0.015, 5, { color: [0.65, 0.66, 0.68] });
    batch.box('glass', x + 0.3, h - 0.25, z, 0.06, 0.12, 0.03, { color: [0.85, 0.90, 0.95] });
    for (let k = 0; k < 4; k++) {
        const a = k * PI / 2;
        batch.cyl('metal_paint', [x, 0.05, z], [x + Math.cos(a) * 0.25, 0, z + Math.sin(a) * 0.25], 0.015, 0.015, 5, { color: [0.55, 0.56, 0.58] });
    }
    lcol(G, x, z, yaw, 0, h / 2, 0, 0.15, h / 2, 0.15, 'metal', false);
}

function monitor (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const h = item.h || 1.4;
    batch.cyl('metal_paint', [x, 0, z], [x, h - 0.3, z], 0.025, 0.025, 6, { color: [0.40, 0.41, 0.43] });
    batch.box('metal_paint', x, h - 0.2, z, 0.16, 0.12, 0.04, { yaw: yaw, color: [0.16, 0.16, 0.18] });
    ctx.emissive(x, h - 0.2, z + 0.025, 0.13, 0.09, 0.004, 0x66ff99, 1.4);
    lcol(G, x, z, yaw, 0, h / 2, 0, 0.12, h / 2, 0.12, 'metal', false);
}

function cabinet (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 0.6, d = item.d || 1.5, h = item.h || 2.0;
    lbox(batch, 'metal_paint', x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, { color: [0.78, 0.79, 0.80] });
    /* glass doors */
    const p = lw(x, z, yaw, 0, d / 2);
    ctx.glass.addBox(p[0], h * 0.6, p[1], w / 2 - 0.04, h * 0.35, 0.015, yaw);
    lbox(batch, 'metal_paint', x, z, yaw, 0, h * 0.25, d / 2, w / 2, h * 0.25, 0.02, { color: [0.70, 0.71, 0.72] });
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'metal', false);
}

function locker (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 0.6, d = item.d || 1.2, h = item.h || 2.0;
    lbox(batch, 'metal_paint', x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, { color: [0.42, 0.46, 0.50] });
    for (let i = 0; i < 3; i++) {
        const ly = 0.35 + i * 0.62;
        lbox(batch, 'metal_paint', x, z, yaw, 0, ly, d / 2 + 0.005, w / 2 - 0.03, 0.28, 0.01, { color: [0.36, 0.40, 0.44] });
        lbox(batch, 'metal_paint', x, z, yaw, 0, ly + 0.2, d / 2 + 0.012, w / 2 - 0.08, 0.02, 0.005, { color: [0.20, 0.22, 0.24] });
    }
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'metal', false);
}

function curtain (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const d = item.d || 3.0, h = item.h || 2.2;
    /* rail */
    lbox(batch, 'metal_paint', x, z, yaw, 0, h, 0, 0.02, 0.02, d / 2, { color: [0.60, 0.61, 0.63] });
    /* folded sheet: a series of vertical folds */
    const folds = 7;
    for (let i = 0; i < folds; i++) {
        const lz = -d / 2 + (i + 0.5) * d / folds;
        const off = (i % 2) * 0.05;
        lbox(batch, 'fabric', x, z, yaw, off, h * 0.45, lz, 0.02, h * 0.45, d / folds / 2, { color: [0.82, 0.84, 0.86] });
    }
    lcol(G, x, z, yaw, 0, h * 0.45, 0, 0.05, h * 0.45, d / 2, 'fabric', false);
}

function desk (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 2.0, d = item.d || 1.0, h = item.h || 0.8;
    lbox(batch, 'wood_planks', x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, { color: [0.40, 0.32, 0.24] });
    lbox(batch, 'metal_paint', x, z, yaw, 0, h + 0.02, 0, w / 2 + 0.02, 0.02, d / 2 + 0.02, { color: [0.70, 0.70, 0.72] });
    lbox(batch, 'metal_paint', x, z, yaw, 0, h + 0.18, -0.1, 0.14, 0.12, 0.02, { color: [0.16, 0.16, 0.18] });
    ctx.emissive(x, h + 0.18, z + 0.02, 0.12, 0.09, 0.004, 0x88bbff, 1.0);
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'wood', true);
}

function tent (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 7, d = item.d || 5, h = item.h || 3;
    /* poles */
    for (let sx = -1; sx <= 1; sx += 2) {
        for (let sz = -1; sz <= 1; sz += 2) {
            const p = lw(x, z, yaw, sx * (w / 2 - 0.1), sz * (d / 2 - 0.1));
            batch.cyl('metal_paint', [p[0], 0, p[1]], [p[0], h, p[1]], 0.04, 0.04, 6, { color: [0.55, 0.56, 0.58] });
        }
    }
    /* roof prism */
    const pts = [];
    const corners = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
    for (let i = 0; i < 4; i++) {
        const c = Math.cos(yaw), s = Math.sin(yaw);
        const lx = corners[i][0], lz = corners[i][1];
        pts.push([x + lx * c + lz * s, z - lx * s + lz * c]);
    }
    batch.prism('fabric', pts, h - 0.4, h, { color: [0.85, 0.86, 0.84] });
    /* side walls */
    lbox(batch, 'fabric', x, z, yaw, 0, h * 0.4, -d / 2, w / 2, h * 0.4, 0.02, { color: [0.80, 0.81, 0.79] });
    lbox(batch, 'fabric', x, z, yaw, -w / 2, h * 0.4, 0, 0.02, h * 0.4, d / 2, { color: [0.80, 0.81, 0.79] });
    lbox(batch, 'fabric', x, z, yaw, w / 2, h * 0.4, 0, 0.02, h * 0.4, d / 2, { color: [0.80, 0.81, 0.79] });
    lcol(G, x, z, yaw, 0, h * 0.4, 0, w / 2, h * 0.4, d / 2, 'fabric', true);
}

function watchtower (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 3, d = item.d || 3, h = item.h || 8;
    for (let sx = -1; sx <= 1; sx += 2) {
        for (let sz = -1; sz <= 1; sz += 2) {
            const p = lw(x, z, yaw, sx * (w / 2 - 0.1), sz * (d / 2 - 0.1));
            batch.cyl('metal_paint', [p[0], 0, p[1]], [p[0], h, p[1]], 0.06, 0.06, 6, { color: [0.40, 0.42, 0.40] });
        }
    }
    /* cross braces */
    for (let i = 1; i < 4; i++) {
        const y = i * h / 4;
        lbox(batch, 'metal_paint', x, z, yaw, 0, y, -d / 2 + 0.1, w / 2, 0.03, 0.03, { color: [0.35, 0.37, 0.35] });
        lbox(batch, 'metal_paint', x, z, yaw, 0, y, d / 2 - 0.1, w / 2, 0.03, 0.03, { color: [0.35, 0.37, 0.35] });
    }
    /* platform + roof */
    lbox(batch, 'wood_planks', x, z, yaw, 0, h - 0.2, 0, w / 2, 0.05, d / 2, { color: [0.45, 0.38, 0.28] });
    lbox(batch, 'metal_paint', x, z, yaw, 0, h + 0.6, 0, w / 2 + 0.2, 0.04, d / 2 + 0.2, { color: [0.30, 0.32, 0.30] });
    for (let sx = -1; sx <= 1; sx += 2) {
        for (let sz = -1; sz <= 1; sz += 2) {
            const p = lw(x, z, yaw, sx * (w / 2), sz * (d / 2));
            batch.cyl('metal_paint', [p[0], h - 0.2, p[1]], [p[0], h + 0.6, p[1]], 0.03, 0.03, 5, { color: [0.35, 0.37, 0.35] });
        }
    }
    /* ladder */
    for (let i = 0; i < 12; i++) {
        const y = 0.4 + i * 0.6;
        lbox(batch, 'metal_paint', x, z, yaw, w / 2 + 0.1, y, 0, 0.02, 0.02, 0.3, { color: [0.50, 0.51, 0.53] });
    }
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'metal', false);
}

function floodlight (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const h = item.h || 7;
    batch.cyl('metal_paint', [x, 0, z], [x, h, z], 0.07, 0.05, 8, { color: [0.45, 0.46, 0.48] });
    const hx = x + Math.sin(yaw) * 0.4, hz = z + Math.cos(yaw) * 0.4;
    batch.box('metal_paint', hx, h, hz, 0.35, 0.22, 0.18, { yaw: yaw, color: [0.30, 0.31, 0.33] });
    ctx.emissive(hx + Math.sin(yaw) * 0.18, h, hz + Math.cos(yaw) * 0.18, 0.30, 0.16, 0.02, 0xfff0d0, 3.0);
    lcol(G, x, z, yaw, 0, h / 2, 0, 0.12, h / 2, 0.12, 'metal', false);
}

function hesco (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 2, d = item.d || 1.2, h = item.h || 1.2;
    lbox(batch, 'fabric', x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, { color: [0.62, 0.58, 0.46] });
    /* fill top */
    lbox(batch, 'soil', x, z, yaw, 0, h - 0.05, 0, w / 2 - 0.05, 0.05, d / 2 - 0.05, { color: [0.35, 0.30, 0.22] });
    /* frame */
    for (let sx = -1; sx <= 1; sx += 2) {
        for (let sz = -1; sz <= 1; sz += 2) {
            const p = lw(x, z, yaw, sx * (w / 2), sz * (d / 2));
            batch.cyl('metal_paint', [p[0], 0, p[1]], [p[0], h, p[1]], 0.025, 0.025, 5, { color: [0.40, 0.40, 0.42] });
        }
    }
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'concrete', true);
}

function fence (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 10, d = item.d || 0.2, h = item.h || 2.6;
    const n = Math.max(2, Math.floor(w / 2));
    for (let i = 0; i <= n; i++) {
        const lx = -w / 2 + i * w / n;
        const p = lw(x, z, yaw, lx, 0);
        batch.cyl('metal_paint', [p[0], 0, p[1]], [p[0], h, p[1]], 0.04, 0.04, 6, { color: [0.45, 0.46, 0.48] });
    }
    /* mesh panels */
    lbox(batch, 'metal_paint', x, z, yaw, 0, h * 0.5, 0, w / 2, h * 0.5, 0.01, { color: [0.55, 0.56, 0.58] });
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, 0.06, 'metal', false);
}

function jersey (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 2.4, d = item.d || 0.6, h = item.h || 0.9;
    const pts = [];
    const corners = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (let i = 0; i < 4; i++) {
        const lx = corners[i][0], lz = corners[i][1];
        pts.push([x + lx * c + lz * s, z - lx * s + lz * c]);
    }
    batch.prism('concrete', pts, 0, h, { color: [0.72, 0.71, 0.68] });
    /* reflector strip */
    lbox(batch, 'metal_paint', x, z, yaw, 0, h * 0.7, d / 2 + 0.01, w / 2 - 0.1, 0.05, 0.01, { color: [0.90, 0.75, 0.20] });
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'concrete', true);
}

function bench (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 2.0, d = item.d || 0.6, h = item.h || 0.5;
    lbox(batch, 'wood_planks', x, z, yaw, 0, h, 0, w / 2, 0.03, d / 2, { color: [0.40, 0.32, 0.22] });
    lbox(batch, 'wood_planks', x, z, yaw, 0, h + 0.25, -d / 2 + 0.03, w / 2, 0.12, 0.03, { color: [0.40, 0.32, 0.22] });
    for (let k = -1; k <= 1; k += 2) {
        const p = lw(x, z, yaw, k * (w / 2 - 0.15), 0);
        batch.cyl('metal_paint', [p[0], 0, p[1]], [p[0], h, p[1]], 0.03, 0.03, 6, { color: [0.30, 0.31, 0.33] });
    }
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'wood', true);
}

function rubble (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 4, d = item.d || 4, h = item.h || 2;
    const rng = ctx.rng;
    for (let i = 0; i < 26; i++) {
        const lx = (rng() - 0.5) * w, lz = (rng() - 0.5) * d;
        const p = lw(x, z, yaw, lx, lz);
        const gy = groundY(G, p[0], p[1]);
        const s = 0.2 + rng() * 0.5;
        batch.box('rubble', p[0], gy + s * 0.4, p[1], s, s * 0.4, s * 0.8, { yaw: rng() * TAU, color: [0.70, 0.68, 0.64] });
    }
    for (let i = 0; i < 6; i++) {
        const lx = (rng() - 0.5) * w, lz = (rng() - 0.5) * d;
        const p = lw(x, z, yaw, lx, lz);
        const gy = groundY(G, p[0], p[1]);
        batch.cyl('brick_red', [p[0], gy, p[1]], [p[0] + 0.3, gy + 0.1, p[1] + 0.2], 0.08, 0.08, 6, { color: [0.6, 0.3, 0.2] });
    }
    lcol(G, x, z, yaw, 0, h * 0.4, 0, w / 2, h * 0.4, d / 2, 'concrete', true);
}

function container (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 6, d = item.d || 2.4, h = item.h || 2.6;
    lbox(batch, 'corrugated', x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, { color: [0.55, 0.30, 0.22] });
    /* corrugation ribs */
    for (let i = 0; i < 12; i++) {
        const lx = -w / 2 + (i + 0.5) * w / 12;
        lbox(batch, 'corrugated', x, z, yaw, lx, h / 2, d / 2 + 0.01, 0.04, h / 2, 0.01, { color: [0.48, 0.26, 0.19] });
    }
    /* doors */
    lbox(batch, 'corrugated', x, z, yaw, w / 2 + 0.01, h / 2, 0, 0.01, h / 2, d / 2, { color: [0.50, 0.27, 0.20] });
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'metal', false);
}

function scaffold (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 2, d = item.d || 2, h = item.h || 4.5;
    for (let sx = -1; sx <= 1; sx += 2) {
        for (let sz = -1; sz <= 1; sz += 2) {
            const p = lw(x, z, yaw, sx * w / 2, sz * d / 2);
            batch.cyl('metal_paint', [p[0], 0, p[1]], [p[0], h, p[1]], 0.035, 0.035, 6, { color: [0.55, 0.56, 0.58] });
        }
    }
    for (let i = 1; i <= 3; i++) {
        const y = i * h / 3.2;
        lbox(batch, 'wood_planks', x, z, yaw, 0, y, 0, w / 2, 0.03, d / 2, { color: [0.45, 0.38, 0.28] });
    }
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'metal', false);
}

function ladder (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const h = item.h || 4.5;
    for (let k = -1; k <= 1; k += 2) {
        const p = lw(x, z, yaw, k * 0.25, 0);
        batch.cyl('metal_paint', [p[0], 0, p[1]], [p[0], h, p[1]], 0.025, 0.025, 6, { color: [0.60, 0.61, 0.63] });
    }
    for (let i = 0; i < 12; i++) {
        const y = 0.3 + i * 0.36;
        lbox(batch, 'metal_paint', x, z, yaw, 0, y, 0, 0.25, 0.015, 0.015, { color: [0.55, 0.56, 0.58] });
    }
    lcol(G, x, z, yaw, 0, h / 2, 0, 0.3, h / 2, 0.1, 'metal', false);
}

function pallet (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 1.2, d = item.d || 1.0, h = item.h || 0.15;
    for (let i = 0; i < 5; i++) {
        const lz = -d / 2 + (i + 0.5) * d / 5;
        lbox(batch, 'wood_planks', x, z, yaw, 0, h, lz, w / 2, 0.02, d / 10, { color: [0.45, 0.36, 0.24] });
    }
    for (let i = 0; i < 3; i++) {
        const lx = -w / 2 + (i + 0.5) * w / 3;
        lbox(batch, 'wood_planks', x, z, yaw, lx, h * 0.4, 0, w / 6, h * 0.4, d / 2, { color: [0.38, 0.30, 0.20] });
    }
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'wood', true);
}

function antenna (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const h = item.h || 14;
    batch.cyl('metal_paint', [x, 0, z], [x, h, z], 0.08, 0.03, 8, { color: [0.50, 0.51, 0.53] });
    for (let i = 1; i <= 5; i++) {
        const y = i * h / 6;
        lbox(batch, 'metal_paint', x, z, yaw, 0, y, 0, 0.6, 0.02, 0.02, { color: [0.45, 0.46, 0.48] });
    }
    lcol(G, x, z, yaw, 0, h / 2, 0, 0.15, h / 2, 0.15, 'metal', false);
}

function overpass (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 26, d = item.d || 6, h = item.h || 9;
    const rng = ctx.rng;
    /* collapsed deck slabs */
    for (let i = 0; i < 7; i++) {
        const lx = (rng() - 0.5) * w * 0.8;
        const lz = (rng() - 0.5) * d;
        const p = lw(x, z, yaw, lx, lz);
        const gy = groundY(G, p[0], p[1]);
        const tilt = (rng() - 0.5) * 0.6;
        batch.box('concrete', p[0], gy + 1.5 + rng() * 3, p[1], w * 0.12, 0.3, d * 0.4, { yaw: yaw + tilt, color: [0.62, 0.61, 0.58] });
    }
    /* support columns */
    for (let i = 0; i < 4; i++) {
        const lx = -w / 2 + (i + 0.5) * w / 4;
        const p = lw(x, z, yaw, lx, 0);
        batch.cyl('concrete', [p[0], 0, p[1]], [p[0], h * 0.6, p[1]], 0.5, 0.5, 10, { color: [0.60, 0.59, 0.56] });
    }
    /* rebar */
    for (let i = 0; i < 10; i++) {
        const lx = (rng() - 0.5) * w, lz = (rng() - 0.5) * d;
        const p = lw(x, z, yaw, lx, lz);
        batch.cyl('rust', [p[0], 0.5, p[1]], [p[0] + (rng() - 0.5) * 2, 2 + rng() * 3, p[1] + (rng() - 0.5) * 2], 0.02, 0.02, 4, { color: [0.45, 0.25, 0.15] });
    }
    lcol(G, x, z, yaw, 0, h * 0.4, 0, w / 2, h * 0.4, d / 2, 'concrete', true);
}

function barricade (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 2.4, d = item.d || 0.4, h = item.h || 1.1;
    lbox(batch, 'wood_planks', x, z, yaw, 0, h * 0.7, 0, w / 2, 0.08, 0.03, { color: [0.85, 0.70, 0.20] });
    lbox(batch, 'wood_planks', x, z, yaw, 0, h * 0.4, 0, w / 2, 0.08, 0.03, { color: [0.85, 0.70, 0.20] });
    for (let k = -1; k <= 1; k += 2) {
        const p = lw(x, z, yaw, k * (w / 2 - 0.2), 0);
        batch.cyl('metal_paint', [p[0], 0, p[1]], [p[0], h, p[1]], 0.03, 0.03, 6, { color: [0.40, 0.41, 0.43] });
    }
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'wood', true);
}

function boxes (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 1.4, d = item.d || 1.2, h = item.h || 1.2;
    const rng = ctx.rng;
    const n = 4;
    for (let i = 0; i < n; i++) {
        const lx = (rng() - 0.5) * (w - 0.4);
        const lz = (rng() - 0.5) * (d - 0.4);
        const ly = 0.2 + (i % 2) * 0.4;
        const s = 0.3 + rng() * 0.2;
        lbox(batch, 'plywood', x, z, yaw, lx, ly, lz, s, s, s, { yaw: yaw + rng(), color: [0.55, 0.45, 0.30] });
    }
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'wood', true);
}

function fallback (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 1, d = item.d || 1, h = item.h || 1;
    lbox(batch, 'concrete', x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, { color: [0.6, 0.6, 0.6] });
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'concrete', false);
}

/* ------------------------------------------------------------- exports ---- */
export { buildInteriors as default };
