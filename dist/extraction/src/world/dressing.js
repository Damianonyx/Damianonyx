import * as THREE from 'three';
import { LEVEL } from './layout.js';

/* ============================================================================
   LAST EXTRACTION — outdoor dressing + baked prop instancing
   ----------------------------------------------------------------------------
   buildDressing : leafless recursive trees, foliage (grass / bushes / ivy) in a
                   single merged mesh with an aSway attribute, trash scatter,
                   light registration, fires, hanging cables + swinging lamps,
                   crows that flush on gunfire, horizon smoke, a flickering neon
                   sign, police tape and tumbling newspapers.  Returns update().
   placeProps    : one InstancedMesh per baked model (LEVEL.props + lamps),
                   per-instance tint, multi-box vehicle colliders, and
                   hide(index) / setTransform(index, matrix) handles.
   No Math.random / Date / timers: fixed LCGs for build scatter, sin/cos for
   per-frame motion.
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

function groundY (G, x, z) {
    if (G.level && G.level.groundY) return G.level.groundY(x, z);
    return LEVEL.groundY(x, z);
}

/* ============================================================ buildDressing */
export function buildDressing (G, batch, group) {
    const rng = lcg(0xd355);
    const state = {
        lamps: [], birds: [], neon: null, tapes: [], papers: [], fires: [],
        smokeT: 0, shotFlash: 0
    };

    buildTrees(G, batch, group, rng);
    buildFoliage(G, group, rng);
    buildTrash(G, batch, rng);
    registerLights(G, state);
    buildFires(G, state);
    buildCables(G, batch, group, state, rng);
    buildBirds(G, group, state, rng);
    buildHorizonSmoke(G, state);
    buildNeon(G, group, state);
    buildPoliceTape(G, group, state);
    buildNewspapers(G, group, state, rng);

    /* crows flush on any gunshot */
    const onShot = function () { state.shotFlash = 1; };
    if (G.events && G.events.on) G.events.on('shot', onShot);

    return {
        update: function (dt, time) { updateDressing(G, state, dt, time); }
    };
}

/* ---------------------------------------------------------------- trees ---- */
function buildTrees (G, batch, group, rng) {
    for (let i = 0; i < LEVEL.trees.length; i++) {
        const t = LEVEL.trees[i];
        const gy = groundY(G, t.x, t.z);
        /* planter */
        batch.box('concrete', t.x, gy + 0.18, t.z, 0.7, 0.18, 0.7, { color: [0.55, 0.54, 0.52] });
        batch.box('soil', t.x, gy + 0.34, t.z, 0.6, 0.04, 0.6, { color: [0.20, 0.16, 0.12] });
        /* recursive branches */
        branch(batch, t.x, gy + 0.34, t.z, 0, 1, 0, t.h * 0.30, 0.16, 0, rng);
    }
}

function branch (batch, x, y, z, dx, dy, dz, len, r, depth, rng) {
    if (depth > 4 || r < 0.008) return;
    const ex = x + dx * len, ey = y + dy * len, ez = z + dz * len;
    const seg = depth < 2 ? 6 : (depth < 4 ? 4 : 3);
    batch.cyl('wood_planks', [x, y, z], [ex, ey, ez], r, r * 0.68, seg,
        { color: [0.16, 0.12, 0.09], caps: depth < 2 });
    if (depth >= 4) return;
    const n = depth < 3 ? 3 : 2;
    for (let i = 0; i < n; i++) {
        const a = rng() * TAU;
        const spread = 0.45 + rng() * 0.55;
        let ndx = dx + Math.cos(a) * spread;
        let ndy = dy + 0.15 + rng() * 0.45;
        let ndz = dz + Math.sin(a) * spread;
        const l = Math.hypot(ndx, ndy, ndz) || 1;
        ndx /= l; ndy /= l; ndz /= l;
        branch(batch, ex, ey, ez, ndx, ndy, ndz, len * (0.58 + rng() * 0.22), r * 0.62, depth + 1, rng);
    }
}

