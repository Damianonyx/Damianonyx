import * as THREE from '../../vendor/three.module.js';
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
        G: G, batch: batch, group: group, glass: glass, rng: rng, tubes: [],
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
    buildAisleSigns(ctx);
    buildHospitalDressing(ctx);
    buildAisleLights(ctx);
    /* The hospital beds are baked props (props.js draws the frame); the linen,
       rails and pillow above them are dressing only, so the solid half of the
       bed gets exactly one collider here. */
    for (let i = 0; i < LEVEL.props.length; i++) {
        const p = LEVEL.props[i];
        if (p.model === 'p_bed') lcol(G, p.x, p.z, p.yaw || 0, 0, (p.y || 0) + 0.35, 0, 0.45, 0.35, 1.02, 'metal', true);
    }

    /* exterior glass panes */
    for (let i = 0; i < LEVEL.panes.length; i++) buildPane(ctx, LEVEL.panes[i]);

    /* shopfront dressing, canopy, shutter */
    buildShopfront(ctx);
    buildEmergencyDressing(ctx);

    /* fluorescent fittings where LEVEL.lights is indoors */
    for (let i = 0; i < LEVEL.lights.length; i++) {
        const L = LEVEL.lights[i];
        if (isIndoor(L.x, L.y, L.z)) addFluorescent(ctx, L);
    }

    glass.build(group);
    const tubes = ctx.tubes;
    const aisleLights = ctx.aisleLights;
    return {
        glass: glass,
        update: function (dt, time) {
            const t = time || 0;
            for (let i = 0; i < tubes.length; i++) {
                const tube = tubes[i];
                if (!tube.mesh) continue;
                if (tube.flicker > 0) {
                    const f = Math.sin(t * 29.0 + tube.phase) * Math.sin(t * 6.3 + tube.phase * 0.7);
                    const drop = Math.sin(t * 1.7 + tube.phase) > 0.94;
                    tube.mesh.visible = !drop && f > -0.72;
                } else {
                    tube.mesh.visible = true;
                }
            }
            /* The three HOUSEHOLD-aisle panels: two steady, the middle one on
               the failing circuit. The point light and the emissive panel
               flicker together so the aisle never reads as a dead tube. */
            if (aisleLights) {
                for (let i = 0; i < aisleLights.length; i++) {
                    const a = aisleLights[i];
                    if (a.flicker > 0) {
                        const f = Math.sin(t * 23.0 + a.phase) * Math.sin(t * 5.1 + a.phase * 0.7);
                        const drop = Math.sin(t * 1.3 + a.phase) > 0.93;
                        const on = !drop && f > -0.72;
                        a.light.intensity = on ? a.base : a.base * 0.12;
                        if (a.desc) a.desc.on = on;
                        if (a.mesh) a.mesh.visible = on;
                    }
                }
            }
        }
    };
}

/* Three working ceiling panels over the HOUSEHOLD aisle (z 36.75) at
   x -18 / -23 / -28: two steady, the middle one flickering. Each is a real
   THREE.PointLight (0xdfe8d8, intensity 9, radius 7) so the aisle, the soldier
   and the stock are lit by geometry rather than falling to the interior
   ambient cut, plus a descriptor in the global light list so the world shader
   and the rain pick the same lights up. */
function buildAisleLights (ctx) {
    addAisleLight(ctx, -18, 36.75, 0);
    addAisleLight(ctx, -23, 36.75, 0.8);
    addAisleLight(ctx, -28, 36.75, 0);
}