/* -------------------------------------------------------------- foliage ---- */
function buildFoliage (G, group, rng) {
    const pos = [], nor = [], uv = [], sway = [];
    const pushTri = function (a, b, c, sa, sb, sc) {
        pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
        nor.push(0, 0, 1, 0, 0, 1, 0, 0, 1);
        uv.push(0, 0, 1, 0, 0.5, 1);
        sway.push(sa, sb, sc);
        /* two-sided thin geometry: grass blades / foliage cards / ivy sheets must
           survive front-face culling from either side, so emit the reversed
           winding as well (computeVertexNormals gives each its own face normal). */
        pos.push(a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2]);
        nor.push(0, 0, 1, 0, 0, 1, 0, 0, 1);
        uv.push(0, 0, 0.5, 1, 1, 0);
        sway.push(sa, sc, sb);
    };
    const pushQuad = function (a, b, c, d, sa, sb, sc, sd) {
        pushTri(a, b, c, sa, sb, sc);
        pushTri(a, c, d, sa, sc, sd);
    };

    for (let i = 0; i < LEVEL.plants.length; i++) {
        const p = LEVEL.plants[i];
        const gy = groundY(G, p.x, p.z);
        if (p.kind === 'grass') {
            const blades = 5;
            for (let b = 0; b < blades; b++) {
                const a = rng() * TAU;
                const h = 0.25 + rng() * 0.4;
                const w = 0.03 + rng() * 0.02;
                const bx = p.x + (rng() - 0.5) * p.r;
                const bz = p.z + (rng() - 0.5) * p.r;
                const ca = Math.cos(a), sa = Math.sin(a);
                const lx = -w / 2, rx = w / 2;
                const A = [bx + lx * ca, gy, bz + lx * sa];
                const B = [bx + rx * ca, gy, bz + rx * sa];
                const C = [bx + rx * 0.3 * ca + sa * 0.06, gy + h, bz + rx * 0.3 * sa - ca * 0.06];
                const D = [bx + lx * 0.3 * ca + sa * 0.06, gy + h, bz + lx * 0.3 * sa - ca * 0.06];
                pushQuad(A, B, C, D, 0, 0, 1, 1);
            }
        } else if (p.kind === 'bush') {
            const r = p.r;
            const cx = p.x, cy = gy + r * 0.5, cz = p.z;
            const ico = new THREE.IcosahedronGeometry(1, 0);
            const pa = ico.attributes.position.array;
            for (let v = 0; v < pa.length; v += 9) {
                const ax = cx + pa[v] * r, ay = cy + pa[v + 1] * r * 0.7, az = cz + pa[v + 2] * r;
                const bx = cx + pa[v + 3] * r, by = cy + pa[v + 4] * r * 0.7, bz = cz + pa[v + 5] * r;
                const cx2 = cx + pa[v + 6] * r, cy2 = cy + pa[v + 7] * r * 0.7, cz2 = cz + pa[v + 8] * r;
                const s1 = 0.4 + pa[v + 1] * 0.5, s2 = 0.4 + pa[v + 4] * 0.5, s3 = 0.4 + pa[v + 7] * 0.5;
                pushTri([ax, ay, az], [bx, by, bz], [cx2, cy2, cz2], s1, s2, s3);
            }
            ico.dispose();
        } else if (p.kind === 'ivy') {
            /* sheet on a wall */
            const w = p.r * 1.6, h = 1.6 + rng() * 1.2;
            const cx = p.x, cy = gy + h / 2, cz = p.z;
            let A, B, C, D;
            if (p.wall === 'x') {
                A = [cx, cy - h / 2, cz - w / 2]; B = [cx, cy - h / 2, cz + w / 2];
                C = [cx, cy + h / 2, cz + w / 2]; D = [cx, cy + h / 2, cz - w / 2];
            } else {
                A = [cx - w / 2, cy - h / 2, cz]; B = [cx + w / 2, cy - h / 2, cz];
                C = [cx + w / 2, cy + h / 2, cz]; D = [cx - w / 2, cy + h / 2, cz];
            }
            pushQuad(A, B, C, D, 0, 0, 1, 1);
        }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('aSway', new THREE.Float32BufferAttribute(sway, 1));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, G.gfx.world.foliage);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
}

/* ---------------------------------------------------------------- trash ---- */
function buildTrash (G, batch, rng) {
    for (let i = 0; i < LEVEL.trash.length; i++) {
        const c = LEVEL.trash[i];
        for (let k = 0; k < c.n; k++) {
            const a = rng() * TAU, d = rng() * c.r;
            const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
            const gy = groundY(G, x, z);
            const t = rng();
            const yaw = rng() * TAU;
            if (t < 0.30) {
                batch.box('cloth', x, gy + 0.01, z, 0.10, 0.005, 0.14, { yaw: yaw, color: [0.88, 0.88, 0.84] });
            } else if (t < 0.50) {
                batch.cyl('metal_paint', [x, gy, z], [x, gy + 0.12, z], 0.035, 0.035, 8, { color: [0.60, 0.62, 0.64] });
            } else if (t < 0.65) {
                batch.cyl('metal_paint', [x, gy, z], [x, gy + 0.20, z], 0.03, 0.024, 8, { color: [0.30, 0.50, 0.35] });
            } else if (t < 0.80) {
                batch.box('plywood', x, gy + 0.03, z, 0.14, 0.03, 0.10, { yaw: yaw, color: [0.50, 0.40, 0.26] });
            } else if (t < 0.92) {
                batch.box('brick_red', x, gy + 0.04, z, 0.09, 0.04, 0.05, { yaw: yaw, color: [0.55, 0.28, 0.18] });
            } else {
                batch.box('wood_planks', x, gy + 0.008, z, 0.05, 0.004, 0.03, { yaw: yaw, color: [0.45, 0.32, 0.14] });
            }
        }
    }
}

/* --------------------------------------------------------------- lights ---- */
function registerLights (G, state) {
    if (!G.gfx || !G.gfx.lights) return;
    for (let i = 0; i < LEVEL.lights.length; i++) {
        const L = LEVEL.lights[i];
        const h = G.gfx.lights.add({
            x: L.x, y: L.y, z: L.z, color: L.color, intensity: L.intensity,
            radius: L.radius, flicker: L.flicker || 0, fog: L.fog === undefined ? 1 : L.fog
        });
        /* remember the neon at the supermarket for flicker */
        if (L.color === 0xff4466 && state.neon === null) state.neon = h;
    }
    /* working street lamps */
    for (let i = 0; i < LEVEL.lamps.length; i++) {
        const l = LEVEL.lamps[i];
        if (!l.on) continue;
        G.gfx.lights.add({ x: l.x, y: 6.0, z: l.z, color: 0xffb066, intensity: 12, radius: 14, flicker: 0, fog: 1 });
    }
}

/* ---------------------------------------------------------------- fires ---- */
function buildFires (G, state) {
    for (let i = 0; i < LEVEL.fires.length; i++) {
        const f = LEVEL.fires[i];
        if (G.fx && G.fx.fire) {
            const h = G.fx.fire({ x: f.x, y: f.y, z: f.z, size: f.size });
            state.fires.push(h);
        }
        if (G.audio && G.audio.play) {
            try { G.audio.play('fire', { x: f.x, y: f.y, z: f.z, loop: true, vol: 0.45 }); } catch (e) { /* audio optional */ }
        }
    }
}

/* --------------------------------------------------------------- cables ---- */
function buildCables (G, batch, group, state, rng) {
    for (let i = 0; i < LEVEL.cables.length; i++) {
        const c = LEVEL.cables[i];
        const n = 14;
        let px = c.ax, py = c.ay, pz = c.az;
        for (let k = 1; k <= n; k++) {
            const t = k / n;
            const x = c.ax + (c.bx - c.ax) * t;
            const z = c.az + (c.bz - c.az) * t;
            const sag = Math.sin(t * PI) * c.sag;
            const y = c.ay + (c.by - c.ay) * t - sag;
            batch.cyl('metal_paint', [px, py, pz], [x, y, z], 0.02, 0.02, 4, { color: [0.06, 0.06, 0.07] });
            px = x; py = y; pz = z;
        }
        /* a swinging lamp on some cables */
        if (i % 2 === 0) {
            const t = 0.5;
            const x = c.ax + (c.bx - c.ax) * t;
            const z = c.az + (c.bz - c.az) * t;
            const y = c.ay + (c.by - c.ay) * t - Math.sin(t * PI) * c.sag;
            const pivot = new THREE.Group();
            pivot.position.set(x, y, z);
            const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.8, 4), G.gfx.world.cable);
            cord.position.y = -0.4;
            pivot.add(cord);
            const shade = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.2, 10, 1, true), G.gfx.world.metal || G.gfx.world.cable);
            shade.position.y = -0.82;
            pivot.add(shade);
            const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), G.gfx.world.lampGlow(0xffc070, 2.5));
            bulb.position.y = -0.9;
            pivot.add(bulb);
            group.add(pivot);
            state.lamps.push({ pivot: pivot, phase: rng() * TAU, amp: 0.06 + rng() * 0.05 });
        }
    }
}