function addAisleLight (ctx, x, z, flicker) {
    const G = ctx.G, group = ctx.group;
    const y = 4.2;
    ctx.batch.box('metal_paint', x, y + 0.07, z, 0.66, 0.05, 0.18,
        { color: [0.55, 0.56, 0.55] });
    const panel = ctx.emissive(x, y + 0.02, z, 0.60, 0.03, 0.14, 0xdfe8d8, 2.4);
    const light = new THREE.PointLight(0xdfe8d8, 9, 7, 1.5);
    light.position.set(x, y - 0.35, z);
    light.castShadow = false;
    group.add(light);
    const desc = { x: x, y: y - 0.35, z: z, color: new THREE.Color(0xdfe8d8), intensity: 9, on: true, radius: 7 };
    const gl = G.gfx && G.gfx.lights;
    const list = gl && (gl.list || gl.items || gl.all);
    if (Array.isArray(list)) list.push(desc);
    (ctx.aisleLights || (ctx.aisleLights = [])).push({
        light: light, mesh: panel, base: 9, flicker: flicker, phase: x * 0.7, desc: desc
    });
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
    const batch = ctx.batch, G = ctx.G;
    const t = w.t || 0.3;
    const ux = Math.cos(yaw), uz = -Math.sin(yaw);
    const h = o.y1 - o.y0;
    const cy = (o.y0 + o.y1) / 2;
    const frameCol = [0.30, 0.28, 0.26];
    for (let k = -1; k <= 1; k += 2) {
        const ds = k * slen / 2;
        const mx = cx + ux * ds, mz = cz + uz * ds;
        batch.box('metal_paint', mx, cy, mz, 0.05, h / 2, t / 2 + 0.03, { yaw: yaw, color: frameCol });
    }
    batch.box('metal_paint', cx, o.y1 - 0.05, cz, slen / 2, 0.05, t / 2 + 0.03, { yaw: yaw, color: frameCol });
    batch.box('metal_paint', cx, o.y0 + 0.015, cz, slen / 2, 0.015, t / 2 + 0.02, { yaw: yaw, color: [0.40, 0.38, 0.36] });

    if (o.kind === 'double') {
        /* Two open, framed glass leaves with push bars. */
        const doubleW = slen * 0.45;
        for (let k = -1; k <= 1; k += 2) {
            const ds = k * (slen / 2 - doubleW / 2);
            const mx = cx + ux * ds, mz = cz + uz * ds;
            const leafYaw = yaw + k * 1.1;
            ctx.glass.addBox(mx, cy, mz, doubleW / 2, h / 2 - 0.05, 0.02, leafYaw);
            for (let e = -1; e <= 1; e += 2) {
                const ep = lw(mx, mz, leafYaw, e * doubleW / 2, 0);
                batch.box('metal_paint', ep[0], cy, ep[1], 0.025, h / 2, 0.025,
                    { yaw: leafYaw, color: [0.42, 0.45, 0.46] });
            }
            batch.box('metal_paint', mx, o.y0 + 0.05, mz, doubleW / 2, 0.04, 0.025,
                { yaw: leafYaw, color: [0.42, 0.45, 0.46] });
            batch.box('metal_paint', mx, o.y1 - 0.05, mz, doubleW / 2, 0.04, 0.025,
                { yaw: leafYaw, color: [0.42, 0.45, 0.46] });
            batch.box('metal_paint', mx, o.y0 + h * 0.52, mz, doubleW * 0.36, 0.022, 0.022,
                { yaw: leafYaw, color: [0.68, 0.70, 0.71] });
        }
    }
    if (o.kind !== 'door') return;

    /* A single leaf is hinged open at 79 degrees, so the navigable opening stays
       clear while the constructed leaf, hardware and collider agree. */
    const rng = ctx.rng;
    const doorIndex = ctx.doorCount || 0;
    ctx.doorCount = doorIndex + 1;
    const leafW = Math.max(0.58, Math.min(slen * 0.90, 1.10));
    const leafH = Math.max(0.5, h - 0.035);
    const baseY = o.y0 + 0.0175;
    const hinge = -slen / 2;
    const swing = (doorIndex % 2 === 0 ? 1 : -1) * 1.38;
    const ca = Math.cos(swing), sa = Math.sin(swing);
    const hospital = w.mat === 'wall_tile' || (w.id && w.id.indexOf('ho_') === 0);
    const thick = 0.055;
    const leafCol = hospital ? [0.55, 0.62, 0.60] : [0.38, 0.27, 0.17];
    const panelCol = hospital ? [0.43, 0.50, 0.48] : [0.29, 0.20, 0.13];
    const steel = [0.58, 0.61, 0.62];
    const pushSide = doorIndex % 2 === 0 ? 1 : -1;

    function pt (u, y, v) {
        const lx = hinge + u * ca + v * sa;
        const lz = -u * sa + v * ca;
        const p = lw(cx, cz, yaw, lx, lz);
        return [p[0], y, p[1]];
    }
    function box (u, y, v, hu, hy, hv, layer, col, opts) {
        const p = pt(u, y, v);
        const o2 = Object.assign({ yaw: yaw + swing, color: col }, opts || {});
        batch.box(layer, p[0], p[1], p[2], hu, hy, hv, o2);
    }
    function cyl (u1, y1, v1, u2, y2, v2, r, col, seg) {
        const a = pt(u1, y1, v1), b = pt(u2, y2, v2);
        batch.cyl('metal_paint', [a[0], a[1], a[2]], [b[0], b[1], b[2]],
            r, r, seg || 8, { color: col, caps: true });
    }

    let winBottom = baseY + leafH;
    let winTop = winBottom;
    let winW = 0, winH = 0;
    if (hospital) {
        /* The upper leaf is a real opening with wired glass, not a painted rectangle. */
        winBottom = baseY + leafH * 0.48;
        winTop = baseY + leafH * 0.86;
        winW = leafW * 0.52;
        winH = (winTop - winBottom) - 0.05;
        const lowerH = winBottom - baseY;
        box(leafW / 2, baseY + lowerH / 2, 0, leafW / 2, lowerH / 2, thick / 2,
            'metal_paint', leafCol, { bevel: 0.006 });
        const upperH = baseY + leafH - winBottom;
        const stileHalf = (leafW - winW) / 4;
        box(stileHalf, winBottom + upperH / 2, 0, stileHalf, upperH / 2, thick / 2,
            'metal_paint', leafCol);
        box(leafW - stileHalf, winBottom + upperH / 2, 0, stileHalf, upperH / 2, thick / 2,
            'metal_paint', leafCol);
        const topH = baseY + leafH - winTop;
        box(leafW / 2, winTop + topH / 2, 0, winW / 2, topH / 2, thick / 2,
            'metal_paint', leafCol);
        box(leafW / 2, winBottom + 0.025, 0, winW / 2, 0.025, thick / 2,
            'metal_paint', steel);
        const winY = (winBottom + winTop) * 0.5;
        const gp = pt(leafW / 2, winY, 0);
        ctx.glass.addBox(gp[0], winY, gp[2], winW / 2, winH / 2, 0.012, yaw + swing);
        for (let side = -1; side <= 1; side += 2) {
            const v = side * 0.020;
            for (let k = 1; k <= 3; k++) {
                const u = leafW / 2 + (k - 2) * winW / 4;
                box(u, winY, v, 0.003, winH / 2, 0.003, 'metal_paint', [0.32, 0.36, 0.37]);
                const yy = winY + (k - 2) * winH / 4;
                box(leafW / 2, yy, v, winW / 2, 0.003, 0.003, 'metal_paint', [0.32, 0.36, 0.37]);
            }
        }
    } else {
        box(leafW / 2, baseY + leafH / 2, 0, leafW / 2, leafH / 2, thick / 2,
            'metal_paint', leafCol, { bevel: 0.006 });
    }

    /* Two recessed panels on both faces, surrounded by raised stiles and rails. */
    const panelBottom = baseY + 0.34;
    const panelTop = hospital ? winBottom - 0.08 : baseY + leafH - 0.12;
    const avail = Math.max(0.24, panelTop - panelBottom);
    const ph = Math.max(0.10, (avail - 0.10) / 2);
    const panelY = [panelBottom + ph / 2, panelBottom + ph + 0.10 + ph / 2];
    for (let side = -1; side <= 1; side += 2) {
        const v = side * (thick / 2 + 0.006);
        for (let p = 0; p < 2; p++) {
            const py = panelY[p];
            box(leafW / 2, py, side * (thick / 2 + 0.001), leafW * 0.30, ph / 2, 0.003,
                'metal_paint', panelCol);
            box(leafW * 0.18, py, v, leafW * 0.025, ph / 2 + 0.025, 0.008,
                'metal_paint', leafCol);
            box(leafW * 0.82, py, v, leafW * 0.025, ph / 2 + 0.025, 0.008,
                'metal_paint', leafCol);
            box(leafW / 2, py - ph / 2, v, leafW * 0.325, 0.025, 0.008,
                'metal_paint', leafCol);
            box(leafW / 2, py + ph / 2, v, leafW * 0.325, 0.025, 0.008,
                'metal_paint', leafCol);
        }
        /* Steel kick plate. */
        box(leafW / 2, baseY + 0.16, side * (thick / 2 + 0.012), leafW * 0.44, 0.14, 0.008,
            'metal_paint', steel, { bevel: 0.003 });
    }

    /* Push bar on one face and a pull handle on the other. */
    const barY = baseY + leafH * 0.52;
    for (let e = -1; e <= 1; e += 2) {
        const u = leafW * (e < 0 ? 0.20 : 0.80);
        cyl(u, barY, pushSide * (thick / 2 + 0.01), u, barY, pushSide * (thick / 2 + 0.075),
            0.014, steel, 6);
    }
    cyl(leafW * 0.18, barY, pushSide * (thick / 2 + 0.075),
        leafW * 0.82, barY, pushSide * (thick / 2 + 0.075), 0.018, steel, 8);
    const handleV = -pushSide * (thick / 2 + 0.065);
    cyl(leafW * 0.82, baseY + leafH * 0.43, handleV,
        leafW * 0.82, baseY + leafH * 0.63, handleV, 0.016, steel, 8);
    for (let e = 0; e < 2; e++) {
        const yy = baseY + leafH * (e === 0 ? 0.43 : 0.63);
        cyl(leafW * 0.82, yy, -pushSide * (thick / 2 + 0.01),
            leafW * 0.82, yy, handleV, 0.012, steel, 6);
    }

    /* Deterministic scratches; the first two leaves also carry a blood smear. */
    for (let i = 0; i < 8; i++) {
        const u = leafW * (0.12 + rng() * 0.76);
        const yy = baseY + 0.35 + rng() * Math.max(0.1, leafH - 0.70);
        const side = i % 2 === 0 ? -1 : 1;
        box(u, yy, side * (thick / 2 + 0.017), 0.002 + rng() * 0.004,
            0.035 + rng() * 0.09, 0.002, 'metal_paint', [0.72, 0.70, 0.62]);
    }
    if (doorIndex < 2) {
        for (let i = 0; i < 6; i++) {
            const u = leafW * (0.25 + rng() * 0.50);
            const yy = baseY + leafH * (0.25 + rng() * 0.45);
            box(u, yy, pushSide * (thick / 2 + 0.018), 0.025 + rng() * 0.040,
                0.040 + rng() * 0.090, 0.003, 'cloth', [0.30, 0.025, 0.018], { grime: 0.25 });
        }
    }

    const cp = pt(leafW / 2, baseY + leafH / 2, 0);
    G.physics.addBox({
        x: cp[0], y: cp[1], z: cp[2], hx: leafW / 2, hy: leafH / 2, hz: thick / 2 + 0.025,
        yaw: yaw + swing, mat: hospital ? 'metal' : 'wood', see: true, nav: true
    });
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
    const supermarket = Math.abs(c.x0 + 38) < 0.01 && Math.abs(c.z0 - 26) < 0.01;
    const nx = Math.max(1, Math.round((c.x1 - c.x0) / panel));
    const nz = Math.max(1, Math.round((c.z1 - c.z0) / panel));
    const sx = (c.x1 - c.x0) / nx, sz = (c.z1 - c.z0) / nz;

    /* A dark service void above the suspended ceiling keeps broken panels from
       reading as holes into a bright sky. Ducts and pipes remain below it. */
    if (supermarket || c.broken.length) {
        batch.box('concrete', (c.x0 + c.x1) * 0.5, c.y + 1.35, (c.z0 + c.z1) * 0.5,
            (c.x1 - c.x0) * 0.5, 0.025, (c.z1 - c.z0) * 0.5,
            { color: [0.025, 0.028, 0.032] });
    }

    for (let i = 0; i < nx; i++) {
        for (let j = 0; j < nz; j++) {
            const cx = c.x0 + (i + 0.5) * sx;
            const cz = c.z0 + (j + 0.5) * sz;
            let hole = false;
            for (let k = 0; k < c.broken.length; k++) {
                const b = c.broken[k];
                if (Math.hypot(cx - b.x, cz - b.z) < b.r) { hole = true; break; }
            }
            if (supermarket && ctx.rng() < 0.065) hole = true;
            if (hole) {
                if (supermarket) {
                    /* Two dangling cables per missing panel, with a loose end. */
                    for (let q = 0; q < 2; q++) {
                        const dx = (ctx.rng() - 0.5) * sx;
                        const dz = (ctx.rng() - 0.5) * sz;
                        const len = 0.35 + ctx.rng() * 1.10;
                        batch.cyl('metal_paint', [cx + dx, c.y, cz + dz],
                            [cx + dx + 0.06, c.y - len * 0.55, cz + dz + 0.04], 0.012, 0.012, 4,
                            { color: [0.055, 0.06, 0.065], caps: false });
                        batch.cyl('metal_paint', [cx + dx + 0.06, c.y - len * 0.55, cz + dz + 0.04],
                            [cx + dx + 0.12, c.y - len, cz + dz + 0.08], 0.010, 0.008, 4,
                            { color: [0.045, 0.05, 0.055], caps: false });
                    }
                } else {
                    const dx = (ctx.rng() - 0.5) * sx * 0.5;
                    const dz = (ctx.rng() - 0.5) * sz * 0.5;
                    const len = 0.28 + ctx.rng() * 0.72;
                    batch.cyl('metal_paint', [cx + dx, c.y, cz + dz],
                        [cx + dx + 0.05, c.y - len, cz + dz + 0.03], 0.010, 0.008, 4,
                        { color: [0.045, 0.05, 0.055], caps: false });
                }
                /* Some missing panels are still hooked over a T-bar. */
                if (ctx.rng() < (supermarket ? 0.30 : 0.42)) {
                    const hangY = c.y - 0.30 - ctx.rng() * 0.22;
                    const hangYaw = ctx.rng() * TAU;
                    const hangPitch = 0.38 + ctx.rng() * 0.58;
                    tiltedBox(batch, 'ceiling_tile', cx, hangY, cz, hangYaw, hangPitch,
                        0, 0, 0, sx / 2 - 0.01, 0.03, sz / 2 - 0.01, [0.48, 0.46, 0.41]);
                    for (let q = 0; q < 2; q++) {
                        const ox = (q === 0 ? -1 : 1) * sx * 0.28;
                        batch.cyl('metal_paint', [cx + ox, c.y, cz],
                            [cx + ox * 0.92, hangY + 0.12, cz + 0.04], 0.008, 0.008, 4,
                            { color: [0.05, 0.055, 0.06], caps: false });
                    }
                }
                /* fallen tiles on the floor */
                for (let k = 0; k < 2; k++) {
                    const fx = cx + (ctx.rng() - 0.5) * 1.6;
                    const fz = cz + (ctx.rng() - 0.5) * 1.6;
                    const gy = groundY(ctx.G, fx, fz);
                    batch.box('ceiling_tile', fx, gy + 0.03, fz, 0.5, 0.03, 0.5,
                        { yaw: ctx.rng() * TAU, color: [0.48, 0.46, 0.41] });
                }
                continue;
            }
            batch.box('ceiling_tile', cx, c.y, cz, sx / 2 - 0.01, 0.03, sz / 2 - 0.01,
                { color: [0.55, 0.53, 0.48] });
            /* Brown water stains on the underside, kept as thin solid decals. */
            if (ctx.rng() < 0.24) {
                const stains = 1 + Math.floor(ctx.rng() * 3);
                for (let k = 0; k < stains; k++) {
                    const rx = (0.12 + ctx.rng() * 0.28) * sx;
                    const rz = (0.10 + ctx.rng() * 0.25) * sz;
                    const ox = (ctx.rng() - 0.5) * sx * 0.55;
                    const oz = (ctx.rng() - 0.5) * sz * 0.55;
                    batch.box('ceiling_tile', cx + ox, c.y - 0.032, cz + oz, rx, 0.0015, rz,
                        { yaw: ctx.rng() * TAU,
                          color: [0.26 + ctx.rng() * 0.10, 0.17 + ctx.rng() * 0.07, 0.08 + ctx.rng() * 0.04] });
                }
            }
            /* T-bar edges */
            batch.box('metal_paint', cx, c.y - 0.045, c.z0 + j * sz, sx / 2, 0.02, 0.02,
                { color: [0.38, 0.39, 0.38] });
            batch.box('metal_paint', c.x0 + i * sx, c.y - 0.045, cz, 0.02, 0.02, sz / 2,
                { color: [0.38, 0.39, 0.38] });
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
    const batch = ctx.batch, group = ctx.group, G = ctx.G;
    const x = L.x, y = L.y, z = L.z;
    batch.box('metal_paint', x, y + 0.07, z, 0.62, 0.05, 0.16, { color: [0.70, 0.70, 0.72] });
    batch.box('metal_paint', x, y + 0.02, z, 0.58, 0.02, 0.12, { color: [0.40, 0.40, 0.42] });
    const tubeMat = G.gfx.world.lampGlow(L.color, 2.2);
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.10, 8), tubeMat);
    tube.rotation.z = PI / 2;
    tube.position.set(x, y - 0.01, z);
    tube.castShadow = false;
    group.add(tube);
    /* The middle corridor fitting is on the failing emergency circuit. */
    const corridorFlicker = (L.x === 33 && L.z === -10) ? 0.75 : (L.flicker || 0);
    if (ctx.tubes) ctx.tubes.push({ mesh: tube, phase: (x + z) * 0.37, flicker: corridorFlicker });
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
/* ---------------------------------------------------- constructed retail ---- */
function buildEmergencyDressing (ctx) {
    const batch = ctx.batch, G = ctx.G;

    function exitSign (x, y, z, yaw, label) {
        const nx = Math.sin(yaw), nz = Math.cos(yaw);
        const alongX = Math.abs(nx) < 0.5;
        const bx = x - nx * 0.035, bz = z - nz * 0.035;
        batch.box('metal_paint', bx, y, bz, 0.43, 0.18, 0.025,
            { yaw: yaw, color: [0.12, 0.10, 0.10] });
        ctx.emissive(x - nx * 0.018, y, z - nz * 0.018,
            alongX ? 0.38 : 0.012, 0.135, alongX ? 0.012 : 0.38,
            0xff2222, 2.4);
        textPanel(ctx, label || 'EXIT', x, y, z, yaw, 0.76, 0.28, '#761010', '#ffe2d8');
    }

    /* Two supermarket exits, plus the hospital entrance and side exit. */
    exitSign(-10.72, 3.35, 36, -PI / 2, 'EXIT');
    exitSign(-37.82, 2.95, 43.7, PI / 2, 'EXIT');
    exitSign(10.72, 3.30, -10, PI / 2, 'EXIT');
    exitSign(35, 2.95, -23.82, 0, 'EXIT');

    /* Red pilot lamps beside the two failing supermarket fluorescent circuits. */
    const emergency = [
        { x: -16, y: 4.2, z: 34 },
        { x: -18, y: 4.2, z: 44 }
    ];
    for (let i = 0; i < emergency.length; i++) {
        const L = emergency[i];
        batch.box('metal_paint', L.x + 0.48, L.y + 0.02, L.z, 0.10, 0.055, 0.08,
            { color: [0.20, 0.16, 0.14], bevel: 0.008 });
        ctx.emissive(L.x + 0.48, L.y - 0.035, L.z, 0.055, 0.035, 0.045, 0xff3322, 3.0);
    }

    /* A warm battery lantern on a dedicated crate in the storeroom. */
    const cx = -35.8, cz = 46.5, gy = groundY(G, cx, cz);
    batch.box('plywood', cx, gy + 0.375, cz, 0.45, 0.375, 0.45,
        { color: [0.48, 0.34, 0.19], bevel: 0.012 });
    for (let i = 0; i < 3; i++) {
        batch.box('wood_planks', cx, gy + 0.10 + i * 0.27, cz + 0.455,
            0.43, 0.035, 0.012, { color: [0.34, 0.23, 0.13] });
    }
    G.physics.addBox({
        x: cx, y: gy + 0.375, z: cz, hx: 0.45, hy: 0.375, hz: 0.45,
        mat: 'wood', nav: true
    });
    const ly = gy + 0.75;
    batch.box('metal_paint', cx, ly + 0.035, cz, 0.20, 0.035, 0.20,
        { color: [0.18, 0.16, 0.12], bevel: 0.008 });
    ctx.emissive(cx, ly + 0.20, cz, 0.115, 0.14, 0.115, 0xffb45c, 3.4);
    batch.box('metal_paint', cx, ly + 0.36, cz, 0.17, 0.035, 0.17,
        { color: [0.24, 0.21, 0.15], bevel: 0.006 });
    for (let sx = -1; sx <= 1; sx += 2) {
        for (let sz = -1; sz <= 1; sz += 2) {
            batch.cyl('metal_paint', [cx + sx * 0.13, ly + 0.05, cz + sz * 0.13],
                [cx + sx * 0.13, ly + 0.36, cz + sz * 0.13], 0.012, 0.012, 6,
                { color: [0.32, 0.29, 0.20] });
        }
    }
    batch.cyl('metal_paint', [cx - 0.11, ly + 0.43, cz], [cx + 0.11, ly + 0.43, cz],
        0.014, 0.014, 6, { color: [0.38, 0.34, 0.24] });
    batch.cyl('metal_paint', [cx - 0.11, ly + 0.36, cz], [cx - 0.11, ly + 0.43, cz],
        0.012, 0.012, 6, { color: [0.38, 0.34, 0.24] });
    batch.cyl('metal_paint', [cx + 0.11, ly + 0.36, cz], [cx + 0.11, ly + 0.43, cz],
        0.012, 0.012, 6, { color: [0.38, 0.34, 0.24] });
}

/* Runtime-painted sign, used for aisle and hospital wayfinding. No image assets. */
function textPanel (ctx, text, x, y, z, yaw, w, h, bg, fg) {
    const cv = document.createElement('canvas');
    cv.width = 512; cv.height = 128;
    const c = cv.getContext('2d');
    c.fillStyle = bg || '#173c32';
    c.fillRect(0, 0, 512, 128);
    c.strokeStyle = 'rgba(220,235,215,0.55)';
    c.lineWidth = 7;
    c.strokeRect(7, 7, 498, 114);
    c.fillStyle = fg || '#e8f0df';
    c.font = 'bold 52px Arial, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, 256, 68, 480);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = yaw || 0;
    mesh.renderOrder = 2;
    ctx.group.add(mesh);
    return mesh;
}

/* A box transformed by a full yaw/pitch frame, used for the toppled gondola. */
function tiltedBox (batch, layer, x, y, z, yaw, pitch, lx, ly, lz, hx, hy, hz, color) {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
    const off = new THREE.Vector3(lx, ly, lz).applyQuaternion(q);
    const m = new THREE.Matrix4().compose(
        new THREE.Vector3(x + off.x, y + off.y, z + off.z), q,
        new THREE.Vector3(hx * 2, hy * 2, hz * 2));
    batch.geom(layer, geo, m, { color: color || [1, 1, 1], grime: 0.15 });
    geo.dispose();
}

function prodBox (ctx, cx, cz, py, baseY, ox, oy, oz, hx, hy, hz, col, opts) {
    const p = lw(cx, cz, py, ox, oz);
    const o = Object.assign({ yaw: py, color: col }, opts || {});
    ctx.batch.box('plywood', p[0], baseY + oy, p[1], hx, hy, hz, o);
}

function prodCyl (ctx, cx, cz, py, baseY, r, h, ox, oy, oz, col, seg) {
    const p = lw(cx, cz, py, ox, oz);
    ctx.batch.cyl('metal_paint', [p[0], baseY + oy - h / 2, p[1]],
        [p[0], baseY + oy + h / 2, p[1]], r, r, seg || 8, { color: col, caps: true });
}

/* Eight product families: carton, can, bottle, bag, jar, tray, tall carton and
   window box. Every family has a coloured front label and a second detail. */
function gondolaProduct (ctx, cx, cz, py, baseY, shape, col, scale) {
    const s = scale || 1;
    const label = [Math.min(1, col[0] + 0.25), Math.min(1, col[1] + 0.25), Math.min(1, col[2] + 0.25)];
    const dark = [0.12, 0.14, 0.15];
    const metal = [0.62, 0.64, 0.65];
    const k = shape % 8;
    if (k === 0) {
        prodBox(ctx, cx, cz, py, baseY, 0, 0.105 * s, 0, 0.052 * s, 0.105 * s, 0.043 * s, col, { bevel: 0.005 * s });
        prodBox(ctx, cx, cz, py, baseY, 0, 0.105 * s, 0.044 * s, 0.040 * s, 0.060 * s, 0.003 * s, label);
        prodBox(ctx, cx, cz, py, baseY, 0, 0.213 * s, 0, 0.055 * s, 0.008 * s, 0.045 * s, [0.55, 0.48, 0.36]);
    } else if (k === 1) {
        prodCyl(ctx, cx, cz, py, baseY, 0.038 * s, 0.12 * s, 0, 0.06 * s, 0, col, 8);
        prodCyl(ctx, cx, cz, py, baseY, 0.039 * s, 0.007 * s, 0, 0.121 * s, 0, metal, 8);
        prodCyl(ctx, cx, cz, py, baseY, 0.039 * s, 0.007 * s, 0, 0.004 * s, 0, [0.45, 0.47, 0.48], 8);
        prodBox(ctx, cx, cz, py, baseY, 0, 0.065 * s, 0.039 * s, 0.045 * s, 0.060 * s, 0.003 * s, label);
    } else if (k === 2) {
        prodCyl(ctx, cx, cz, py, baseY, 0.034 * s, 0.14 * s, 0, 0.07 * s, 0, col, 8);
        prodCyl(ctx, cx, cz, py, baseY, 0.025 * s, 0.035 * s, 0, 0.157 * s, 0, col, 8);
        prodCyl(ctx, cx, cz, py, baseY, 0.013 * s, 0.050 * s, 0, 0.200 * s, 0, col, 7);
        prodCyl(ctx, cx, cz, py, baseY, 0.016 * s, 0.012 * s, 0, 0.231 * s, 0, [0.30, 0.28, 0.18], 7);
        prodBox(ctx, cx, cz, py, baseY, 0, 0.075 * s, 0.035 * s, 0.042 * s, 0.060 * s, 0.003 * s, label);
    } else if (k === 3) {
        prodBox(ctx, cx, cz, py, baseY, 0, 0.095 * s, 0, 0.060 * s, 0.095 * s, 0.032 * s, col, { bevel: 0.012 * s });
        prodBox(ctx, cx, cz, py, baseY, 0, 0.150 * s, 0, 0.055 * s, 0.014 * s, 0.025 * s, [0.42, 0.36, 0.26]);
        prodBox(ctx, cx, cz, py, baseY, 0, 0.090 * s, 0.033 * s, 0.045 * s, 0.055 * s, 0.003 * s, label);
    } else if (k === 4) {
        prodCyl(ctx, cx, cz, py, baseY, 0.043 * s, 0.095 * s, 0, 0.047 * s, 0, col, 10);
        prodCyl(ctx, cx, cz, py, baseY, 0.045 * s, 0.014 * s, 0, 0.102 * s, 0, metal, 10);
        prodBox(ctx, cx, cz, py, baseY, 0, 0.050 * s, 0.044 * s, 0.050 * s, 0.050 * s, 0.003 * s, label);
    } else if (k === 5) {
        prodBox(ctx, cx, cz, py, baseY, 0, 0.016 * s, 0, 0.072 * s, 0.032 * s, 0.052 * s, col, { bevel: 0.004 * s });
        prodBox(ctx, cx, cz, py, baseY, 0, 0.020 * s, 0.053 * s, 0.060 * s, 0.018 * s, 0.003 * s, label);
        prodBox(ctx, cx, cz, py, baseY, 0, 0.040 * s, 0, 0.050 * s, 0.018 * s, 0.035 * s, [0.72, 0.68, 0.52]);
    } else if (k === 6) {
        prodBox(ctx, cx, cz, py, baseY, 0, 0.085 * s, 0, 0.048 * s, 0.170 * s, 0.038 * s, col, { bevel: 0.004 * s });
        prodBox(ctx, cx, cz, py, baseY, 0, 0.090 * s, 0.040 * s, 0.038 * s, 0.100 * s, 0.003 * s, label);
        prodBox(ctx, cx, cz, py, baseY, 0.049 * s, 0.085 * s, 0, 0.003 * s, 0.140 * s, 0.030 * s, dark);
    } else {
        prodBox(ctx, cx, cz, py, baseY, 0, 0.065 * s, 0, 0.060 * s, 0.130 * s, 0.045 * s, col, { bevel: 0.005 * s });
        prodBox(ctx, cx, cz, py, baseY, 0, 0.085 * s, 0.046 * s, 0.040 * s, 0.055 * s, 0.004 * s, dark);
        prodBox(ctx, cx, cz, py, baseY, 0, 0.030 * s, 0.046 * s, 0.045 * s, 0.020 * s, 0.004 * s, label);
    }
}

/* Small helper kept separate so spill code does not allocate Vector3s. */
function batchCylBetween (batch, ax, ay, az, bx, by, bz, r, col, seg) {
    batch.cyl('metal_paint', [ax, ay, az], [bx, by, bz], r, r, seg || 8, { color: col, caps: true });
}

function spillProduct (ctx, x, z, yaw, gy, shape, col, rng) {
    const py = yaw + rng() * TAU;
    const k = shape % 3;
    if (k === 0) {
        const len = 0.12;
        batchCylBetween(ctx.batch, x, gy + 0.035, z, x + Math.cos(py) * len, gy + 0.035, z + Math.sin(py) * len,
            0.035, col, 8);
    } else if (k === 1) {
        const len = 0.18;
        batchCylBetween(ctx.batch, x, gy + 0.035, z, x + Math.cos(py) * len, gy + 0.035, z + Math.sin(py) * len,
            0.030, col, 8);
        batchCylBetween(ctx.batch, x + Math.cos(py) * len, gy + 0.035, z + Math.sin(py) * len,
            x + Math.cos(py) * (len + 0.05), gy + 0.035, z + Math.sin(py) * (len + 0.05), 0.013, col, 7);
    } else {
        ctx.batch.box('plywood', x, gy + 0.025, z, 0.060, 0.025, 0.045,
            { yaw: py, color: col, bevel: 0.005 });
        ctx.batch.box('cloth', x + Math.cos(py) * 0.02, gy + 0.052, z - Math.sin(py) * 0.02,
            0.040, 0.003, 0.025, { yaw: py, color: [0.85, 0.82, 0.68] });
    }
}

function populateGondola (ctx, item, baseY, side, shelfD) {
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 16;
    const rng = ctx.rng;
    const slots = Math.max(4, Math.floor((w - 0.3) / 0.19));
    const fill = 0.55 + (item.fill === undefined ? 0 : (item.fill - 0.6) * 0.10);
    const innerZ = 0.02;
    for (let i = 0; i < slots; i++) {
        if (rng() > fill || i % 19 === 7) continue;
        const lx = -w / 2 + 0.16 + i * 0.19;
        /* Stock sits behind the price rail and in front of the centre panel. */
        const lz = side * (innerZ + 0.12 + rng() * 0.08);
        const p = lw(x, z, yaw, lx, lz);
        const shape = Math.floor(rng() * 8);
        const col = PALETTE[Math.floor(rng() * PALETTE.length)];
        const scale = 0.82 + rng() * 0.30;
        if (rng() < 0.075) {
            spillProduct(ctx, p[0], p[1], yaw, baseY, shape, col, rng);
        } else {
            gondolaProduct(ctx, p[0], p[1], yaw + (side < 0 ? PI : 0), baseY, shape, col, scale);
        }
    }
}

/* A real double-sided gondola: plinth, perforated centre panel, uprights,
   five 45 cm shelves per side, price rails/tags and a 60 % tidy fill. */
function gondola (ctx, item) {
    if (item.fallen) return fallenGondola(ctx, item);
    const G = ctx.G, batch = ctx.batch;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 16, d = item.d || 0.9, h = item.h || 1.9;
    const gy = groundY(G, x, z);
    const shelfD = 0.42;
    const innerZ = 0.02;
    const outerZ = innerZ + shelfD;
    const metal = 'metal_paint';
    const powder = [0.72, 0.73, 0.72];
    const powderDark = [0.43, 0.46, 0.45];
    const rail = [0.88, 0.87, 0.80];
    const dark = [0.12, 0.14, 0.15];
    const lb = function (layer, lx, ly, lz, hx, hy, hz, opts) {
        lbox(batch, layer, x, z, yaw, lx, gy + ly, lz, hx, hy, hz, opts);
    };

    lb(metal, 0, 0.075, 0, w / 2, 0.075, d / 2, { color: dark, bevel: 0.008 });
    lb(metal, 0, 0.15, 0, w / 2, 0.025, d / 2, { color: powderDark });

    /* Only the centre has a back panel: an open perforated steel grid at z=0.
       There is deliberately no sheet behind either aisle-facing shelf row. */
    const panelBottom = 0.18, panelTop = h - 0.05;
    const panelH = Math.max(0.2, panelTop - panelBottom);
    const nv = Math.max(2, Math.round(w / 0.34));
    for (let i = 0; i <= nv; i++) {
        const lx = -w / 2 + i * w / nv;
        lb(metal, lx, (panelBottom + panelTop) / 2, 0, 0.012, panelH / 2, 0.014,
            { color: powderDark });
    }
    const nh = Math.max(2, Math.round(panelH / 0.25));
    for (let j = 0; j <= nh; j++) {
        const ly = panelBottom + j * panelH / nh;
        lb(metal, 0, ly, 0, w / 2, 0.010, 0.014, { color: powderDark });
    }
    lb(metal, 0, panelBottom, 0, w / 2, 0.025, 0.025, { color: powderDark });
    lb(metal, 0, panelTop, 0, w / 2, 0.025, 0.025, { color: powderDark });

    const stations = Math.max(1, Math.round(w / 4));
    for (let i = 0; i <= stations; i++) {
        const lx = -w / 2 + 0.035 + i * (w - 0.07) / stations;
        for (let s = -1; s <= 1; s += 2) {
            lb(metal, lx, h / 2, s * (d / 2 - 0.03), 0.026, h / 2, 0.026, { color: powderDark });
            lb(metal, lx, 0.035, s * (d / 2 - 0.03), 0.050, 0.035, 0.050, { color: dark });
        }
    }

    /* Five 42 cm boards per side, off-white price rails and coloured labels. */
    const shelfSpan = Math.max(0.5, h - 0.62);
    for (let i = 0; i < 5; i++) {
        const sy = 0.27 + i * shelfSpan / 4;
        for (let side = -1; side <= 1; side += 2) {
            const sz = side * (innerZ + shelfD / 2);
            lb(metal, 0, sy, sz, w / 2, 0.018, shelfD / 2, { color: powder, bevel: 0.004 });
            lb(metal, 0, sy + 0.035, side * (outerZ + 0.006), w / 2, 0.032, 0.008,
                { color: rail, bevel: 0.002 });
            const tags = Math.max(2, Math.floor(w / 0.8));
            for (let j = 0; j < tags; j++) {
                const tx = -w / 2 + 0.12 + j * (w - 0.24) / Math.max(1, tags - 1);
                const labelCol = PALETTE[(i * 3 + j * 5 + (side > 0 ? 0 : 1)) % PALETTE.length];
                lb('cloth', tx, sy + 0.041, side * (outerZ + 0.012), 0.065, 0.020, 0.003,
                    { color: labelCol });
            }
            populateGondola(ctx, item, gy + sy + 0.022, side, shelfD);
        }
    }

    /* Light-grey end caps with a framed poster and three stocked bottle shelves. */
    for (let e = -1; e <= 1; e += 2) {
        lb(metal, e * (w / 2 + 0.012), h / 2, 0, 0.018, h / 2, d / 2,
            { color: powder, bevel: 0.006 });
        lb(metal, e * (w / 2 + 0.034), h * 0.82, 0, 0.012, 0.22, d * 0.34,
            { color: dark });
        lb('cloth', e * (w / 2 + 0.047), h * 0.82, 0, 0.004, 0.18, d * 0.30,
            { color: [0.82, 0.78, 0.62] });
        for (let k = 0; k < 3; k++) {
            lb('cloth', e * (w / 2 + 0.052), h * 0.82 + (k - 1) * 0.07, 0,
                0.003, 0.022, d * 0.22,
                { color: PALETTE[(k * 3 + (e > 0 ? 1 : 0)) % PALETTE.length] });
        }
        for (let j = 0; j < 3; j++) {
            const sy = 0.30 + j * 0.38;
            lb(metal, e * (w / 2 + 0.12), sy, 0, 0.12, 0.016, d * 0.38,
                { color: powder, bevel: 0.004 });
            for (let k = 0; k < 4; k++) {
                const zz = -d * 0.27 + k * d * 0.18;
                const col = PALETTE[(j * 4 + k + (e > 0 ? 1 : 0)) % PALETTE.length];
                prodCyl(ctx, x, z, yaw, gy, 0.030, 0.15, e * (w / 2 + 0.13), sy + 0.095, zz, col, 8);
                prodCyl(ctx, x, z, yaw, gy, 0.014, 0.05, e * (w / 2 + 0.13), sy + 0.190, zz, col, 7);
                prodCyl(ctx, x, z, yaw, gy, 0.016, 0.018, e * (w / 2 + 0.13), sy + 0.224, zz,
                    [0.55, 0.57, 0.58], 7);
            }
        }
    }
    lb(metal, 0, h, 0, w / 2, 0.025, d / 2, { color: powder });

    const rng = ctx.rng;
    const spills = 10 + Math.floor(rng() * 8);
    for (let i = 0; i < spills; i++) {
        const side = rng() < 0.5 ? -1 : 1;
        const lx = (rng() - 0.5) * w;
        const lz = side * (d / 2 + 0.15 + rng() * 0.55);
        const p = lw(x, z, yaw, lx, lz);
        const sy = groundY(G, p[0], p[1]);
        spillProduct(ctx, p[0], p[1], yaw, sy, Math.floor(rng() * 8), PALETTE[Math.floor(rng() * PALETTE.length)], rng);
    }
    /* d/2, not d/2 + padding: adjacent 3.1 m rows leave the full 2.2 m aisle. */
    lcol(G, x, z, yaw, 0, gy + h / 2, 0, w / 2, h / 2, d / 2, 'metal', false);
}

function fallenGondola (ctx, item) {
    const G = ctx.G, batch = ctx.batch;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 5, d = item.d || 0.9, h = item.h || 1.9;
    const gy = groundY(G, x, z);
    const tilt = 1.22;
    const steel = [0.34, 0.37, 0.39], dark = [0.15, 0.17, 0.18];
    tiltedBox(batch, 'metal_paint', x, gy, z, yaw, tilt, 0, h / 2, 0, w / 2, h / 2, 0.025, dark);
    for (let i = 0; i < 5; i++) {
        const sy = 0.27 + i * Math.max(0.5, h - 0.55) / 4;
        for (let side = -1; side <= 1; side += 2) {
            tiltedBox(batch, 'metal_paint', x, gy, z, yaw, tilt, 0, sy, side * 0.24, w / 2, 0.016, 0.225, steel);
        }
    }
    for (let i = 0; i < 3; i++) {
        const lx = -w / 2 + i * w / 2;
        for (let side = -1; side <= 1; side += 2) {
            tiltedBox(batch, 'metal_paint', x, gy, z, yaw, tilt, lx, h / 2, side * (d / 2 - 0.02), 0.032, h / 2, 0.032, steel);
        }
    }
    const rng = ctx.rng;
    for (let i = 0; i < 28; i++) {
        const lx = (rng() - 0.5) * (w + 1.0);
        const lz = (rng() - 0.5) * 3.0 + 0.4;
        const p = lw(x, z, yaw, lx, lz);
        const sy = groundY(G, p[0], p[1]);
        spillProduct(ctx, p[0], p[1], yaw, sy, Math.floor(rng() * 8), PALETTE[Math.floor(rng() * PALETTE.length)], rng);
    }
    lcol(G, x, z, yaw, 0, gy + 0.38, 0.55, w / 2, 0.38, 0.85, 'metal', true);
}

/* Glass-door freezer cabinet, with a dark interior, four shelves and stock. */
function freezerCabinet (ctx, item) {
    const G = ctx.G, batch = ctx.batch;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 4.5, d = item.d || 0.8, h = item.h || 2.2;
    const gy = groundY(G, x, z);
    const front = -d / 2 - 0.012;
    const white = [0.78, 0.80, 0.81], dark = [0.12, 0.15, 0.17], steel = [0.42, 0.45, 0.47];
    const lb = function (layer, lx, ly, lz, hx, hy, hz, opts) {
        lbox(batch, layer, x, z, yaw, lx, gy + ly, lz, hx, hy, hz, opts);
    };
    lb('metal_paint', 0, 0.10, 0, w / 2, 0.10, d / 2, { color: steel, bevel: 0.015 });
    lb('metal_paint', 0, h - 0.06, 0, w / 2, 0.06, d / 2, { color: white, bevel: 0.015 });
    lb('metal_paint', 0, h / 2, d / 2 - 0.035, w / 2, h / 2, 0.035, { color: white });
    lb('metal_paint', 0, h / 2, d / 2 - 0.09, w / 2, h / 2, 0.020, { color: dark });
    for (let s = -1; s <= 1; s += 2) {
        lb('metal_paint', s * (w / 2 - 0.035), h / 2, 0, 0.035, h / 2, d / 2, { color: white });
    }
    for (let i = 0; i < 4; i++) {
        const sy = 0.35 + i * 0.43;
        lb('metal_paint', 0, sy, 0, w / 2 - 0.08, 0.018, d / 2 - 0.10, { color: steel });
        for (let j = 0; j < 12; j++) {
            const lx = -w / 2 + 0.25 + j * (w - 0.5) / 11;
            const p = lw(x, z, yaw, lx, -0.12);
            const col = PALETTE[Math.floor(ctx.rng() * PALETTE.length)];
            gondolaProduct(ctx, p[0], p[1], yaw + PI, gy + sy + 0.02,
                Math.floor(ctx.rng() * 8), col, 0.82 + ctx.rng() * 0.20);
        }
    }
    for (let k = -1; k <= 1; k += 2) {
        const dx = k * w / 4, dw = w / 2;
        const p = lw(x, z, yaw, dx, front);
        ctx.glass.addBox(p[0], gy + h * 0.52, p[1], dw / 2 - 0.045, h * 0.42, 0.012, yaw);
        for (let e = -1; e <= 1; e += 2) {
            lb('metal_paint', dx + e * dw / 2, h * 0.52, front, 0.025, h * 0.43, 0.025, { color: steel });
        }
        for (let e = 0; e < 2; e++) {
            const yy = e === 0 ? 0.10 * h : 0.94 * h;
            lb('metal_paint', dx, yy, front, dw / 2, 0.025, 0.025, { color: steel });
        }
        const hx = dx + (k < 0 ? dw / 2 - 0.07 : -dw / 2 + 0.07);
        lb('metal_paint', hx, h * 0.50, front - 0.045, 0.018, 0.16, 0.018, { color: [0.72, 0.74, 0.75] });
    }
    const tp = lw(x, z, yaw, 0, front - 0.035);
    ctx.emissive(tp[0], gy + h - 0.12, tp[1], 0.18, 0.045, 0.008, 0x66ccff, 1.5);
    G.physics.addBox({ x: x, y: gy + h / 2, z: z, hx: w / 2, hy: h / 2, hz: d / 2, yaw: yaw, mat: 'metal', nav: true });
}

/* Checkout with a ridged belt, scanner arch, red scan line, monitor and printer. */
function checkoutDesk (ctx, item) {
    const G = ctx.G, batch = ctx.batch;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 2.0, d = item.d || 0.7, h = item.h || 1.0;
    const gy = groundY(G, x, z);
    const lb = function (layer, lx, ly, lz, hx, hy, hz, opts) {
        lbox(batch, layer, x, z, yaw, lx, gy + ly, lz, hx, hy, hz, opts);
    };
    lb('metal_paint', 0, h / 2, 0, w / 2, h / 2, d / 2, { color: [0.28, 0.30, 0.32], bevel: 0.015 });
    lb('metal_paint', 0, h + 0.02, 0, w / 2, 0.02, d / 2, { color: [0.62, 0.64, 0.65] });
    lb('rubber', -w * 0.12, h + 0.045, 0, w * 0.34, 0.015, d / 2 - 0.06, { color: [0.08, 0.09, 0.10] });
    for (let i = 0; i < 9; i++) {
        const lx = -w * 0.40 + i * w * 0.70 / 8;
        lb('rubber', lx, h + 0.063, 0, 0.012, 0.008, d / 2 - 0.08, { color: [0.16, 0.17, 0.18] });
    }
    const sx = -w * 0.15;
    lb('metal_paint', sx, h + 0.16, -d * 0.32, 0.025, 0.16, 0.025, { color: [0.35, 0.37, 0.39] });
    lb('metal_paint', sx, h + 0.16, d * 0.32, 0.025, 0.16, 0.025, { color: [0.35, 0.37, 0.39] });
    lb('metal_paint', sx, h + 0.32, 0, 0.040, 0.025, d * 0.34, { color: [0.35, 0.37, 0.39] });
    const sp = lw(x, z, yaw, sx, 0);
    ctx.emissive(sp[0], gy + h + 0.30, sp[1], 0.035, 0.008, d * 0.30, 0xff3322, 1.8);
    const mp = lw(x, z, yaw, w * 0.32, -0.05);
    lb('metal_paint', w * 0.32, h + 0.16, -0.05, 0.025, 0.14, 0.025, { color: [0.30, 0.32, 0.34] });
    lb('metal_paint', w * 0.32, h + 0.34, -0.05, 0.14, 0.10, 0.025, { color: [0.12, 0.14, 0.16] });
    ctx.emissive(mp[0], gy + h + 0.36, mp[1], 0.11, 0.075, 0.008, 0x66ccff, 1.2);
    lb('metal_paint', w * 0.40, h + 0.09, 0.12, 0.10, 0.07, 0.08, { color: [0.48, 0.50, 0.51] });
    lb('cloth', w * 0.40, h + 0.17, 0.12, 0.07, 0.008, 0.05, { color: [0.82, 0.82, 0.78] });
    for (let s = -1; s <= 1; s += 2) {
        lb('metal_paint', s * (w / 2 - 0.05), h + 0.18, 0, 0.020, 0.16, d / 2, { color: [0.68, 0.70, 0.71] });
    }
    lcol(G, x, z, yaw, 0, gy + h / 2, 0, w / 2, h / 2, d / 2, 'metal', true);
}

/* --------------------------------------------------------- hospital props ---- */
/* A subdivided, deterministically rumpled sheet; merged into the world batch. */
function rumpledSheet (ctx, x, z, yaw, y, w, d, color, seed) {
    const geo = new THREE.PlaneGeometry(w, d, 5, 8);
    geo.rotateX(-PI / 2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
        const px = p.getX(i), pz = p.getZ(i);
        p.setY(i, Math.sin(px * 19 + seed) * 0.008 + Math.sin(pz * 13 + seed * 2.1) * 0.010 + Math.sin((px + pz) * 31 + seed) * 0.004);
    }
    geo.computeVertexNormals();
    const q = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
    ctx.batch.geom('fabric', geo, m, { color: color, grime: 0.12 });
    geo.dispose();
}

/* Gurney / stretcher with a mattress, pillow, rumpled linen, side rails and
   four swivel wheels. Used by both hospital and evacuation-tent furniture. */
function gurney (ctx, item) {
    const G = ctx.G, batch = ctx.batch;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 0.8, d = item.d || 2.0, h = item.h || 0.7;
    const gy = groundY(G, x, z);
    const lb = function (layer, lx, ly, lz, hx, hy, hz, opts) {
        lbox(batch, layer, x, z, yaw, lx, gy + ly, lz, hx, hy, hz, opts);
    };
    lb('metal_paint', 0, h - 0.08, 0, w / 2, 0.035, d / 2, { color: [0.52, 0.55, 0.57], bevel: 0.01 });
    lb('fabric', 0, h + 0.01, 0, w / 2 - 0.04, 0.07, d / 2 - 0.04, { color: [0.68, 0.72, 0.72], bevel: 0.02 });
    rumpledSheet(ctx, x, z, yaw, gy + h + 0.085, w * 0.88, d * 0.88, [0.78, 0.80, 0.78], x * 0.7 + z * 0.3);
    lb('fabric', 0, h + 0.10, -d * 0.32, w * 0.32, 0.06, d * 0.10, { color: [0.86, 0.86, 0.80], bevel: 0.025 });
    const bp = lw(x, z, yaw, 0, d * 0.25);
    rumpledSheet(ctx, bp[0], bp[1], yaw, gy + h + 0.095, w * 0.90, d * 0.42, [0.20, 0.38, 0.40], x * 0.4 - z * 0.2);
    const ax = Math.cos(yaw) * 0.035, az = -Math.sin(yaw) * 0.035;
    for (let sx = -1; sx <= 1; sx += 2) {
        for (let sz = -1; sz <= 1; sz += 2) {
            const p = lw(x, z, yaw, sx * (w / 2 - 0.06), sz * (d / 2 - 0.15));
            batch.cyl('metal_paint', [p[0], gy + 0.10, p[1]], [p[0], gy + h - 0.08, p[1]], 0.018, 0.018, 6, { color: [0.48, 0.50, 0.52] });
            batch.cyl('rubber', [p[0] - ax, gy + 0.07, p[1] - az], [p[0] + ax, gy + 0.07, p[1] + az], 0.065, 0.065, 10, { color: [0.07, 0.075, 0.08] });
        }
        const a = lw(x, z, yaw, sx * (w / 2 - 0.02), -d * 0.35);
        const b = lw(x, z, yaw, sx * (w / 2 - 0.02), d * 0.35);
        batch.cyl('metal_paint', [a[0], gy + h + 0.18, a[1]], [b[0], gy + h + 0.18, b[1]], 0.015, 0.015, 6, { color: [0.58, 0.60, 0.62] });
    }
    G.physics.addBox({ x: x, y: gy + h / 2, z: z, hx: w / 2, hy: h / 2, hz: d / 2, yaw: yaw, mat: 'metal', climb: true, nav: true });
}

function wheelchair (ctx, x, z, yaw) {
    const G = ctx.G, batch = ctx.batch;
    const gy = groundY(G, x, z);
    const lb = function (layer, lx, ly, lz, hx, hy, hz, opts) {
        lbox(batch, layer, x, z, yaw, lx, gy + ly, lz, hx, hy, hz, opts);
    };
    const cp = function (layer, x1, y1, z1, x2, y2, z2, r, col, seg) {
        const a = lw(x, z, yaw, x1, z1), b = lw(x, z, yaw, x2, z2);
        batch.cyl(layer, [a[0], gy + y1, a[1]], [b[0], gy + y2, b[1]], r, r, seg || 8, { color: col, caps: true });
    };
    const metal = [0.42, 0.45, 0.47], fabric = [0.16, 0.20, 0.24], rubber = [0.055, 0.06, 0.065];
    lb('metal_paint', 0, 0.48, 0, 0.34, 0.035, 0.32, { color: metal });
    lb('fabric', 0, 0.515, 0, 0.32, 0.035, 0.30, { color: fabric, bevel: 0.015 });
    lb('fabric', 0, 0.78, -0.28, 0.32, 0.28, 0.035, { color: fabric, bevel: 0.015 });
    for (let s = -1; s <= 1; s += 2) {
        cp('metal_paint', s * 0.32, 0.10, 0.35, s * 0.32, 0.55, -0.25, 0.018, metal, 6);
        cp('metal_paint', s * 0.32, 0.55, -0.25, s * 0.32, 0.95, -0.34, 0.018, metal, 6);
        cp('metal_paint', s * 0.32, 0.95, -0.34, s * 0.32, 0.95, -0.43, 0.022, [0.12, 0.13, 0.14], 6);
        cp('rubber', s * 0.38 - 0.035, 0.32, 0, s * 0.38 + 0.035, 0.32, 0, 0.14, rubber, 12);
        cp('metal_paint', s * 0.38 - 0.045, 0.32, 0, s * 0.38 + 0.045, 0.32, 0, 0.045, metal, 8);
        cp('rubber', s * 0.27 - 0.025, 0.10, 0.34, s * 0.27 + 0.025, 0.10, 0.34, 0.060, rubber, 8);
        cp('metal_paint', s * 0.25, 0.18, 0.30, s * 0.25, 0.10, 0.52, 0.015, metal, 6);
    }
    lb('metal_paint', 0, 0.16, 0.50, 0.25, 0.025, 0.10, { color: metal });
    lb('fabric', 0, 0.19, 0.50, 0.23, 0.025, 0.08, { color: fabric });
    G.physics.addBox({ x: x, y: gy + 0.45, z: z, hx: 0.45, hy: 0.45, hz: 0.50, yaw: yaw, mat: 'metal', nav: true });
}

function medicineCabinet (ctx, x, z, yaw) {
    const G = ctx.G, batch = ctx.batch;
    const y = 1.45, w = 0.65, h = 0.90, d = 0.18;
    const lb = function (layer, lx, ly, lz, hx, hy, hz, opts) {
        lbox(batch, layer, x, z, yaw, lx, ly, lz, hx, hy, hz, opts);
    };
    lb('metal_paint', 0, y, 0, w / 2, h / 2, d / 2, { color: [0.72, 0.75, 0.76], bevel: 0.015 });
    const p = lw(x, z, yaw, 0, d / 2 + 0.012);
    ctx.glass.addBox(p[0], y, p[1], w / 2 - 0.04, h / 2 - 0.05, 0.012, yaw);
    lb('cloth', 0, y + 0.12, d / 2 + 0.025, 0.035, 0.12, 0.008, { color: [0.65, 0.04, 0.03] });
    lb('cloth', 0, y + 0.12, d / 2 + 0.025, 0.12, 0.035, 0.008, { color: [0.65, 0.04, 0.03] });
    for (let i = 0; i < 3; i++) {
        lb('metal_paint', 0, y - 0.25 + i * 0.25, 0, w / 2 - 0.05, 0.015, d / 2 - 0.03, { color: [0.45, 0.48, 0.50] });
    }
    for (let i = 0; i < 5; i++) {
        const bp = lw(x, z, yaw, -w * 0.35 + i * w * 0.175, 0);
        batch.cyl('metal_paint', [bp[0], y - 0.20, bp[1]], [bp[0], y - 0.08 + (i % 2) * 0.05, bp[1]],
            0.025, 0.025, 7, { color: i % 2 ? [0.20, 0.45, 0.60] : [0.75, 0.72, 0.58], caps: true });
    }
    G.physics.addBox({ x: x, y: y, z: z, hx: w / 2, hy: h / 2, hz: d / 2, yaw: yaw, mat: 'metal', nav: true });
    textPanel(ctx, 'MEDICINE', x + Math.sin(yaw) * 0.03, y + h / 2 + 0.22, z + Math.cos(yaw) * 0.03,
        yaw, 0.72, 0.18, '#e5e5dc', '#28333a');
}

function buildAisleSigns (ctx) {
    const batch = ctx.batch;
    const rows = [
        { z: 29.0, text: '1  FRESH' }, { z: 32.1, text: '2  PANTRY' },
        { z: 35.2, text: '3  HOUSEHOLD' }, { z: 38.3, text: '4  SEASONAL' },
        { z: 41.4, text: '5  STOCK' }
    ];
    for (let i = 0; i < rows.length; i++) {
        const r = rows[i], x = -23, z = r.z;
        for (let s = -1; s <= 1; s += 2) {
            batch.cyl('metal_paint', [x + s * 0.80, 4.55, z], [x + s * 0.80, 3.55, z],
                0.012, 0.012, 5, { color: [0.32, 0.34, 0.35], caps: false });
        }
        batch.box('metal_paint', x, 3.25, z, 1.20, 0.28, 0.035, { color: [0.08, 0.20, 0.16], bevel: 0.015 });
        textPanel(ctx, r.text, x, 3.25, z + 0.045, 0, 2.30, 0.50, '#173c32', '#e8f0df');
        textPanel(ctx, r.text, x, 3.25, z - 0.045, PI, 2.30, 0.50, '#173c32', '#e8f0df');
    }
}

/* Hospital storytelling and equipment. Existing p_bed instances receive real
   linen and rails; the additional equipment is placed against walls, leaving
   the 3 m corridor and all door approaches clear. */
function buildHospitalDressing (ctx) {
    const G = ctx.G, batch = ctx.batch, rng = ctx.rng;
    for (let i = 0; i < LEVEL.props.length; i++) {
        const p = LEVEL.props[i];
        if (p.model !== 'p_bed') continue;
        const yaw = p.yaw || 0;
        const gy = p.y !== undefined ? p.y : groundY(G, p.x, p.z);
        const lb = function (layer, lx, ly, lz, hx, hy, hz, opts) {
            lbox(batch, layer, p.x, p.z, yaw, lx, gy + ly, lz, hx, hy, hz, opts);
        };
        lb('metal_paint', 0, 0.50, 0, 0.45, 0.05, 1.02, { color: [0.48, 0.51, 0.53], bevel: 0.01 });
        lb('fabric', 0, 0.75, 0, 0.43, 0.07, 0.98, { color: [0.68, 0.72, 0.72], bevel: 0.025 });
        rumpledSheet(ctx, p.x, p.z, yaw, gy + 0.825, 0.82, 1.85, [0.78, 0.80, 0.78], p.x * 0.73 + p.z * 0.39);
        lb('fabric', 0, 0.85, -0.72, 0.30, 0.06, 0.18, { color: [0.86, 0.86, 0.80], bevel: 0.025 });
        const bp = lw(p.x, p.z, yaw, 0, 0.45);
        rumpledSheet(ctx, bp[0], bp[1], yaw, gy + 0.84, 0.84, 0.75, [0.20, 0.38, 0.40], p.x * 0.4 - p.z * 0.2);
        for (let s = -1; s <= 1; s += 2) {
            const a = lw(p.x, p.z, yaw, s * 0.46, -0.65);
            const b = lw(p.x, p.z, yaw, s * 0.46, 0.65);
            batch.cyl('metal_paint', [a[0], gy + 0.92, a[1]], [b[0], gy + 0.92, b[1]], 0.015, 0.015, 6, { color: [0.58, 0.60, 0.62] });
        }
        lb('cloth', 0, 0.88, 0.92, 0.12, 0.08, 0.015, { color: [0.88, 0.88, 0.82] });
        /* p_bed is a baked prop: props.js owns its collider, so the linen built
           here must not add a second one. */
    }

    for (let i = 0; i < LEVEL.furniture.length; i++) {
        const f = LEVEL.furniture[i];
        const yaw = f.yaw || 0;
        const gy = groundY(G, f.x, f.z);
        if (f.kind === 'iv') {
            const h = f.h || 1.8;
            const bp = lw(f.x, f.z, yaw, 0.3, 0);
            ctx.glass.addBox(bp[0], gy + h - 0.25, bp[1], 0.055, 0.11, 0.025, yaw);
            const a = lw(f.x, f.z, yaw, 0.3, 0), b = lw(f.x, f.z, yaw, 0.15, 0.25);
            batch.cyl('metal_paint', [a[0], gy + h - 0.36, a[1]], [b[0], gy + 0.15, b[1]], 0.006, 0.006, 4,
                { color: [0.30, 0.38, 0.40], caps: false });
        } else if (f.kind === 'monitor') {
            const h = f.h || 1.4;
            const mp = lw(f.x, f.z, yaw, 0, 0.045);
            ctx.emissive(mp[0], gy + h - 0.20, mp[1], 0.12, 0.08, 0.005, 0x66ffcc, 1.5);
            const a = lw(f.x, f.z, yaw, 0, 0), b = lw(f.x, f.z, yaw, 0.20, 0.20);
            batch.cyl('metal_paint', [a[0], gy + h - 0.30, a[1]], [b[0], gy + 0.05, b[1]], 0.005, 0.005, 4,
                { color: [0.08, 0.10, 0.11], caps: false });
        } else if (f.kind === 'curtain') {
            const h = f.h || 2.2, d = f.d || 3.0;
            for (let j = 0; j < 9; j++) {
                const lz = -d / 2 + (j + 0.5) * d / 9;
                const p = lw(f.x, f.z, yaw, 0, lz);
                batch.cyl('metal_paint', [p[0], gy + h + 0.035, p[1]], [p[0], gy + h - 0.035, p[1]],
                    0.014, 0.014, 5, { color: [0.55, 0.57, 0.58] });
            }
        }
    }

    wheelchair(ctx, 18.8, -22.5, PI / 2);
    wheelchair(ctx, 18.8, -20.8, PI / 2);
    wheelchair(ctx, 44.8, -5.5, -PI / 2);
    wheelchair(ctx, 18.5, -2.0, PI / 2);
    gurney(ctx, { x: 28, z: -4, yaw: 0, w: 0.8, d: 2.0, h: 0.7 });
    gurney(ctx, { x: 42, z: -14, yaw: PI / 2, w: 0.8, d: 2.0, h: 0.7 });
    medicineCabinet(ctx, 19.7, -22, -PI / 2);
    medicineCabinet(ctx, 45.7, -2, -PI / 2);

    textPanel(ctx, 'ST. MERCY', 10.72, 2.70, -6, PI / 2, 2.40, 0.42, '#e5e5dc', '#28333a');
    textPanel(ctx, 'RECEPTION', 15, 2.55, -23.80, 0, 2.20, 0.40, '#28333a', '#e5e5dc');
    textPanel(ctx, 'WARD 3', 30, 2.60, -8.68, PI, 1.80, 0.38, '#28333a', '#e5e5dc');
    textPanel(ctx, 'EMERGENCY', 45.72, 2.50, -2, -PI / 2, 2.20, 0.40, '#6b1717', '#f0e8dc');

    /* Reception desktop clutter. */
    const ry = groundY(G, 15, -19);
    for (let i = 0; i < 8; i++) {
        const p = lw(15, -19, 0, (rng() - 0.5) * 2.2, (rng() - 0.5) * 0.5);
        batch.box('cloth', p[0], ry + 1.13, p[1], 0.09, 0.003, 0.12,
            { yaw: rng() * TAU, color: [0.84, 0.84, 0.78], grime: 0.15 });
    }
    const phone = lw(15, -19, 0, 0.85, 0.10);
    batch.box('metal_paint', phone[0], ry + 1.16, phone[1], 0.10, 0.04, 0.08, { color: [0.16, 0.18, 0.20], bevel: 0.01 });

    /* Loose papers, kept as small non-colliding detail. */
    for (let i = 0; i < 55; i++) {
        let x, z;
        if (i < 25) {
            x = 11.5 + rng() * 7.5; z = -23 + rng() * 26;
        } else if (i < 45) {
            x = 21 + rng() * 24; z = -11 + rng() * 2.2;
        } else {
            x = 22 + rng() * 22; z = -23 + rng() * 12;
        }
        const gy = groundY(G, x, z);
        batch.box('cloth', x, gy + 0.012, z, 0.09, 0.003, 0.12,
            { yaw: rng() * TAU, color: [0.80, 0.81, 0.76], grime: 0.25 });
    }
    buildHospitalHallDressing(ctx);
}

/* A small constructed hand-print: palm, four fingers and a thumb, all flat on
   the vinyl. It is geometry rather than another transparent decal pass. */
function bloodHand (ctx, x, z, yaw, scale) {
    const G = ctx.G, batch = ctx.batch;
    const y = groundY(G, x, z) + 0.009;
    const col = [0.28, 0.020, 0.015];
    const part = function (lx, lz, hx, hz, c) {
        const p = lw(x, z, yaw, lx, lz);
        batch.box('floor_vinyl', p[0], y, p[1], hx, 0.0015, hz,
            { yaw: yaw, color: c || col, grime: 0.18 });
    };
    part(0, 0, 0.060 * scale, 0.080 * scale, col);
    const fingers = [
        [-0.048, 0.105, 0.012, 0.060], [-0.018, 0.125, 0.013, 0.075],
        [0.014, 0.120, 0.013, 0.070], [0.045, 0.095, 0.012, 0.055]
    ];
    for (let i = 0; i < fingers.length; i++) {
        const f = fingers[i];
        part(f[0] * scale, f[1] * scale, f[2] * scale, f[3] * scale, col);
    }
    part(-0.072 * scale, 0.015 * scale, 0.018 * scale, 0.060 * scale, col);
}

function buildHospitalHallDressing (ctx) {
    const G = ctx.G, batch = ctx.batch, rng = ctx.rng;
    const hands = [
        [13.2, -12.5, 0.4, 1.00], [16.8, -9.4, -0.7, 0.85],
        [22.5, -10.2, 1.1, 1.10], [27.5, -9.3, -0.3, 0.90],
        [34.5, -10.6, 0.8, 1.00], [40.5, -9.4, -1.0, 0.80]
    ];
    for (let i = 0; i < hands.length; i++) {
        const h = hands[i];
        bloodHand(ctx, h[0], h[1], h[2], h[3]);
    }
    for (let i = 0; i < 12; i++) {
        const x = 12 + rng() * 32, z = -11 + rng() * 5;
        const y = groundY(G, x, z) + 0.008;
        batch.box('floor_vinyl', x, y, z, 0.10 + rng() * 0.12, 0.0015, 0.018 + rng() * 0.025,
            { yaw: rng() * TAU, color: [0.24, 0.015, 0.012], grime: 0.20 });
    }

    /* Double-sided wayfinding suspended from the corridor ceiling. */
    const sx = 29.5, sy = 3.15, sz = -10;
    for (let s = -1; s <= 1; s += 2) {
        batch.cyl('metal_paint', [sx, 4.18, sz + s * 0.82], [sx, sy + 0.22, sz + s * 0.82],
            0.012, 0.012, 6, { color: [0.32, 0.34, 0.35] });
    }
    batch.box('metal_paint', sx, sy, sz, 0.035, 0.25, 1.15,
        { color: [0.08, 0.16, 0.13], bevel: 0.01 });
    textPanel(ctx, 'WARD 3  >', sx + 0.045, sy, sz, PI / 2, 2.15, 0.42, '#173c32', '#e8f0df');
    textPanel(ctx, '<  RECEPTION', sx - 0.045, sy, sz, -PI / 2, 2.15, 0.42, '#173c32', '#e8f0df');
}

/* ---------------------------------------------------------- furniture ----- */
function buildFurniture (ctx, item) {
    const kind = item.kind;
    switch (kind) {
        /* 'shelf' is the detailed double-sided gondola (populated, stocked,
           end caps). The legacy shelf() builder is not used: it would emit a
           second, differently sized collider for the same footprint. */
        case 'shelf': return gondola(ctx, item);
        case 'freezer': return freezerCabinet(ctx, item);
        case 'checkout': return checkoutDesk(ctx, item);
        case 'counter': return counter(ctx, item);
        case 'chairs': return chairs(ctx, item);
        case 'stretcher': return gurney(ctx, item);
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
    /* The shelter is open on the +z side: a full-footprint block would seal the
       two stretchers inside it and stop the player from lying down in it. Only
       the three closed walls collide. */
    lcol(G, x, z, yaw, 0, h * 0.4, -d / 2, w / 2, h * 0.4, 0.06, 'fabric', true);
    lcol(G, x, z, yaw, -w / 2, h * 0.4, 0, 0.06, h * 0.4, d / 2, 'fabric', true);
    lcol(G, x, z, yaw, w / 2, h * 0.4, 0, 0.06, h * 0.4, d / 2, 'fabric', true);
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
    /* The wire cage is filled with sand: the whole bin is solid, not a shell. */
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

/* Only reached for a kind that neither this file nor city.js knows. It still
   registers a real-size collider so an unknown item can never be walked through. */
function fallback (ctx, item) {
    const batch = ctx.batch, G = ctx.G;
    const x = item.x, z = item.z, yaw = item.yaw || 0;
    const w = item.w || 1, d = item.d || 1, h = item.h || 1;
    lbox(batch, 'concrete', x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, { color: [0.6, 0.6, 0.6] });
    lcol(G, x, z, yaw, 0, h / 2, 0, w / 2, h / 2, d / 2, 'concrete', false);
}

/* ------------------------------------------------------------- exports ---- */
export { buildInteriors as default };