/* ---------------------------------------------------------------- birds ---- */
function buildBirds (G, group, state, rng) {
    const bodyMat = G.gfx.world.metal || G.gfx.world.cable;
    for (let i = 0; i < 12; i++) {
        const c = LEVEL.cables[i % LEVEL.cables.length];
        const t = 0.2 + rng() * 0.6;
        const x = c.ax + (c.bx - c.ax) * t;
        const z = c.az + (c.bz - c.az) * t;
        const y = c.ay + (c.by - c.ay) * t - Math.sin(t * PI) * c.sag;
        const g = new THREE.Group();
        g.position.set(x, y + 0.05, z);
        const body = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 5), bodyMat);
        body.scale.set(1, 0.8, 1.6);
        g.add(body);
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.05, 5, 4), bodyMat);
        head.position.set(0, 0.06, 0.12);
        g.add(head);
        const wingL = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.10), bodyMat);
        wingL.position.set(0.11, 0, 0);
        g.add(wingL);
        const wingR = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.10), bodyMat);
        wingR.position.set(-0.11, 0, 0);
        g.add(wingR);
        group.add(g);
        state.birds.push({
            g: g, wingL: wingL, wingR: wingR, base: new THREE.Vector3(x, y + 0.05, z),
            vel: new THREE.Vector3(), flying: false, phase: rng() * TAU, perch: true
        });
    }
}

function buildHorizonSmoke (G, state) {
    if (!G.fx || !G.fx.smoke) return;
    const spots = [[-120, -160], [90, -190], [160, 40], [-170, 60]];
    for (let i = 0; i < spots.length; i++) {
        try { G.fx.smoke(spots[i][0], 30, spots[i][1], 14, 30, 1.2); } catch (e) { /* optional */ }
    }
}

function buildNeon (G, group, state) {
    /* a small emissive neon tube on the supermarket front, flickers in update */
    const m = G.gfx.world.lampGlow(0xff4466, 3.0);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.12, 0.06), m);
    mesh.position.set(-10.3, 4.3, 36);
    group.add(mesh);
    state.neonMesh = mesh;
}

function buildPoliceTape (G, group, state) {
    /* yellow / black diagonal stripe texture, generated at runtime */
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 32;
    const c = cv.getContext('2d');
    c.fillStyle = '#e8c820'; c.fillRect(0, 0, 128, 32);
    c.fillStyle = '#141414';
    for (let i = -2; i < 10; i++) {
        c.save(); c.translate(i * 24, 0); c.rotate(0.6); c.fillRect(0, -20, 12, 80); c.restore();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.RepeatWrapping;
    const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
    const spans = [
        { ax: -10, az: -24, bx: 10, bz: -24, y: 1.0 },
        { ax: -10, az: -27, bx: 10, bz: -27, y: 1.0 }
    ];
    for (let i = 0; i < spans.length; i++) {
        const s = spans[i];
        const len = Math.hypot(s.bx - s.ax, s.bz - s.az);
        const geo = new THREE.PlaneGeometry(len, 0.12, 20, 1);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set((s.ax + s.bx) / 2, s.y, (s.az + s.bz) / 2);
        mesh.rotation.y = Math.atan2(s.bx - s.ax, s.bz - s.az) + PI / 2;
        group.add(mesh);
        state.tapes.push({ mesh: mesh, base: geo.attributes.position.array.slice(), len: len });
    }
}

function buildNewspapers (G, group, state, rng) {
    const mat = new THREE.MeshBasicMaterial({ color: 0xd8d4c8, side: THREE.DoubleSide });
    for (let i = 0; i < 8; i++) {
        const geo = new THREE.PlaneGeometry(0.3, 0.4, 1, 1);
        const mesh = new THREE.Mesh(geo, mat);
        const bx = -6 + rng() * 12, bz = 70 - i * 12;
        mesh.position.set(bx, 0.4 + rng() * 1.5, bz);
        group.add(mesh);
        state.papers.push({ mesh: mesh, base: new THREE.Vector3(bx, 0.4, bz), phase: rng() * TAU, speed: 0.6 + rng() * 0.8 });
    }
}

/* ---------------------------------------------------------------- update --- */
function updateDressing (G, state, dt, time) {
    /* swinging lamps */
    for (let i = 0; i < state.lamps.length; i++) {
        const L = state.lamps[i];
        L.pivot.rotation.z = Math.sin(time * 1.3 + L.phase) * L.amp;
        L.pivot.rotation.x = Math.cos(time * 0.9 + L.phase) * L.amp * 0.6;
    }
    /* neon flicker */
    if (state.neon) {
        const f = 0.5 + 0.5 * Math.sin(time * 30.0) * Math.sin(time * 7.3);
        const drop = (Math.sin(time * 1.7) > 0.92) ? 0.1 : 1.0;
        state.neon.intensity = 5 * (0.4 + 0.6 * f) * drop;
        if (state.neonMesh) state.neonMesh.visible = drop > 0.5 || f > 0.3;
    }
    /* crows */
    state.shotFlash = Math.max(0, state.shotFlash - dt * 0.5);
    for (let i = 0; i < state.birds.length; i++) {
        const b = state.birds[i];
        if (!b.flying && state.shotFlash > 0.6) {
            b.flying = true; b.perch = false;
            b.vel.set((G.rngFx ? G.rngFx.range(-2, 2) : Math.sin(i) * 2), 3.5 + i * 0.2, (G.rngFx ? G.rngFx.range(-2, 2) : Math.cos(i) * 2));
        }
        if (b.flying) {
            b.g.position.addScaledVector(b.vel, dt);
            b.vel.y += dt * 0.5;
            b.vel.multiplyScalar(1 - dt * 0.2);
            const flap = Math.sin(time * 18 + b.phase) * 0.9;
            b.wingL.rotation.z = flap;
            b.wingR.rotation.z = -flap;
            b.g.rotation.y = Math.atan2(b.vel.x, b.vel.z);
            if (b.g.position.y > 60) { b.flying = false; b.g.visible = false; }
        } else if (b.perch) {
            b.g.position.y = b.base.y + Math.sin(time * 2 + b.phase) * 0.01;
            b.wingL.rotation.z = 0.1;
            b.wingR.rotation.z = -0.1;
        }
    }
    /* police tape ripple */
    for (let i = 0; i < state.tapes.length; i++) {
        const t = state.tapes[i];
        const pa = t.mesh.geometry.attributes.position;
        const arr = pa.array, base = t.base;
        for (let v = 0; v < pa.count; v++) {
            const bx = base[v * 3];
            const wave = Math.sin(bx * 2.0 + time * 4.0 + i) * 0.05 * (1 - Math.abs(bx) / (t.len * 0.5 + 0.001));
            arr[v * 3 + 2] = base[v * 3 + 2] + wave;
        }
        pa.needsUpdate = true;
    }
    /* tumbling newspapers */
    for (let i = 0; i < state.papers.length; i++) {
        const p = state.papers[i];
        const t = time * p.speed + p.phase;
        p.mesh.position.x = p.base.x + Math.sin(t * 0.7) * 3.0;
        p.mesh.position.z = p.base.z + Math.cos(t * 0.5) * 2.0 - (time * p.speed * 0.5 % 20);
        p.mesh.position.y = p.base.y + Math.abs(Math.sin(t * 1.3)) * 1.2;
        p.mesh.rotation.set(t * 1.7, t * 1.1, t * 0.9);
    }
}

/* ============================================================== placeProps */
const FOOT = {
    v_sedan: [0.9, 2.3], v_suv: [0.975, 2.4], v_ambulance: [1.1, 3.0],
    v_bus: [1.3, 5.75], v_humvee: [1.15, 2.45], v_heli: [1.4, 4.0],
    p_barrier: [1.2, 0.3], p_dumpster: [0.95, 0.6], p_sandbags: [0.9, 0.35],
    p_bags: [0.7, 0.5], p_bed: [0.475, 1.05], p_cart: [0.475, 0.3],
    p_crate: [0.5, 0.5], p_barrel: [0.3, 0.3], p_generator: [0.9, 0.6],
    p_hydrant: [0.25, 0.25], p_guncase: [0.6, 0.35], p_lamp: [0.2, 0.2],
    p_medkit: [0.25, 0.2], p_ammo: [0.25, 0.2]
};
const PROP_H = {
    v_sedan: 1.4, v_suv: 1.7, v_ambulance: 2.4, v_bus: 3.0, v_humvee: 2.0, v_heli: 2.6,
    p_barrier: 1.0, p_dumpster: 1.3, p_sandbags: 1.0, p_bags: 0.8, p_bed: 0.7,
    p_cart: 0.9, p_crate: 1.0, p_barrel: 0.9, p_generator: 1.0, p_hydrant: 0.8,
    p_guncase: 0.4, p_lamp: 6.0, p_medkit: 0.3, p_ammo: 0.3
};
const PROP_MAT = {
    v_sedan: 'metal', v_suv: 'metal', v_ambulance: 'metal', v_bus: 'metal',
    v_humvee: 'metal', v_heli: 'metal', p_barrel: 'metal', p_generator: 'metal',
    p_hydrant: 'metal', p_lamp: 'metal', p_cart: 'metal', p_dumpster: 'metal',
    p_crate: 'wood', p_guncase: 'metal', p_bed: 'metal', p_barrier: 'concrete',
    p_sandbags: 'fabric', p_bags: 'fabric', p_medkit: 'fabric', p_ammo: 'metal'
};

export function placeProps (G, group) {
    const items = [];
    for (let i = 0; i < LEVEL.props.length; i++) {
        const p = LEVEL.props[i];
        items.push({ model: p.model, x: p.x, z: p.z, y: p.y, yaw: p.yaw || 0, tint: p.tint, tag: p.tag, idx: i });
    }
    for (let i = 0; i < LEVEL.lamps.length; i++) {
        const l = LEVEL.lamps[i];
        items.push({ model: 'p_lamp', x: l.x, z: l.z, y: 0, yaw: l.yaw || 0, tint: 0xffffff, tag: null, idx: LEVEL.props.length + i });
    }

    const byModel = new Map();
    for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (!byModel.has(it.model)) byModel.set(it.model, []);
        byModel.get(it.model).push(it);
    }

    const lod = (G.quality === 'low') ? 1 : 0;
    const globalIndex = [];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sv = new THREE.Vector3(1, 1, 1);
    const pv = new THREE.Vector3();
    const col = new THREE.Color();

    for (const entry of byModel) {
        const model = entry[0], list = entry[1];
        const M = G.models.get(model);
        if (!M || !M.lods || !M.lods.length) continue;
        const geo = M.lods[Math.min(lod, M.lods.length - 1)];
        const mat = G.gfx.surface.get({ skinned: false });
        const mesh = new THREE.InstancedMesh(geo, mat, list.length);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        for (let i = 0; i < list.length; i++) {
            const it = list[i];
            const gy = it.y !== undefined ? it.y : groundY(G, it.x, it.z);
            pv.set(it.x, gy, it.z);
            q.setFromAxisAngle(UP, it.yaw);
            sv.set(1, 1, 1);
            m.compose(pv, q, sv);
            mesh.setMatrixAt(i, m);
            if (it.tint !== undefined) col.setHex(it.tint); else col.setHex(0xffffff);
            mesh.setColorAt(i, col);
            globalIndex[it.idx] = { mesh: mesh, i: i };
            addPropCollider(G, it, gy);
        }
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        group.add(mesh);
    }

    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    return {
        hide: function (index) {
            const h = globalIndex[index];
            if (!h) return;
            h.mesh.setMatrixAt(h.i, zero);
            h.mesh.instanceMatrix.needsUpdate = true;
        },
        setTransform: function (index, matrix) {
            const h = globalIndex[index];
            if (!h) return;
            h.mesh.setMatrixAt(h.i, matrix);
            h.mesh.instanceMatrix.needsUpdate = true;
        }
    };
}

function addPropCollider (G, it, gy) {
    const f = FOOT[it.model];
    if (!f) return;
    if (it.model.indexOf('v_') === 0) {
        /* body to belt line + cabin, climbable */
        G.physics.addBox({ x: it.x, y: gy + 0.5, z: it.z, hx: f[0], hy: 0.5, hz: f[1], yaw: it.yaw, mat: 'metal', climb: true, nav: true });
        G.physics.addBox({ x: it.x, y: gy + 1.1, z: it.z, hx: f[0] * 0.9, hy: 0.35, hz: f[1] * 0.5, yaw: it.yaw, mat: 'metal', climb: true, nav: true });
    } else {
        const h = PROP_H[it.model] || 1.0;
        G.physics.addBox({
            x: it.x, y: gy + h / 2, z: it.z, hx: f[0], hy: h / 2, hz: f[1], yaw: it.yaw,
            mat: PROP_MAT[it.model] || 'concrete', climb: false, nav: true
        });
    }
}

export { placeProps as default };
