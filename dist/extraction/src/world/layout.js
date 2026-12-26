// "LAST EXTRACTION" — world layout: pure data + helpers. No three.js import.
// Metres, seconds, radians. x = east, z = SOUTH (north = -z). Y up.
// Every coordinate below was laid out against the contract map; doors, kerbs and
// the 1.6 m evacuation route are kept clear by construction (see validate()).

const PI = Math.PI;
const TAU = PI * 2;

/* ------------------------------------------------------------------ */
/* deterministic helpers (no Math.random / Date / timers)              */
/* ------------------------------------------------------------------ */

function lcg(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Oriented box in the XZ plane. hx = half extent along local x, hz along local z.
function obb(cx, cz, hx, hz, yaw) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return { cx: cx, cz: cz, hx: hx, hz: hz, ax: c, az: -s, bx: s, bz: c };
}

function obbOverlap(a, b) {
  const dx = b.cx - a.cx, dz = b.cz - a.cz;
  const ux = [a.ax, a.bx, b.ax, b.bx];
  const uz = [a.az, a.bz, b.az, b.bz];
  for (let i = 0; i < 4; i++) {
    const x = ux[i], z = uz[i];
    const ra = a.hx * Math.abs(a.ax * x + a.az * z) + a.hz * Math.abs(a.bx * x + a.bz * z);
    const rb = b.hx * Math.abs(b.ax * x + b.az * z) + b.hz * Math.abs(b.bx * x + b.bz * z);
    if (Math.abs(dx * x + dz * z) > ra + rb) return false;
  }
  return true;
}

function pointInObb(px, pz, o, pad) {
  const dx = px - o.cx, dz = pz - o.cz;
  const lx = dx * o.ax + dz * o.az;
  const lz = dx * o.bx + dz * o.bz;
  return Math.abs(lx) <= o.hx + pad && Math.abs(lz) <= o.hz + pad;
}

function wallObb(w) {
  const dx = w.x1 - w.x0, dz = w.z1 - w.z0;
  const len = Math.hypot(dx, dz) || 1;
  return obb((w.x0 + w.x1) * 0.5, (w.z0 + w.z1) * 0.5, (w.t || 0.3) * 0.5, len * 0.5, Math.atan2(dx, dz));
}

/* ------------------------------------------------------------------ */
/* ground / zone / surface                                             */
/* ------------------------------------------------------------------ */

function inRect(x, z, x0, x1, z0, z1) {
  return x >= x0 && x <= x1 && z >= z0 && z <= z1;
}

// 0 on roadways + plaza, 0.15 on sidewalks + accessible interiors, 0.05 in alleys.
function groundY(x, z) {
  // accessible interiors (they sit on top of everything else)
  if (inRect(x, z, -38, -10.5, 26, 48)) return 0.15;   // FRESHWAY
  if (inRect(x, z, 10.5, 22, 26, 36)) return 0.15;     // pharmacy
  if (inRect(x, z, 10.5, 46, -24, 4)) return 0.15;     // ST. MERCY
  if (inRect(x, z, 22, 40, 22, 36)) return 0.15;       // parking garage
  // alleys / rear lanes
  if (inRect(x, z, -43, -38, 22, 80)) return 0.05;     // A2 + rear lane
  if (inRect(x, z, -43, -10.5, 48, 52)) return 0.05;   // A1
  // roadways
  if (inRect(x, z, -7, 7, -30, 84)) return 0;          // Harlan Avenue
  if (inRect(x, z, -62, 62, 8.5, 19.5)) return 0;      // Kessler Street
  if (inRect(x, z, -40, 40, -86, -30)) return 0;       // Meridian Square
  if (inRect(x, z, -40, 46, -30, -24)) return 0;       // plaza apron / boss approach
  // sidewalks
  if (inRect(x, z, 7, 10.5, -30, 84)) return 0.15;
  if (inRect(x, z, -10.5, -7, -30, 84)) return 0.15;
  if (inRect(x, z, -62, 62, 6, 8.5)) return 0.15;
  if (inRect(x, z, -62, 62, 19.5, 22)) return 0.15;
  // small paved yards / strips between buildings
  if (inRect(x, z, -38, -10.5, 22, 26)) return 0.15;   // behind FRESHWAY
  if (inRect(x, z, 10.5, 22, 22, 26)) return 0.15;     // pharmacy front yard
  if (inRect(x, z, -40, 46, 4, 6)) return 0.15;        // hospital / bank south strip
  if (inRect(x, z, 40, 46, 22, 36)) return 0.15;       // service lane east of garage
  if (inRect(x, z, -43, -40, -24, 4)) return 0.15;     // strip west of the bank
  return 0;
}

function zone(x, z, y) {
  if (inRect(x, z, -38, -10.5, 26, 48)) return 'market';
  if (inRect(x, z, 10.5, 22, 26, 36)) return 'pharmacy';
  if (inRect(x, z, 10.5, 46, -24, 4)) return 'hospital';
  if (inRect(x, z, 22, 40, 22, 36)) return (y !== undefined && y > 4.2) ? 'garage_roof' : 'garage';
  if (inRect(x, z, -43, -38, 22, 80)) return 'alley';
  if (inRect(x, z, -43, -10.5, 48, 52)) return 'alley';
  if (inRect(x, z, -40, 40, -86, -30)) return 'plaza';
  if (inRect(x, z, -40, 46, -30, -24)) return 'plaza';
  if (inRect(x, z, -7, 7, -30, 84)) return 'street';
  if (inRect(x, z, -62, 62, 8.5, 19.5)) return 'street';
  if (inRect(x, z, 7, 10.5, -30, 84)) return 'sidewalk';
  if (inRect(x, z, -10.5, -7, -30, 84)) return 'sidewalk';
  if (inRect(x, z, -62, 62, 6, 8.5)) return 'sidewalk';
  if (inRect(x, z, -62, 62, 19.5, 22)) return 'sidewalk';
  return 'street';
}

function surface(x, z) {
  if (inRect(x, z, -38, -10.5, 26, 48)) return 'tile';
  if (inRect(x, z, 10.5, 22, 26, 36)) return 'tile';
  if (inRect(x, z, 10.5, 46, -24, 4)) return 'tile';
  if (inRect(x, z, 22, 40, 22, 36)) return 'concrete';
  if (inRect(x, z, -43, -38, 22, 80)) return 'concrete';
  if (inRect(x, z, -43, -10.5, 48, 52)) return 'concrete';
  if (inRect(x, z, -40, 40, -86, -30)) return 'concrete';
  if (inRect(x, z, -40, 46, -30, -24)) return 'concrete';
  if (inRect(x, z, -7, 7, -30, 84)) return 'asphalt';
  if (inRect(x, z, -62, 62, 8.5, 19.5)) return 'asphalt';
  if (inRect(x, z, 7, 10.5, -30, 84)) return 'concrete';
  if (inRect(x, z, -10.5, -7, -30, 84)) return 'concrete';
  if (inRect(x, z, -62, 62, 6, 8.5)) return 'concrete';
  if (inRect(x, z, -62, 62, 19.5, 22)) return 'concrete';
  return 'dirt';
}

/* ------------------------------------------------------------------ */
/* procedural cosmetic scatter (fixed seeds => identical every run)    */
/* ------------------------------------------------------------------ */

const KEEP_CLEAR = [
  { x: -10.5, z: 36, r: 3.2 },    // FRESHWAY entrance
  { x: -38, z: 43.7, r: 2.6 },    // FRESHWAY rear door
  { x: 10.5, z: 30.8, r: 2.6 },   // pharmacy door
  { x: 10.5, z: -10, r: 3.2 },    // hospital main entrance
  { x: 35, z: -24, r: 2.6 },      // hospital side exit
  { x: 1.5, z: 76, r: 4.0 },      // player start
  { x: -16, z: -40, r: 6.0 },     // evac tent
  { x: 0, z: -60, r: 8.0 },       // helipad
  { x: 0, z: -22, r: 3.0 },       // checkpoint gap
];

function clearOf(x, z) {
  for (let i = 0; i < KEEP_CLEAR.length; i++) {
    const k = KEEP_CLEAR[i];
    const dx = x - k.x, dz = z - k.z;
    if (dx * dx + dz * dz < k.r * k.r) return false;
  }
  return true;
}

function makePlants() {
  const r = lcg(0x1337);
  const out = [];
  const push = function (x, z, rad, kind, wall) {
    if (!clearOf(x, z)) return;
    const p = { x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, r: Math.round(rad * 100) / 100, kind: kind };
    if (wall) p.wall = wall;
    out.push(p);
  };
  let i;
  for (i = 0; i < 26; i++) {                       // avenue kerbs
    const z = 78 - i * 4.2 + r() * 2.0;
    const side = (i % 2) ? 1 : -1;
    push(side * (7.2 + r() * 2.8), z, 0.3 + r() * 0.7, r() < 0.6 ? 'grass' : 'bush');
  }
  for (i = 0; i < 14; i++) {                       // Kessler kerbs
    const x = -58 + i * 8.5 + r() * 3.0;
    const side = (i % 2) ? 1 : -1;
    push(x, 14 + side * (5.8 + r() * 2.5), 0.3 + r() * 0.6, r() < 0.5 ? 'grass' : 'bush');
  }
  for (i = 0; i < 12; i++) {                       // A2 ivy
    push(-42.6 + r() * 0.6, 24 + i * 4.5 + r() * 2.0, 0.4 + r() * 0.8, 'ivy', 'x');
  }
  for (i = 0; i < 8; i++) {                        // FRESHWAY south wall ivy
    push(-36 + i * 3.2 + r() * 1.5, 47.6 + r() * 0.6, 0.4 + r() * 0.7, 'ivy', 'z');
  }
  return out;
}

function makeTrash() {
  const r = lcg(0x77aa);
  const out = [];
  let i;
  for (i = 0; i < 10; i++) {
    const z = 76 - i * 9.5 + r() * 3;
    const side = (i % 2) ? 1 : -1;
    const x = side * (6.0 + r() * 3.5);
    if (clearOf(x, z)) out.push({ x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, r: 1.2 + r() * 1.6, n: 4 + Math.floor(r() * 7) });
  }
  for (i = 0; i < 6; i++) {
    const x = -50 + i * 18 + r() * 5;
    const z = 14 + (r() - 0.5) * 9;
    if (clearOf(x, z)) out.push({ x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, r: 1.2 + r() * 1.6, n: 4 + Math.floor(r() * 7) });
  }
  for (i = 0; i < 6; i++) {
    const x = -34 + r() * 68;
    const z = -34 - r() * 48;
    if (clearOf(x, z)) out.push({ x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, r: 1.4 + r() * 1.8, n: 5 + Math.floor(r() * 8) });
  }
  return out;
}

// ~40 distant towers, 90..320 m out, all sides, with a 14 deg gap centred on
// the low sun (azimuth 6 deg WEST of north => az = -6 deg in this convention).
function makeSkyline() {
  const r = lcg(0x5eed);
  const out = [];
  const sunAz = -6 * PI / 180;
  const halfGap = 7 * PI / 180;
  let tries = 0;
  while (out.length < 40 && tries < 8000) {
    tries++;
    const az = r() * TAU - PI;
    let d = az - sunAz;
    while (d > PI) d -= TAU;
    while (d < -PI) d += TAU;
    if (Math.abs(d) < halfGap) continue;
    const dist = 90 + r() * 230;
    const x = Math.sin(az) * dist;
    const z = -Math.cos(az) * dist;
    if (x > -85 && x < 85 && z > -110 && z < 108) continue;
    const broken = r() < 0.32;
    let h = 20 + r() * 70;
    if (broken) h *= 0.45 + r() * 0.4;
    out.push({
      x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10,
      w: Math.round((12 + r() * 22) * 10) / 10,
      d: Math.round((12 + r() * 22) * 10) / 10,
      h: Math.round(h * 10) / 10, broken: broken,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* the level                                                           */
/* ------------------------------------------------------------------ */

export const LEVEL = {
  bounds: { x0: -62, x1: 62, z0: -86, z1: 84 },

  groundY: groundY,
  zone: zone,
  surface: surface,

  // volumes the shaders use to cut ambient light, fog and rain
  interiors: [
    { name: 'supermarket', x0: -38, x1: -10.5, y0: 0.15, y1: 4.6, z0: 26, z1: 48 },
    { name: 'storeroom', x0: -38, x1: -33, y0: 0.15, y1: 4.6, z0: 38, z1: 48 },
    { name: 'pharmacy', x0: 10.5, x1: 22, y0: 0.15, y1: 4.0, z0: 26, z1: 36 },
    { name: 'hospital', x0: 10.5, x1: 46, y0: 0.15, y1: 4.2, z0: -24, z1: 4 },
    { name: 'hospital_lobby', x0: 10.5, x1: 20, y0: 0.15, y1: 4.2, z0: -24, z1: 4 },
    { name: 'garage', x0: 22, x1: 40, y0: 0.15, y1: 4.2, z0: 22, z1: 36 },
  ],

  // closed shells. y0 = 0, or the height of the accessible ground floor below.
  buildings: [
    { id: 'supermarket', x0: -38, x1: -10.5, z0: 26, z1: 48, y0: 5.0, floors: 0, floorH: 3.2, style: 'plaster', shop: false, fronts: ['E', 'N', 'S', 'W'], damage: 0.35, sign: 'FRESHWAY' },
    { id: 'apartments_sw', x0: -38, x1: -10.5, z0: 52, z1: 80, y0: 0, floors: 6, floorH: 3.1, style: 'brick_red', shop: false, fronts: ['N', 'E', 'W'], damage: 0.5, fireEscape: 'E' },
    { id: 'west_row', x0: -62, x1: -43, z0: 22, z1: 80, y0: 0, floors: 5, floorH: 3.1, style: 'brick_brown', shop: true, fronts: ['E', 'N'], damage: 0.6, fireEscape: 'E' },
    { id: 'west_north', x0: -62, x1: -43, z0: -30, z1: 6, y0: 0, floors: 6, floorH: 3.1, style: 'concrete_panel', shop: false, fronts: ['S', 'E'], damage: 0.4 },
    { id: 'nw_block', x0: -40, x1: -10.5, z0: -24, z1: 4, y0: 0, floors: 8, floorH: 3.2, style: 'stone', shop: true, fronts: ['N', 'E', 'S'], damage: 0.7, sign: 'HARLAN BANK' },
    { id: 'pharmacy', x0: 10.5, x1: 22, z0: 26, z1: 36, y0: 4.2, floors: 4, floorH: 3.2, style: 'plaster', shop: false, fronts: ['W', 'N'], damage: 0.3, sign: 'PHARMACY' },
    { id: 'offices_se', x0: 10.5, x1: 40, z0: 36, z1: 80, y0: 0, floors: 7, floorH: 3.2, style: 'concrete_panel', shop: false, fronts: ['W', 'N'], damage: 0.45, fireEscape: 'W' },
    { id: 'garage', x0: 22, x1: 40, z0: 22, z1: 36, y0: 4.2, floors: 0, floorH: 3.2, style: 'concrete_panel', shop: false, fronts: ['N', 'E'], damage: 0.6, sign: 'PARK' },
    { id: 'hospital', x0: 10.5, x1: 46, z0: -24, z1: 4, y0: 4.2, floors: 5, floorH: 3.2, style: 'concrete_panel', shop: false, fronts: ['W', 'N', 'S', 'E'], damage: 0.35, sign: 'ST. MERCY' },
    { id: 'east_row', x0: 46, x1: 62, z0: 22, z1: 80, y0: 0, floors: 5, floorH: 3.1, style: 'brick_brown', shop: false, fronts: ['W'], damage: 0.5 },
    { id: 'east_north', x0: 46, x1: 62, z0: -30, z1: 6, y0: 0, floors: 6, floorH: 3.1, style: 'concrete_panel', shop: false, fronts: ['W', 'S'], damage: 0.4 },
    { id: 'plaza_west', x0: -62, x1: -40, z0: -86, z1: -30, y0: 0, floors: 7, floorH: 3.2, style: 'brick_red', shop: false, fronts: ['E'], damage: 0.6 },
    { id: 'plaza_east', x0: 40, x1: 62, z0: -86, z1: -30, y0: 0, floors: 8, floorH: 3.2, style: 'concrete_panel', shop: false, fronts: ['W'], damage: 0.55 },
  ],

  skyline: makeSkyline(),

  // every wall of the accessible interiors. a/b are metres along the wall from (x0,z0).
  walls: [
    /* ---- FRESHWAY supermarket (x -38..-10.5, z 26..48, floor 0.15, 5 m) ---- */
    { id: 'sm_e', x0: -10.5, z0: 26, x1: -10.5, z1: 48, y0: 0, y1: 5, t: 0.3, mat: 'plaster', openings: [
      { a: 1, b: 4, y0: 0.4, y1: 4.0, kind: 'glass' },
      { a: 4, b: 7.5, y0: 0.4, y1: 4.0, kind: 'glass' },
      { a: 8, b: 12, y0: 0.15, y1: 3.8, kind: 'door' },      // entrance gap z 34..38
      { a: 12.5, b: 16, y0: 0.4, y1: 4.0, kind: 'glass' },
      { a: 16, b: 21, y0: 0.4, y1: 4.0, kind: 'glass' },
    ] },
    { id: 'sm_w', x0: -38, z0: 26, x1: -38, z1: 48, y0: 0, y1: 5, t: 0.3, mat: 'plaster', openings: [
      { a: 4, b: 7, y0: 1.2, y1: 3.2, kind: 'broken' },
      { a: 17, b: 18.4, y0: 0.15, y1: 2.6, kind: 'door' },   // rear door z 43..44.4
    ] },
    { id: 'sm_n', x0: -38, z0: 26, x1: -10.5, z1: 26, y0: 0, y1: 5, t: 0.3, mat: 'plaster', openings: [
      { a: 2, b: 5, y0: 1.2, y1: 3.6, kind: 'glass' },
      { a: 8, b: 11, y0: 1.2, y1: 3.6, kind: 'glass' },
      { a: 14, b: 17, y0: 1.2, y1: 3.6, kind: 'glass' },
      { a: 20, b: 23, y0: 1.2, y1: 3.6, kind: 'glass' },
      { a: 25, b: 27, y0: 1.2, y1: 3.6, kind: 'glass' },
    ] },
    { id: 'sm_s', x0: -38, z0: 48, x1: -10.5, z1: 48, y0: 0, y1: 5, t: 0.3, mat: 'plaster', openings: [
      { a: 2, b: 5, y0: 1.2, y1: 3.6, kind: 'glass' },
      { a: 8, b: 11, y0: 1.2, y1: 3.6, kind: 'glass' },
      { a: 14, b: 17, y0: 1.0, y1: 3.4, kind: 'broken' },
      { a: 20, b: 23, y0: 1.2, y1: 3.6, kind: 'glass' },
      { a: 25, b: 27, y0: 1.2, y1: 3.6, kind: 'glass' },
    ] },
    { id: 'sm_sr_e', x0: -33, z0: 38, x1: -33, z1: 48, y0: 0.15, y1: 5, t: 0.2, mat: 'plaster', openings: [
      { a: 2, b: 3.3, y0: 0.15, y1: 2.4, kind: 'door' },     // storeroom door z 40..41.3
    ] },
    { id: 'sm_sr_n', x0: -38, z0: 38, x1: -33, z1: 38, y0: 0.15, y1: 5, t: 0.2, mat: 'plaster', openings: [] },

    /* ---- pharmacy (x 10.5..22, z 26..36, floor 0.15) ---- */
    { id: 'ph_w', x0: 10.5, z0: 26, x1: 10.5, z1: 36, y0: 0, y1: 4.2, t: 0.3, mat: 'plaster', openings: [
      { a: 0.5, b: 3, y0: 0.8, y1: 3.0, kind: 'glass' },
      { a: 4, b: 5.6, y0: 0.15, y1: 2.6, kind: 'door' },     // door z 30..31.6
      { a: 7, b: 9.5, y0: 0.8, y1: 3.0, kind: 'glass' },
    ] },
    { id: 'ph_e', x0: 22, z0: 26, x1: 22, z1: 36, y0: 0, y1: 4.2, t: 0.3, mat: 'plaster', openings: [] },
    { id: 'ph_n', x0: 10.5, z0: 26, x1: 22, z1: 26, y0: 0, y1: 4.2, t: 0.3, mat: 'plaster', openings: [
      { a: 2, b: 5, y0: 1.0, y1: 3.0, kind: 'glass' },
    ] },
    { id: 'ph_s', x0: 10.5, z0: 36, x1: 22, z1: 36, y0: 0, y1: 4.2, t: 0.3, mat: 'plaster', openings: [] },

    /* ---- ST. MERCY hospital (x 10.5..46, z -24..4, floor 0.15, 4.2 m) ---- */
    { id: 'ho_w', x0: 10.5, z0: -24, x1: 10.5, z1: 4, y0: 0, y1: 4.2, t: 0.35, mat: 'wall_tile', openings: [
      { a: 2, b: 5, y0: 1.2, y1: 3.0, kind: 'glass' },
      { a: 12, b: 16, y0: 0.15, y1: 3.0, kind: 'double' },   // main entrance z -12..-8
      { a: 20, b: 23, y0: 1.2, y1: 3.0, kind: 'glass' },
    ] },
    { id: 'ho_e', x0: 46, z0: -24, x1: 46, z1: 4, y0: 0, y1: 4.2, t: 0.35, mat: 'wall_tile', openings: [
      { a: 3, b: 6, y0: 1.2, y1: 3.0, kind: 'glass' },
      { a: 10, b: 13, y0: 1.2, y1: 3.0, kind: 'glass' },
      { a: 18, b: 21, y0: 1.2, y1: 3.0, kind: 'glass' },
      { a: 25, b: 28, y0: 1.2, y1: 3.0, kind: 'glass' },
    ] },
    { id: 'ho_n', x0: 10.5, z0: -24, x1: 46, z1: -24, y0: 0, y1: 4.2, t: 0.35, mat: 'wall_tile', openings: [
      { a: 2, b: 5, y0: 1.2, y1: 3.0, kind: 'glass' },
      { a: 8, b: 11, y0: 1.2, y1: 3.0, kind: 'glass' },
      { a: 14, b: 17, y0: 1.2, y1: 3.0, kind: 'glass' },
      { a: 23.5, b: 25.5, y0: 0.15, y1: 2.6, kind: 'door' }, // side exit x 34..36
      { a: 28, b: 31, y0: 1.2, y1: 3.0, kind: 'glass' },
      { a: 33, b: 35, y0: 1.2, y1: 3.0, kind: 'glass' },
    ] },
    { id: 'ho_s', x0: 10.5, z0: 4, x1: 46, z1: 4, y0: 0, y1: 4.2, t: 0.35, mat: 'wall_tile', openings: [
      { a: 2, b: 5, y0: 1.2, y1: 3.0, kind: 'glass' },
      { a: 8, b: 11, y0: 1.2, y1: 3.0, kind: 'glass' },
      { a: 14, b: 17, y0: 1.2, y1: 3.0, kind: 'glass' },
      { a: 20, b: 23, y0: 1.2, y1: 3.0, kind: 'glass' },
      { a: 26, b: 29, y0: 1.2, y1: 3.0, kind: 'glass' },
      { a: 32, b: 35, y0: 1.2, y1: 3.0, kind: 'glass' },
    ] },
    { id: 'ho_lob_e', x0: 20, z0: -24, x1: 20, z1: 4, y0: 0.15, y1: 4.2, t: 0.25, mat: 'wall_tile', openings: [
      { a: 12.5, b: 15.5, y0: 0.15, y1: 3.0, kind: 'gap' },  // lobby -> corridor
      { a: 20, b: 21.3, y0: 0.15, y1: 2.4, kind: 'door' },   // lobby -> theatre
    ] },
    { id: 'ho_cor_n', x0: 20, z0: -11.5, x1: 46, z1: -11.5, y0: 0.15, y1: 4.2, t: 0.2, mat: 'wall_tile', openings: [
      { a: 3, b: 4.3, y0: 0.15, y1: 2.4, kind: 'door' },
      { a: 11.5, b: 12.8, y0: 0.15, y1: 2.4, kind: 'door' },
      { a: 20, b: 21.3, y0: 0.15, y1: 2.4, kind: 'door' },
    ] },
    { id: 'ho_cor_s', x0: 20, z0: -8.5, x1: 46, z1: -8.5, y0: 0.15, y1: 4.2, t: 0.2, mat: 'wall_tile', openings: [
      { a: 4, b: 5.3, y0: 0.15, y1: 2.4, kind: 'door' },
      { a: 14, b: 15.3, y0: 0.15, y1: 2.4, kind: 'door' },
      { a: 21, b: 22.3, y0: 0.15, y1: 2.4, kind: 'door' },
    ] },
    { id: 'ho_w1p', x0: 28.6, z0: -24, x1: 28.6, z1: -11.5, y0: 0.15, y1: 4.2, t: 0.2, mat: 'wall_tile', openings: [] },
    { id: 'ho_w2p', x0: 37.2, z0: -24, x1: 37.2, z1: -11.5, y0: 0.15, y1: 4.2, t: 0.2, mat: 'wall_tile', openings: [] },
    { id: 'ho_s1p', x0: 32, z0: -8.5, x1: 32, z1: 4, y0: 0.15, y1: 4.2, t: 0.2, mat: 'wall_tile', openings: [] },
    { id: 'ho_s2p', x0: 39, z0: -8.5, x1: 39, z1: 4, y0: 0.15, y1: 4.2, t: 0.2, mat: 'wall_tile', openings: [] },
    { id: 'ho_glass', x0: 10.5, z0: -14, x1: 20, z1: -14, y0: 0.15, y1: 3.2, t: 0.12, mat: 'glass', openings: [
      { a: 1.5, b: 3.5, y0: 0.15, y1: 2.8, kind: 'gap' },    // x 12..14
    ] },

    /* ---- parking garage (x 22..40, z 22..36, 4.2 m, roof lootable) ---- */
    { id: 'ga_n', x0: 22, z0: 22, x1: 40, z1: 22, y0: 0, y1: 4.2, t: 0.3, mat: 'concrete', openings: [
      { a: 3, b: 15, y0: 0, y1: 3.6, kind: 'gap' },
    ] },
    { id: 'ga_e', x0: 40, z0: 22, x1: 40, z1: 36, y0: 0, y1: 4.2, t: 0.3, mat: 'concrete', openings: [
      { a: 4, b: 10, y0: 0, y1: 3.6, kind: 'gap' },
    ] },
    { id: 'ga_s', x0: 22, z0: 36, x1: 40, z1: 36, y0: 0, y1: 4.2, t: 0.3, mat: 'concrete', openings: [] },
    { id: 'ga_w', x0: 22, z0: 22, x1: 22, z1: 36, y0: 0, y1: 4.2, t: 0.3, mat: 'concrete', openings: [] },
    { id: 'ga_pn', x0: 22, z0: 22, x1: 40, z1: 22, y0: 4.5, y1: 5.3, t: 0.25, mat: 'concrete', openings: [] },
    { id: 'ga_pe', x0: 40, z0: 22, x1: 40, z1: 36, y0: 4.5, y1: 5.3, t: 0.25, mat: 'concrete', openings: [] },
    { id: 'ga_ps', x0: 22, z0: 36, x1: 40, z1: 36, y0: 4.5, y1: 5.3, t: 0.25, mat: 'concrete', openings: [] },
    { id: 'ga_pw', x0: 22, z0: 22, x1: 22, z1: 36, y0: 4.5, y1: 5.3, t: 0.25, mat: 'concrete', openings: [] },
  ],

  ceilings: [
    { x0: -38, x1: -10.5, z0: 26, z1: 48, y: 4.6, broken: [{ x: -24, z: 30, r: 2.2 }, { x: -16, z: 44, r: 1.4 }] },
    { x0: 10.5, x1: 22, z0: 26, z1: 36, y: 4.0, broken: [] },
    { x0: 10.5, x1: 46, z0: -24, z1: 4, y: 4.2, broken: [{ x: 44, z: -20, r: 1.6 }] },
    { x0: 22, x1: 40, z0: 22, z1: 36, y: 4.2, broken: [] },
  ],

  floors: [
    { x0: -38, x1: -10.5, z0: 26, z1: 48, y: 0.15, mat: 'tile' },
    { x0: 10.5, x1: 22, z0: 26, z1: 36, y: 0.15, mat: 'tile' },
    { x0: 10.5, x1: 46, z0: -24, z1: 4, y: 0.15, mat: 'tile' },
    { x0: 22, x1: 40, z0: 22, z1: 36, y: 0.15, mat: 'concrete' },
    { x0: 22, x1: 40, z0: 22, z1: 36, y: 4.5, mat: 'concrete' },
  ],

  // baked models. vehicles are long along z at yaw 0; p_barrier long along x.
  props: [
    /* wrecks — avenue + Kessler, always leaving >= 1.6 m of continuous route */
    { model: 'v_sedan', x: -4.8, z: 72, yaw: 0.10, tint: 0x6b6f74, tag: 'wreck' },
    { model: 'v_suv', x: 4.4, z: 64, yaw: -0.15, tint: 0x3a3f45, tag: 'wreck' },
    { model: 'v_sedan', x: -2.4, z: 56, yaw: 0.05, tint: 0x7a2b2b, tag: 'wreck' },
    { model: 'v_sedan', x: 3.8, z: 48, yaw: 0.40, tint: 0x2b2b2b, tag: 'wreck' },
    { model: 'v_bus', x: -2.2, z: 33, yaw: 1.6308, tint: 0x8a8f96, tag: 'wreck' },   // jack-knifed, 3 m gap east
    { model: 'v_sedan', x: 5.0, z: 25.5, yaw: -0.30, tint: 0x555a60, tag: 'wreck' },
    { model: 'v_suv', x: -4.6, z: 8, yaw: 0.25, tint: 0x40484f, tag: 'wreck' },
    { model: 'v_sedan', x: 2.0, z: -2, yaw: -0.12, tint: 0x6e6a63, tag: 'wreck' },
    { model: 'v_sedan', x: -4.2, z: -10, yaw: 0.18, tint: 0x2f3a44, tag: 'wreck' },
    { model: 'v_ambulance', x: 6.2, z: -10.5, yaw: 0.08, tint: 0xd8d8d8, tag: 'wreck' },
    { model: 'v_humvee', x: 4.6, z: -26.5, yaw: -0.15, tint: 0x4a4f3a, tag: 'wreck' },
    { model: 'v_sedan', x: -30, z: 11, yaw: 1.6708, tint: 0x5a5f66, tag: 'wreck' },
    { model: 'v_suv', x: -14, z: 17, yaw: 1.3708, tint: 0x33383e, tag: 'wreck' },
    { model: 'v_sedan', x: 26, z: 16, yaw: 1.4208, tint: 0x707070, tag: 'wreck' },
    { model: 'v_sedan', x: 20, z: -50, yaw: 0.60, tint: 0x3c3c3c, tag: 'wreck' },

    /* checkpoint */
    { model: 'p_barrier', x: -7.5, z: -22, yaw: 0 },
    { model: 'p_barrier', x: -5.1, z: -22, yaw: 0 },
    { model: 'p_barrier', x: -2.7, z: -22, yaw: 0 },
    { model: 'p_barrier', x: 2.7, z: -22, yaw: 0 },
    { model: 'p_barrier', x: 5.1, z: -22, yaw: 0 },
    { model: 'p_barrier', x: 7.5, z: -22, yaw: 0 },
    { model: 'p_sandbags', x: -9.6, z: -22, yaw: 0 },
    { model: 'p_sandbags', x: 9.6, z: -22, yaw: 0 },
    { model: 'p_dumpster', x: -9, z: -29, yaw: 0.1 },
    { model: 'p_dumpster', x: 9, z: -29, yaw: -0.1 },
    { model: 'p_generator', x: -9, z: -19.5, yaw: 0, tag: 'generator' },

    /* street furniture */
    { model: 'p_hydrant', x: -8.5, z: 40, yaw: 0 },
    { model: 'p_hydrant', x: 8.5, z: 10, yaw: 0 },
    { model: 'p_hydrant', x: -9, z: -34, yaw: 0 },
    { model: 'p_hydrant', x: 9, z: -34, yaw: 0 },
    { model: 'p_cart', x: -13.5, z: 41.5, yaw: 0.4 },
    { model: 'p_cart', x: 14, z: 33, yaw: 0.3 },

    /* alleys */
    { model: 'p_dumpster', x: -41, z: 34, yaw: 0.1 },
    { model: 'p_dumpster', x: -41, z: 48, yaw: -0.2 },
    { model: 'p_cart', x: -20, z: 44, yaw: 0.7 },
    { model: 'p_bags', x: -41.5, z: 26, yaw: 0 },
    { model: 'p_bags', x: -41.5, z: 50, yaw: 0 },

    /* plaza + roof cache */
    { model: 'p_cart', x: 14, z: -28, yaw: 0.2 },
    { model: 'p_bags', x: -21, z: -36, yaw: 0 },
    { model: 'p_bags', x: -11, z: -36, yaw: 0 },
    { model: 'p_bags', x: -21, z: -44, yaw: 0 },
    { model: 'p_bags', x: -11, z: -44, yaw: 0 },
    { model: 'p_dumpster', x: -38, z: -50, yaw: 0.3 },
    { model: 'p_dumpster', x: 38, z: -52, yaw: -0.4 },
    { model: 'p_guncase', x: 30, z: 28, y: 4.5, yaw: 0.3, tag: 'roof_cache' },
    { model: 'p_cart', x: 24, z: -50, yaw: 0.5 },

    /* hospital beds (ward 3 door is choked by a bed) */
    { model: 'p_bed', x: 22.5, z: -20, yaw: 0 },
    { model: 'p_bed', x: 22.5, z: -16, yaw: 0 },
    { model: 'p_bed', x: 26.5, z: -20, yaw: 0 },
    { model: 'p_bed', x: 31, z: -20, yaw: 0 },
    { model: 'p_bed', x: 31, z: -16, yaw: 0 },
    { model: 'p_bed', x: 35, z: -20, yaw: 0 },
    { model: 'p_bed', x: 39.5, z: -20, yaw: 0 },
    { model: 'p_bed', x: 39.5, z: -16, yaw: 0 },
    { model: 'p_bed', x: 43.5, z: -20, yaw: 0 },
    { model: 'p_bed', x: 40.6, z: -14, yaw: 0 },
  ],

  // boxes built at run time. w along x, d along z at yaw 0.
  furniture: [
    /* FRESHWAY sales floor: 5 gondola rows E-W, 2.2 m aisles, one toppled */
    { kind: 'shelf', x: -23, z: 29.0, w: 16, d: 0.9, h: 1.9, yaw: 0, fill: 0.8 },
    { kind: 'shelf', x: -23, z: 32.1, w: 16, d: 0.9, h: 1.9, yaw: 0, fill: 0.7 },
    { kind: 'shelf', x: -23, z: 35.2, w: 16, d: 0.9, h: 1.9, yaw: 0, fill: 0.6 },
    { kind: 'shelf', x: -23, z: 38.3, w: 16, d: 0.9, h: 1.9, yaw: 0, fill: 0.5 },
    { kind: 'shelf', x: -23, z: 41.4, w: 16, d: 0.9, h: 1.9, yaw: 0, fill: 0.4 },
    { kind: 'shelf', x: -18, z: 36.75, w: 5, d: 0.9, h: 1.9, yaw: 0, fallen: true, fill: 0.3 },
    { kind: 'freezer', x: -30.5, z: 46.5, w: 4.5, d: 0.8, h: 2.2, yaw: 0 },
    { kind: 'freezer', x: -25.5, z: 46.5, w: 4.5, d: 0.8, h: 2.2, yaw: 0 },
    { kind: 'freezer', x: -20.5, z: 46.5, w: 4.5, d: 0.8, h: 2.2, yaw: 0 },
    { kind: 'freezer', x: -15.5, z: 46.5, w: 4.5, d: 0.8, h: 2.2, yaw: 0 },
    { kind: 'checkout', x: -13.5, z: 30, w: 2.0, d: 0.7, h: 1.0, yaw: 0 },
    { kind: 'checkout', x: -13.5, z: 32.5, w: 2.0, d: 0.7, h: 1.0, yaw: 0 },
    { kind: 'checkout', x: -13.5, z: 35, w: 2.0, d: 0.7, h: 1.0, yaw: 0 },
    { kind: 'counter', x: -35, z: 28, w: 3.0, d: 1.2, h: 1.0, yaw: 0 },
    { kind: 'counter', x: -35, z: 32, w: 3.0, d: 1.2, h: 1.0, yaw: 0 },
    { kind: 'counter', x: -35, z: 36, w: 3.0, d: 1.2, h: 1.0, yaw: 0 },
    { kind: 'pallet', x: -34.5, z: 46.5, w: 1.2, d: 1.0, h: 0.15, yaw: 0 },
    { kind: 'boxes', x: -12, z: 47, w: 1.4, d: 1.2, h: 1.2, yaw: 0 },
    /* storeroom x -38..-33, z 38..48 */
    { kind: 'shelf', x: -37.3, z: 40.0, w: 0.6, d: 2.8, h: 2.0, yaw: 0, fill: 0.9 },
    { kind: 'shelf', x: -37.3, z: 46.25, w: 0.6, d: 2.5, h: 2.0, yaw: 0, fill: 0.8 },
    { kind: 'boxes', x: -34.5, z: 46.5, w: 1.4, d: 1.4, h: 1.2, yaw: 0 },
    { kind: 'cabinet', x: -33.6, z: 44.75, w: 0.6, d: 1.5, h: 1.8, yaw: 0 },

    /* hospital */
    { kind: 'counter', x: 15, z: -19, w: 3.0, d: 0.8, h: 1.1, yaw: 0 },
    { kind: 'chairs', x: 13.5, z: -6, w: 3.0, d: 0.6, h: 0.9, yaw: 0 },
    { kind: 'chairs', x: 13.5, z: -3, w: 3.0, d: 0.6, h: 0.9, yaw: 0 },
    { kind: 'chairs', x: 17, z: -6, w: 3.0, d: 0.6, h: 0.9, yaw: 0 },
    { kind: 'chairs', x: 17, z: -3, w: 3.0, d: 0.6, h: 0.9, yaw: 0 },
    { kind: 'stretcher', x: 12.5, z: -20, w: 0.8, d: 2.0, h: 0.7, yaw: 0 },
    { kind: 'stretcher', x: 12.5, z: -22.5, w: 0.8, d: 2.0, h: 0.7, yaw: 0 },
    { kind: 'iv', x: 24, z: -18, w: 0.4, d: 0.4, h: 1.8, yaw: 0 },
    { kind: 'iv', x: 30, z: -18, w: 0.4, d: 0.4, h: 1.8, yaw: 0 },
    { kind: 'iv', x: 41, z: -18, w: 0.4, d: 0.4, h: 1.8, yaw: 0 },
    { kind: 'monitor', x: 24, z: -21, w: 0.5, d: 0.4, h: 1.4, yaw: 0 },
    { kind: 'monitor', x: 33, z: -21, w: 0.5, d: 0.4, h: 1.4, yaw: 0 },
    { kind: 'monitor', x: 28, z: -2, w: 0.5, d: 0.4, h: 1.4, yaw: 0 },
    { kind: 'cabinet', x: 21, z: -22, w: 0.6, d: 1.5, h: 2.0, yaw: 0 },
    { kind: 'cabinet', x: 30, z: -22, w: 0.6, d: 1.5, h: 2.0, yaw: 0 },
    { kind: 'cabinet', x: 45, z: -22, w: 0.6, d: 1.5, h: 2.0, yaw: 0 },
    { kind: 'desk', x: 42, z: -2, w: 2.0, d: 1.0, h: 0.8, yaw: 0 },
    { kind: 'chairs', x: 42, z: -0.5, w: 0.8, d: 0.8, h: 0.9, yaw: 0 },
    { kind: 'locker', x: 33, z: 2, w: 0.6, d: 1.2, h: 2.0, yaw: 0 },
    { kind: 'locker', x: 34, z: 2, w: 0.6, d: 1.2, h: 2.0, yaw: 0 },
    { kind: 'boxes', x: 34.5, z: -6.5, w: 1.4, d: 1.2, h: 1.2, yaw: 0 },
    { kind: 'curtain', x: 24.5, z: -18, w: 0.1, d: 3.0, h: 2.2, yaw: 0 },
    { kind: 'curtain', x: 36.2, z: -18, w: 0.1, d: 3.0, h: 2.2, yaw: 0 },
    { kind: 'curtain', x: 41.5, z: -18, w: 0.1, d: 3.0, h: 2.2, yaw: 0 },

    /* checkpoint + plaza */
    { kind: 'tent', x: -16, z: -40, w: 7, d: 5, h: 3, yaw: 0 },
    { kind: 'stretcher', x: -18, z: -40, w: 0.8, d: 2.0, h: 0.7, yaw: 0 },
    { kind: 'stretcher', x: -14, z: -40, w: 0.8, d: 2.0, h: 0.7, yaw: 0 },
    { kind: 'watchtower', x: -8.5, z: -24, w: 3, d: 3, h: 8, yaw: 0 },
    { kind: 'floodlight', x: -6, z: -20, w: 0.6, d: 0.6, h: 7, yaw: PI },
    { kind: 'floodlight', x: 6, z: -20, w: 0.6, d: 0.6, h: 7, yaw: PI },
    { kind: 'tentsmall', x: 8.5, z: -19.5, w: 3, d: 3, h: 2.4, yaw: 0 },
    { kind: 'hesco', x: -9, z: -27.5, w: 2, d: 1.2, h: 1.2, yaw: 0 },
    { kind: 'hesco', x: 9, z: -27.5, w: 2, d: 1.2, h: 1.2, yaw: 0 },
    { kind: 'hesco', x: 9, z: -25, w: 2, d: 1.2, h: 1.2, yaw: 0 },
    { kind: 'fence', x: -10.2, z: -24, w: 10, d: 0.2, h: 2.6, yaw: PI / 2 },
    { kind: 'fence', x: 10.2, z: -24, w: 10, d: 0.2, h: 2.6, yaw: PI / 2 },
    { kind: 'jersey', x: -6, z: -30, w: 2.4, d: 0.6, h: 0.9, yaw: 0 },
    { kind: 'jersey', x: 6, z: -30, w: 2.4, d: 0.6, h: 0.9, yaw: 0 },
    { kind: 'bench', x: -30, z: -45, w: 2.0, d: 0.6, h: 0.5, yaw: 0 },
    { kind: 'bench', x: 30, z: -45, w: 2.0, d: 0.6, h: 0.5, yaw: 0 },
    { kind: 'bench', x: -30, z: -65, w: 2.0, d: 0.6, h: 0.5, yaw: 0 },
    { kind: 'bench', x: 30, z: -65, w: 2.0, d: 0.6, h: 0.5, yaw: 0 },
    { kind: 'rubble', x: -12.5, z: 1, w: 5, d: 6, h: 2.5, r: 2.5 },
    { kind: 'rubble', x: -35, z: -55, w: 4, d: 4, h: 1.6, r: 2 },
    { kind: 'container', x: 43.5, z: 25, w: 6, d: 2.4, h: 2.6, yaw: PI / 2 },
    { kind: 'container', x: -41, z: 56, w: 6, d: 2.4, h: 2.6, yaw: PI / 2 },
    { kind: 'scaffold', x: 36, z: 30, w: 2, d: 2, h: 4.5, yaw: 0 },
    { kind: 'ladder', x: 40.4, z: 34, w: 0.6, d: 0.3, h: 4.5, yaw: PI / 2 },
    { kind: 'pallet', x: 30, z: 24, w: 1.2, d: 1.0, h: 0.15, yaw: 0 },
    { kind: 'pallet', x: 26, z: 32, w: 1.2, d: 1.0, h: 0.15, yaw: 0 },
    { kind: 'boxes', x: 24, z: 28, w: 1.4, d: 1.2, h: 1.2, yaw: 0 },
    { kind: 'antenna', x: 0, z: -80, w: 0.4, d: 0.4, h: 14, yaw: 0 },
    { kind: 'collapsed_overpass', x: 0, z: 82.5, w: 26, d: 6, h: 9, yaw: 0 },
    { kind: 'barricade', x: -4, z: 78, w: 2.4, d: 0.4, h: 1.1, yaw: 0.3 },
    { kind: 'barricade', x: 5, z: 70, w: 2.4, d: 0.4, h: 1.1, yaw: -0.2 },
  ],

  lamps: [
    { x: -9, z: 78, yaw: 0, on: false, broken: true },
    { x: 9, z: 56, yaw: PI, on: true, broken: false },
    { x: -9, z: 34, yaw: 0, on: false, broken: true },
    { x: 9, z: 12, yaw: PI, on: true, broken: false },
    { x: -9, z: -10, yaw: 0, on: false, broken: true },
    { x: 9, z: -28, yaw: PI, on: true, broken: false },
    { x: -50, z: 7, yaw: 0, on: false, broken: true },
    { x: -28, z: 21, yaw: PI, on: false, broken: true },
    { x: -9, z: 7, yaw: 0, on: false, broken: true },
    { x: 16, z: 21, yaw: PI, on: true, broken: false },
    { x: 38, z: 7, yaw: 0, on: false, broken: true },
    { x: 60, z: 21, yaw: PI, on: false, broken: true },
    { x: -30, z: -40, yaw: 0, on: false, broken: true },
    { x: 30, z: -40, yaw: PI, on: true, broken: false },
    { x: -30, z: -70, yaw: 0, on: false, broken: true },
    { x: 30, z: -70, yaw: PI, on: false, broken: true },
    { x: 0, z: -80, yaw: 0, on: false, broken: true },
  ],

  lights: [
    /* FRESHWAY fluorescents */
    { x: -30, y: 4.2, z: 30, color: 0xdfefff, intensity: 6, radius: 12, flicker: 0, fog: 1 },
    { x: -22, y: 4.2, z: 30, color: 0xdfefff, intensity: 6, radius: 12, flicker: 0, fog: 1 },
    { x: -16, y: 4.2, z: 34, color: 0xdfefff, intensity: 5, radius: 11, flicker: 1, fog: 1 },
    { x: -26, y: 4.2, z: 40, color: 0xdfefff, intensity: 6, radius: 12, flicker: 0, fog: 1 },
    { x: -18, y: 4.2, z: 44, color: 0xdfefff, intensity: 5, radius: 11, flicker: 0.7, fog: 1 },
    { x: -35, y: 4.2, z: 44, color: 0xffd9a0, intensity: 3, radius: 8, flicker: 0.3, fog: 1 },
    /* pharmacy */
    { x: 16, y: 3.6, z: 31, color: 0xcfe6ff, intensity: 4, radius: 8, flicker: 0.6, fog: 1 },
    /* hospital */
    { x: 15, y: 3.8, z: -19, color: 0xff2222, intensity: 4, radius: 8, flicker: 0.5, fog: 1 },
    { x: 15, y: 3.8, z: -6, color: 0xcfe6ff, intensity: 5, radius: 10, flicker: 0, fog: 1 },
    { x: 24, y: 3.8, z: -10, color: 0xcfe6ff, intensity: 4, radius: 9, flicker: 0.8, fog: 1 },
    { x: 33, y: 3.8, z: -10, color: 0xcfe6ff, intensity: 4, radius: 9, flicker: 0, fog: 1 },
    { x: 42, y: 3.8, z: -10, color: 0xcfe6ff, intensity: 4, radius: 9, flicker: 0.4, fog: 1 },
    { x: 24, y: 3.8, z: -18, color: 0xcfe6ff, intensity: 3, radius: 8, flicker: 0, fog: 1 },
    { x: 33, y: 3.8, z: -18, color: 0xcfe6ff, intensity: 3, radius: 8, flicker: 0.5, fog: 1 },
    { x: 42, y: 3.8, z: -18, color: 0xcfe6ff, intensity: 3, radius: 8, flicker: 0, fog: 1 },
    { x: 26, y: 3.8, z: -2, color: 0xcfe6ff, intensity: 5, radius: 9, flicker: 0, fog: 1 },
    { x: 35, y: 3.8, z: -2, color: 0xcfe6ff, intensity: 3, radius: 7, flicker: 0.6, fog: 1 },
    { x: 42, y: 3.8, z: -2, color: 0xcfe6ff, intensity: 3, radius: 7, flicker: 0, fog: 1 },
    /* checkpoint floodlights + watchtower */
    { x: -6, y: 6.5, z: -20, color: 0xfff0d0, intensity: 40, radius: 35, flicker: 0, fog: 0.6 },
    { x: 6, y: 6.5, z: -20, color: 0xfff0d0, intensity: 40, radius: 35, flicker: 0, fog: 0.6 },
    { x: -8.5, y: 7, z: -24, color: 0xff4444, intensity: 8, radius: 12, flicker: 0.3, fog: 1 },
    /* evacuation beacon (powered by the checkpoint generator) */
    { x: -16, y: 6, z: -40, color: 0x3388ff, intensity: 10, radius: 20, flicker: 0.2, fog: 1 },
    /* neon remains */
    { x: -10.3, y: 4.3, z: 36, color: 0xff4466, intensity: 5, radius: 8, flicker: 0.9, fog: 1 },
    { x: 10.3, y: 3.6, z: 31, color: 0x44ff88, intensity: 4, radius: 7, flicker: 0.5, fog: 1 },
    { x: -10.3, y: 5.5, z: -10, color: 0xffaa33, intensity: 4, radius: 9, flicker: 0.7, fog: 1 },
    /* working street lamps */
    { x: 9, y: 6, z: 56, color: 0xffb066, intensity: 12, radius: 14, flicker: 0, fog: 1 },
    { x: 9, y: 6, z: 12, color: 0xffb066, intensity: 12, radius: 14, flicker: 0, fog: 1 },
    { x: 9, y: 6, z: -28, color: 0xffb066, intensity: 12, radius: 14, flicker: 0, fog: 1 },
    { x: 16, y: 6, z: 21, color: 0xffb066, intensity: 12, radius: 14, flicker: 0, fog: 1 },
    { x: 30, y: 6, z: -40, color: 0xffb066, intensity: 12, radius: 14, flicker: 0, fog: 1 },
  ],

  fires: [
    { x: -2.2, y: 1.0, z: 33, size: 2.5 },
    { x: 3.8, y: 0.8, z: 48, size: 1.8 },
    { x: -20, y: 0.3, z: 50, size: 0.8 },
    { x: -6, y: 0.3, z: -19, size: 0.8 },
    { x: -10.2, y: 8, z: -10, size: 2.0 },
    { x: -30, y: 0.8, z: 11, size: 1.8 },
    { x: -41, y: 0.5, z: 30, size: 1.2 },
    { x: -30, y: 0.3, z: -50, size: 1.0 },
    { x: 20, y: 0.8, z: -50, size: 2.0 },
  ],

  cables: [
    { ax: -10.5, ay: 9, az: 44, bx: 10.5, by: 8, bz: 44, sag: 3 },
    { ax: -10.5, ay: 10, az: 60, bx: 10.5, by: 9, bz: 60, sag: 2.5 },
    { ax: -43, ay: 9, az: 50, bx: -10.5, by: 8, bz: 50, sag: 2 },
    { ax: -43, ay: 8, az: 30, bx: -38, by: 7.5, bz: 30, sag: 1 },
    { ax: 10.5, ay: 10, az: -26, bx: 46, by: 9, bz: -26, sag: 2.5 },
    { ax: -10.5, ay: 12, az: -20, bx: 10.5, by: 11, bz: -20, sag: 3 },
    { ax: -38, ay: 8, az: 24, bx: -10.5, by: 7, bz: 24, sag: 2 },
  ],

  // signs, graffiti, posters, road paint, blood and drag marks.
  // coordinates are exactly on the surface; the builder adds the offset.
  decals: [
    /* avenue centre line */
    { sign: 'ROAD_DASH', x: 0, y: 0.02, z: 78, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0 },
    { sign: 'ROAD_DASH', x: 0, y: 0.02, z: 72, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0 },
    { sign: 'ROAD_DASH', x: 0, y: 0.02, z: 66, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0 },
    { sign: 'ROAD_DASH', x: 0, y: 0.02, z: 60, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0 },
    { sign: 'ROAD_DASH', x: 0, y: 0.02, z: 54, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0 },
    { sign: 'ROAD_DASH', x: 0, y: 0.02, z: 48, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0 },
    { sign: 'ROAD_DASH', x: 0, y: 0.02, z: 42, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0 },
    { sign: 'ROAD_DASH', x: 0, y: 0.02, z: 36, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0 },
    { sign: 'ROAD_DASH', x: 0, y: 0.02, z: 30, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0 },
    { sign: 'ROAD_DASH', x: 0, y: 0.02, z: 24, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0 },
    { sign: 'ROAD_DASH', x: 0, y: 0.02, z: 18, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0 },
    { sign: 'ROAD_DASH', x: 0, y: 0.02, z: 12, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0 },
    { sign: 'ROAD_DASH', x: 0, y: 0.02, z: 6, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0 },
    { sign: 'ROAD_DASH', x: 0, y: 0.02, z: 0, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0 },
    { sign: 'ROAD_DASH', x: 0, y: 0.02, z: -6, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0 },
    { sign: 'ROAD_DASH', x: 0, y: 0.02, z: -12, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0 },
    { sign: 'ROAD_DASH', x: 0, y: 0.02, z: -18, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0 },
    { sign: 'ROAD_DASH', x: 0, y: 0.02, z: -24, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0 },
    { sign: 'ROAD_CROSS', x: 0, y: 0.02, z: 8.2, nx: 0, ny: 1, nz: 0, w: 14, yaw: 0 },
    { sign: 'ROAD_CROSS', x: 0, y: 0.02, z: 19.2, nx: 0, ny: 1, nz: 0, w: 14, yaw: 0 },
    { sign: 'ROAD_ARROW', x: 3.5, y: 0.02, z: 60, nx: 0, ny: 1, nz: 0, w: 2, yaw: PI },
    { sign: 'ROAD_ARROW', x: -3.5, y: 0.02, z: 40, nx: 0, ny: 1, nz: 0, w: 2, yaw: PI },
    { sign: 'ROAD_ARROW', x: 3.5, y: 0.02, z: 0, nx: 0, ny: 1, nz: 0, w: 2, yaw: 0 },
    { sign: 'ROAD_HELIPAD_H', x: 0, y: 0.02, z: -60, nx: 0, ny: 1, nz: 0, w: 10, yaw: 0 },
    { sign: 'ROAD_HELIPAD_CIRCLE', x: 0, y: 0.02, z: -60, nx: 0, ny: 1, nz: 0, w: 14, yaw: 0 },
    { sign: 'ROAD_EVAC', x: -16, y: 0.02, z: -40, nx: 0, ny: 1, nz: 0, w: 8, yaw: 0 },
    { sign: 'ROAD_CHECKPOINT', x: 0, y: 0.02, z: -24, nx: 0, ny: 1, nz: 0, w: 10, yaw: 0 },
    { sign: 'ROAD_ARROW_N', x: 0, y: 0.02, z: -34, nx: 0, ny: 1, nz: 0, w: 3, yaw: PI },
    /* blood pools */
    { sign: 'BLOOD1', x: -2, y: 0.02, z: 70, nx: 0, ny: 1, nz: 0, w: 2.5, yaw: 0.4 },
    { sign: 'BLOOD2', x: 4, y: 0.02, z: 52, nx: 0, ny: 1, nz: 0, w: 1.8, yaw: 1.1 },
    { sign: 'BLOOD3', x: -5, y: 0.02, z: 30, nx: 0, ny: 1, nz: 0, w: 3.0, yaw: 2.2 },
    { sign: 'BLOOD4', x: 2, y: 0.02, z: 10, nx: 0, ny: 1, nz: 0, w: 2.0, yaw: 0.7 },
    { sign: 'BLOOD5', x: -3, y: 0.02, z: -8, nx: 0, ny: 1, nz: 0, w: 2.2, yaw: 1.9 },
    { sign: 'BLOOD6', x: 1, y: 0.02, z: -20, nx: 0, ny: 1, nz: 0, w: 2.8, yaw: 0.2 },
    { sign: 'BLOOD1', x: -14, y: 0.02, z: -38, nx: 0, ny: 1, nz: 0, w: 3.5, yaw: 2.6 },
    { sign: 'BLOOD2', x: 24, y: 0.02, z: -50, nx: 0, ny: 1, nz: 0, w: 2.5, yaw: 1.4 },
    /* drag marks */
    { sign: 'DRAG1', x: -2, y: 0.02, z: 68, nx: 0, ny: 1, nz: 0, w: 4, yaw: 0 },
    { sign: 'DRAG2', x: 3, y: 0.02, z: 48, nx: 0, ny: 1, nz: 0, w: 3, yaw: 0.3 },
    { sign: 'DRAG3', x: -12, y: 0.02, z: -36, nx: 0, ny: 1, nz: 0, w: 4, yaw: 1.2 },
    /* scorch */
    { sign: 'SCORCH1', x: -2.2, y: 0.02, z: 33, nx: 0, ny: 1, nz: 0, w: 5, yaw: 0 },
    { sign: 'SCORCH2', x: 3.8, y: 0.02, z: 48, nx: 0, ny: 1, nz: 0, w: 3.5, yaw: 0 },
    { sign: 'SCORCH3', x: -30, y: 0.02, z: 11, nx: 0, ny: 1, nz: 0, w: 3.5, yaw: 0 },
    /* cracked asphalt */
    { sign: 'CRACK1', x: 5, y: 0.02, z: 64, nx: 0, ny: 1, nz: 0, w: 4, yaw: 0.5 },
    { sign: 'CRACK2', x: -6, y: 0.02, z: 20, nx: 0, ny: 1, nz: 0, w: 3, yaw: 1.6 },
    { sign: 'CRACK3', x: 2, y: 0.02, z: -14, nx: 0, ny: 1, nz: 0, w: 3, yaw: 2.4 },
    { sign: 'CRACK1', x: -30, y: 0.02, z: -50, nx: 0, ny: 1, nz: 0, w: 5, yaw: 0.9 },
    /* rubble scatter */
    { sign: 'RUBBLE1', x: -12, y: 0.02, z: 1, nx: 0, ny: 1, nz: 0, w: 5, yaw: 0 },
    { sign: 'RUBBLE2', x: -13, y: 0.02, z: -1, nx: 0, ny: 1, nz: 0, w: 4, yaw: 0.8 },
    { sign: 'RUBBLE3', x: 44, y: 0.02, z: -20, nx: 0, ny: 1, nz: 0, w: 3, yaw: 1.3 },
    { sign: 'RUBBLE1', x: -40, y: 0.02, z: 50, nx: 0, ny: 1, nz: 0, w: 3, yaw: 2.1 },
    /* FRESHWAY front (east face x = -10.35) */
    { sign: 'SIGN_FRESHWAY', x: -10.35, y: 4.3, z: 36, nx: 1, ny: 0, nz: 0, w: 8, yaw: 0 },
    { sign: 'GRAF1', x: -10.35, y: 1.6, z: 29, nx: 1, ny: 0, nz: 0, w: 2.5, yaw: 0 },
    { sign: 'POST1', x: -10.35, y: 1.7, z: 44, nx: 1, ny: 0, nz: 0, w: 1.2, yaw: 0 },
    { sign: 'POST2', x: -10.35, y: 1.7, z: 45.5, nx: 1, ny: 0, nz: 0, w: 1.2, yaw: 0 },
    { sign: 'GRAF2', x: -10.35, y: 1.2, z: 40, nx: 1, ny: 0, nz: 0, w: 3, yaw: 0 },
    /* FRESHWAY south + north */
    { sign: 'GRAF3', x: -25, y: 1.8, z: 48.15, nx: 0, ny: 0, nz: 1, w: 4, yaw: 0 },
    { sign: 'POST3', x: -16, y: 1.7, z: 48.15, nx: 0, ny: 0, nz: 1, w: 1.2, yaw: 0 },
    { sign: 'SIGN_FRESHWAY_SIDE', x: -20, y: 3.8, z: 25.85, nx: 0, ny: 0, nz: -1, w: 6, yaw: 0 },
    /* apartments north face */
    { sign: 'GRAF4', x: -20, y: 1.5, z: 51.85, nx: 0, ny: 0, nz: -1, w: 3, yaw: 0 },
    { sign: 'POST4', x: -30, y: 1.6, z: 51.85, nx: 0, ny: 0, nz: -1, w: 1.2, yaw: 0 },
    /* bank east face */
    { sign: 'SIGN_BANK', x: -10.35, y: 5.5, z: -10, nx: 1, ny: 0, nz: 0, w: 7, yaw: 0 },
    { sign: 'GRAF5', x: -10.35, y: 1.4, z: -6, nx: 1, ny: 0, nz: 0, w: 2.5, yaw: 0 },
    /* hospital west + north */
    { sign: 'SIGN_STMERCY', x: 10.325, y: 4.0, z: -10, nx: -1, ny: 0, nz: 0, w: 8, yaw: 0 },
    { sign: 'POST5', x: 10.325, y: 1.7, z: -16, nx: -1, ny: 0, nz: 0, w: 1.2, yaw: 0 },
    { sign: 'GRAF6', x: 10.325, y: 1.3, z: 0, nx: -1, ny: 0, nz: 0, w: 2.5, yaw: 0 },
    { sign: 'SIGN_STMERCY_N', x: 28, y: 4.0, z: -24.175, nx: 0, ny: 0, nz: -1, w: 7, yaw: 0 },
    /* pharmacy + offices + garage */
    { sign: 'SIGN_PHARMACY', x: 10.35, y: 3.6, z: 31, nx: -1, ny: 0, nz: 0, w: 5, yaw: 0 },
    { sign: 'SIGN_OFFICES', x: 10.35, y: 5.0, z: 60, nx: -1, ny: 0, nz: 0, w: 6, yaw: 0 },
    { sign: 'SIGN_PARK', x: 31, y: 3.6, z: 21.85, nx: 0, ny: 0, nz: -1, w: 5, yaw: 0 },
    /* checkpoint barrier face */
    { sign: 'SIGN_CHECKPOINT', x: 0, y: 1.0, z: -21.65, nx: 0, ny: 0, nz: 1, w: 3, yaw: 0 },
    /* evac tent */
    { sign: 'SIGN_EVAC', x: -16, y: 2.2, z: -37.4, nx: 0, ny: 0, nz: 1, w: 4, yaw: 0 },
    /* interior story */
    { sign: 'BLOOD3', x: -35, y: 0.17, z: 44, nx: 0, ny: 1, nz: 0, w: 2, yaw: 0.6 },
    { sign: 'BLOOD4', x: 33, y: 0.17, z: -18, nx: 0, ny: 1, nz: 0, w: 2, yaw: 1.7 },
    { sign: 'BLOOD5', x: 44, y: 0.17, z: -14, nx: 0, ny: 1, nz: 0, w: 1.8, yaw: 0.3 },
    { sign: 'DRAG1', x: 20, y: 0.17, z: -10, nx: 0, ny: 1, nz: 0, w: 4, yaw: PI / 2 },
    { sign: 'SCORCH1', x: -6, y: 0.17, z: -19, nx: 0, ny: 1, nz: 0, w: 2, yaw: 0 },
    /* alley graffiti */
    { sign: 'GRAF7', x: -42.85, y: 1.6, z: 30, nx: 1, ny: 0, nz: 0, w: 3, yaw: 0 },
    { sign: 'GRAF8', x: -38.15, y: 1.5, z: 40, nx: -1, ny: 0, nz: 0, w: 2.5, yaw: 0 },
    { sign: 'POST6', x: -42.85, y: 1.7, z: 60, nx: 1, ny: 0, nz: 0, w: 1.2, yaw: 0 },
    { sign: 'BLOOD6', x: -40.5, y: 0.07, z: 44, nx: 0, ny: 1, nz: 0, w: 2, yaw: 1.0 },
  ],

  trees: [
    { x: -9, z: 72, h: 7.5, seed: 1 }, { x: 9, z: 50, h: 8.0, seed: 2 },
    { x: -9, z: 28, h: 7.0, seed: 3 }, { x: 9, z: 6, h: 8.5, seed: 4 },
    { x: -9, z: -16, h: 7.2, seed: 5 },
    { x: -40, z: 7, h: 8.0, seed: 6 }, { x: -18, z: 21, h: 7.4, seed: 7 },
    { x: 16, z: 7, h: 8.2, seed: 8 }, { x: 26, z: 21, h: 7.0, seed: 9 },
    { x: 48, z: 7, h: 7.8, seed: 10 },
    { x: -32, z: -42, h: 9.0, seed: 11 }, { x: 32, z: -42, h: 8.6, seed: 12 },
    { x: -32, z: -62, h: 9.4, seed: 13 }, { x: 32, z: -62, h: 8.8, seed: 14 },
    { x: -18, z: -78, h: 9.2, seed: 15 }, { x: 18, z: -78, h: 8.4, seed: 16 },
  ],

  plants: makePlants(),
  trash: makeTrash(),

  pickups: [
    /* pharmacy: medkits + pistol ammo */
    { type: 'medkit', x: 12.5, z: 28 }, { type: 'medkit', x: 20, z: 34 },
    { type: 'medkit', x: 16, z: 30 }, { type: 'medkit', x: 19, z: 27.5 },
    { type: 'ammo_pistol', x: 13, z: 34 }, { type: 'ammo_pistol', x: 21, z: 29 },
    /* checkpoint: rifle + shells + a grenade */
    { type: 'ammo_rifle', x: -5, z: -24 }, { type: 'ammo_rifle', x: 0, z: -20 },
    { type: 'ammo_rifle', x: -3, z: -27 }, { type: 'ammo_rifle', x: 3, z: -27 },
    { type: 'ammo_shell', x: -5, z: -20 }, { type: 'ammo_shell', x: 5, z: -20 },
    { type: 'grenade', x: 0, z: -25 },
    /* garage roof cache */
    { type: 'grenade', x: 28, z: 26, y: 4.65 }, { type: 'grenade', x: 32, z: 30, y: 4.65 },
    { type: 'ammo_rifle', x: 26, z: 32, y: 4.65 }, { type: 'ammo_shell', x: 34, z: 24, y: 4.65 },
    { type: 'ammo_rifle', x: 26, z: 26, y: 4.65 },
    /* FRESHWAY: shotgun on the checkout, plus stock */
    { type: 'shotgun', x: -13.5, z: 30, y: 1.15 },
    { type: 'ammo_rifle', x: -23, z: 30.5 }, { type: 'ammo_rifle', x: -23, z: 40 },
    { type: 'medkit', x: -35, z: 44 }, { type: 'ammo_shell', x: -20, z: 45.5 },
    { type: 'ammo_pistol', x: -11, z: 45 },
    /* hospital */
    { type: 'medkit', x: 15, z: -16 }, { type: 'medkit', x: 24, z: -14 },
    { type: 'medkit', x: 44, z: -3 }, { type: 'ammo_pistol', x: 18, z: -8 },
    { type: 'ammo_pistol', x: 35, z: -10 },
    /* plaza */
    { type: 'ammo_rifle', x: -16, z: -36 }, { type: 'medkit', x: -14, z: -42 },
    { type: 'grenade', x: 24, z: -47 }, { type: 'ammo_rifle', x: -30, z: -60 },
    /* avenue */
    { type: 'ammo_rifle', x: 4, z: 60 }, { type: 'ammo_shell', x: -4, z: 40 },
    { type: 'medkit', x: 2, z: 20 },
    /* alleys */
    { type: 'ammo_pistol', x: -41, z: 52 }, { type: 'medkit', x: -40, z: 36 },
    /* outer sidewalks */
    { type: 'ammo_rifle', x: -9, z: 60 }, { type: 'ammo_shell', x: 9, z: 70 },
  ],

  barrels: [
    { x: -41, z: 30 }, { x: -41, z: 46 }, { x: -20, z: 50 }, { x: -30, z: 50 },
    { x: -6, z: -19 }, { x: 7, z: -25 }, { x: -7, z: -27 },
    { x: 12, z: 24 }, { x: 41.5, z: 30 }, { x: -40.5, z: 60 },
    { x: 20, z: -28 }, { x: -25, z: -35 }, { x: 25, z: -55 }, { x: -35, z: -70 },
  ],

  crates: [
    { x: -40, z: 24, yaw: 0.2 }, { x: -41, z: 40, yaw: -0.4 }, { x: -22, z: 50.5, yaw: 0.1 },
    { x: -36, z: 24, yaw: 0.5 }, { x: -15, z: 24, yaw: -0.2 }, { x: 14, z: 23, yaw: 0.3 },
    { x: 44, z: 30, yaw: 0.0 }, { x: 44, z: 34, yaw: 0.6 }, { x: -40.5, z: 70, yaw: -0.3 },
    { x: 6.5, z: -33, yaw: 0.4 }, { x: -6.5, z: -16, yaw: -0.5 }, { x: 20, z: -26, yaw: 0.2 },
    { x: -28, z: -45, yaw: 0.7 }, { x: 28, z: -65, yaw: -0.6 }, { x: -41.5, z: 66, yaw: -0.3 },
  ],

  panes: [
    { x0: -10.5, z0: 27, x1: -10.5, z1: 30, y0: 0.4, y1: 4.0 },
    { x0: -10.5, z0: 30, x1: -10.5, z1: 33.5, y0: 0.4, y1: 4.0 },
    { x0: -10.5, z0: 38.5, x1: -10.5, z1: 42, y0: 0.4, y1: 4.0 },
    { x0: -10.5, z0: 42, x1: -10.5, z1: 47, y0: 0.4, y1: 4.0 },
    { x0: 10.5, z0: 26.5, x1: 10.5, z1: 29, y0: 0.8, y1: 3.0 },
    { x0: 10.5, z0: 33, x1: 10.5, z1: 35.5, y0: 0.8, y1: 3.0 },
    { x0: 10.5, z0: -14, x1: 12, z1: -14, y0: 0.15, y1: 3.0 },
    { x0: 14, z0: -14, x1: 20, z1: -14, y0: 0.15, y1: 3.0 },
    { x0: 10.5, z0: -22, x1: 10.5, z1: -19, y0: 1.2, y1: 3.0 },
    { x0: 10.5, z0: -4, x1: 10.5, z1: -1, y0: 1.2, y1: 3.0 },
  ],

  civilians: [
    { name: 'Maya Torres', sex: 'f', x: -35.5, z: 44.5, yaw: 0.6 },
    { name: 'Daniel Reyes', sex: 'm', x: 33.5, z: -18, yaw: -1.2 },
    { name: 'Dr. Ellen Shaw', sex: 'f', x: 44.5, z: -14, yaw: 2.4 },
  ],

  start: { x: 1.5, z: 76, yaw: PI },
  evac: { x: -16, z: -40, r: 4 },
  helipad: { x: 0, z: -60, r: 7 },
  generator: { x: -9, z: -19.5 },

  spawns: {
    street_s: [
      { x: -6, z: 78 }, { x: 4, z: 74 }, { x: -2, z: 68 }, { x: 5, z: 60 },
      { x: -5, z: 56 }, { x: 0, z: 50 }, { x: -2, z: 44 }, { x: -3, z: 40 },
    ],
    street_mid: [
      { x: -5, z: 30 }, { x: 5, z: 28 }, { x: -1, z: 24 }, { x: 4, z: 16 },
      { x: -4, z: 12 }, { x: 0, z: 4 }, { x: 3, z: -6 }, { x: 0, z: -12 },
    ],
    kessler_w: [
      { x: -50, z: 12 }, { x: -40, z: 16 }, { x: -30, z: 15 }, { x: -22, z: 18 },
      { x: -12, z: 12 }, { x: -46, z: 9 }, { x: -34, z: 14 }, { x: -18, z: 10 },
    ],
    kessler_e: [
      { x: 16, z: 12 }, { x: 24, z: 18 }, { x: 32, z: 10 }, { x: 40, z: 14 },
      { x: 48, z: 12 }, { x: 54, z: 16 }, { x: 20, z: 9 }, { x: 36, z: 18 },
    ],
    alley: [
      { x: -41, z: 24 }, { x: -40, z: 30 }, { x: -41, z: 42 }, { x: -41, z: 50 },
      { x: -28, z: 50 }, { x: -22, z: 50 }, { x: -14, z: 50 }, { x: -39, z: 60 },
    ],
    market: [
      { x: -14, z: 36 }, { x: -20, z: 30 }, { x: -20, z: 40 }, { x: -28, z: 34 },
      { x: -35, z: 30 }, { x: -35, z: 44 }, { x: -12, z: 44 }, { x: -24, z: 44.5 },
    ],
    hospital: [
      { x: 15, z: -10 }, { x: 15, z: -18 }, { x: 24, z: -10 }, { x: 33, z: -10 },
      { x: 42, z: -10 }, { x: 24, z: -18 }, { x: 33, z: -18 }, { x: 42, z: -18 },
      { x: 28, z: -2 }, { x: 35, z: -2 }, { x: 44, z: -2 },
    ],
    checkpoint: [
      { x: 0, z: -20 }, { x: -3, z: -24 }, { x: 3, z: -24 }, { x: 0, z: -26 },
      { x: -5, z: -28 }, { x: 5, z: -28 }, { x: 0, z: -18 }, { x: -2, z: -29 },
    ],
    plaza_n: [
      { x: -30, z: -78 }, { x: -15, z: -80 }, { x: 0, z: -78 }, { x: 15, z: -80 },
      { x: 30, z: -78 }, { x: -25, z: -72 }, { x: 25, z: -72 }, { x: 0, z: -82 },
    ],
    plaza_e: [
      { x: 36, z: -70 }, { x: 36, z: -60 }, { x: 36, z: -50 }, { x: 36, z: -40 },
      { x: 34, z: -34 }, { x: 38, z: -76 }, { x: 32, z: -66 }, { x: 38, z: -44 },
    ],
    plaza_w: [
      { x: -36, z: -70 }, { x: -36, z: -60 }, { x: -36, z: -50 }, { x: -36, z: -40 },
      { x: -34, z: -34 }, { x: -38, z: -76 }, { x: -32, z: -66 }, { x: -38, z: -44 },
    ],
  },

  dormant: [
    { type: 'walker_m', x: -3, z: 70, yaw: 0.4, pose: 'stand' },
    { type: 'walker_f', x: 0, z: 62, yaw: -0.8, pose: 'stand' },
    { type: 'walker_m', x: -5, z: 50, yaw: 1.2, pose: 'feed' },
    { type: 'walker_f', x: -1, z: 44, yaw: 2.0, pose: 'stand' },
    { type: 'walker_m', x: -1, z: 36, yaw: -1.5, pose: 'lie' },
    { type: 'walker_m', x: 5, z: 28, yaw: 0.2, pose: 'stand' },
    { type: 'walker_f', x: -4, z: 18, yaw: 2.8, pose: 'stand' },
    { type: 'walker_m', x: 3, z: 8, yaw: -0.4, pose: 'feed' },
    { type: 'walker_f', x: -2, z: -4, yaw: 1.8, pose: 'stand' },
    { type: 'walker_m', x: 4, z: -14, yaw: -2.2, pose: 'stand' },
    { type: 'walker_m', x: -3, z: -24, yaw: 0.9, pose: 'stand' },
    { type: 'walker_f', x: 1, z: -34, yaw: -0.6, pose: 'lie' },
    { type: 'walker_m', x: -8, z: -40, yaw: 1.4, pose: 'stand' },
    { type: 'walker_f', x: 10, z: -46, yaw: -1.1, pose: 'stand' },
    { type: 'walker_m', x: -20, z: -52, yaw: 0.3, pose: 'feed' },
    { type: 'walker_m', x: 18, z: -58, yaw: 2.5, pose: 'stand' },
    { type: 'walker_f', x: -6, z: -66, yaw: -0.9, pose: 'stand' },
    { type: 'walker_m', x: 8, z: -72, yaw: 1.7, pose: 'lie' },
    { type: 'walker_m', x: -30, z: 14, yaw: 0.5, pose: 'stand' },
    { type: 'walker_f', x: -16, z: 12, yaw: -1.9, pose: 'stand' },
    { type: 'walker_m', x: 22, z: 16, yaw: 2.2, pose: 'stand' },
    { type: 'walker_f', x: 40, z: 12, yaw: -0.3, pose: 'feed' },
    { type: 'walker_m', x: -41, z: 38, yaw: 1.1, pose: 'stand' },
    { type: 'walker_f', x: -24, z: 44, yaw: -2.6, pose: 'stand' },
    { type: 'walker_m', x: 16, z: -10, yaw: 0.7, pose: 'stand' },
    { type: 'walker_m', x: 36, z: -16, yaw: -1.4, pose: 'lie' },
  ],

  waypoints: {
    start: { x: 1.5, z: 76 },
    avenue_s: { x: 0, z: 60 },
    market_door: { x: -8.5, z: 36 },
    market_in: { x: -14, z: 37.5 },
    market_back: { x: -35, z: 44 },
    market_rear_door: { x: -40, z: 43.7 },
    alley_exit: { x: -40, z: 44 },
    crossing: { x: 0, z: 14 },
    hospital_door: { x: 8.5, z: -10 },
    lobby: { x: 15, z: -10 },
    ward: { x: 33, z: -18 },
    checkpoint_gap: { x: 0, z: -22 },
    evac: { x: -16, z: -36.5 },
    plaza_centre: { x: 0, z: -45 },
    plaza_s: { x: 0, z: -32 },
    helipad: { x: 0, z: -60 },
    garage_climb: { x: 38, z: 30 },
    pharmacy_door: { x: 8.5, z: 31 },
    roof_cache: { x: 26, z: 26 },
    kessler_w: { x: -30, z: 14 },
    kessler_e: { x: 30, z: 14 },
    overpass: { x: 0, z: 78 },
  },
};

/* ------------------------------------------------------------------ */
/* validate() — returns an array of human readable problem strings     */
/* ------------------------------------------------------------------ */

const PROP_FOOT = {
  v_sedan: [0.9, 2.3], v_suv: [0.975, 2.4], v_ambulance: [1.1, 3.0],
  v_bus: [1.3, 5.75], v_humvee: [1.15, 2.45],
  p_barrier: [1.2, 0.3], p_dumpster: [0.95, 0.6], p_sandbags: [0.9, 0.35],
  p_bags: [0.7, 0.5], p_bed: [0.475, 1.05], p_cart: [0.475, 0.3],
  p_crate: [0.5, 0.5], p_barrel: [0.3, 0.3], p_generator: [0.9, 0.6],
  p_hydrant: [0.25, 0.25], p_guncase: [0.6, 0.35], p_lamp: [0.2, 0.2],
  p_medkit: [0.25, 0.2], p_ammo: [0.25, 0.2],
};

function collectBodies() {
  const out = [];
  let i;
  for (i = 0; i < LEVEL.props.length; i++) {
    const p = LEVEL.props[i];
    const f = PROP_FOOT[p.model];
    if (!f) continue;
    out.push({ kind: p.model, label: p.model + '@' + p.x + ',' + p.z, o: obb(p.x, p.z, f[0], f[1], p.yaw || 0) });
  }
  for (i = 0; i < LEVEL.furniture.length; i++) {
    const f = LEVEL.furniture[i];
    out.push({ kind: f.kind, label: f.kind + '@' + f.x + ',' + f.z, o: obb(f.x, f.z, (f.w || 1) * 0.5, (f.d || 1) * 0.5, f.yaw || 0) });
  }
  for (i = 0; i < LEVEL.barrels.length; i++) {
    const b = LEVEL.barrels[i];
    out.push({ kind: 'barrel', label: 'barrel@' + b.x + ',' + b.z, o: obb(b.x, b.z, 0.3, 0.3, 0) });
  }
  for (i = 0; i < LEVEL.crates.length; i++) {
    const c = LEVEL.crates[i];
    out.push({ kind: 'crate', label: 'crate@' + c.x + ',' + c.z, o: obb(c.x, c.z, 0.5, 0.5, c.yaw || 0) });
  }
  return out;
}

function collectDoors() {
  const out = [];
  for (let i = 0; i < LEVEL.walls.length; i++) {
    const w = LEVEL.walls[i];
    const dx = w.x1 - w.x0, dz = w.z1 - w.z0;
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len, uz = dz / len;
    const ops = w.openings || [];
    for (let j = 0; j < ops.length; j++) {
      const o = ops[j];
      const wide = (o.b - o.a) > 4.0;
      if (o.kind !== 'door' && o.kind !== 'double') {
        if (o.kind !== 'gap' || wide) continue;
      }
      const a = o.a, b = o.b;
      const cx = w.x0 + ux * (a + b) * 0.5;
      const cz = w.z0 + uz * (a + b) * 0.5;
      const yaw = Math.atan2(ux, uz);
      out.push({
        label: w.id + ':' + o.kind,
        o: obb(cx, cz, (w.t || 0.3) * 0.5 + 1.0, (b - a) * 0.5 + 0.3, yaw),
      });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* intentional-contact rules used by validate()                        */
/* ------------------------------------------------------------------ */

// pieces of one defensive line (jersey barriers, sandbags, fences, hesco bins)
// are placed touching each other on purpose
const WALL_PIECES = { p_barrier: 1, p_sandbags: 1, fence: 1, jersey: 1, hesco: 1 };

function isWallPiece(b) { return WALL_PIECES[b.kind] === 1; }

// a stretcher parked inside the evacuation tent is not "inside" anything: the
// tent is an open shelter with no solid walls
function shelteredPair(a, b) {
  return (a.kind === 'tent' && b.kind === 'stretcher') || (b.kind === 'tent' && a.kind === 'stretcher');
}

// privacy curtains hang around (and therefore through) the beds they screen
function curtainPair(a, b) {
  return (a.kind === 'curtain' && b.kind === 'p_bed') || (b.kind === 'curtain' && a.kind === 'p_bed');
}

// minimum penetration depth between two OBBs (negative when they are apart)
function obbPenetration(a, b) {
  const dx = b.cx - a.cx, dz = b.cz - a.cz;
  let min = Infinity;
  for (let i = 0; i < 4; i++) {
    const x = i === 0 ? a.ax : i === 1 ? a.bx : i === 2 ? b.ax : b.bx;
    const z = i === 0 ? a.az : i === 1 ? a.bz : i === 2 ? b.az : b.bz;
    const ra = a.hx * Math.abs(a.ax * x + a.az * z) + a.hz * Math.abs(a.bx * x + a.bz * z);
    const rb = b.hx * Math.abs(b.ax * x + b.az * z) + b.hz * Math.abs(b.bx * x + b.bz * z);
    const p = ra + rb - Math.abs(dx * x + dz * z);
    if (p < min) min = p;
  }
  return min;
}

function pointInTent(x, z, bodies) {
  for (let i = 0; i < bodies.length; i++) {
    if (bodies[i].kind === 'tent' && pointInObb(x, z, bodies[i].o, 0)) return true;
  }
  return false;
}

export function validate() {
  const problems = [];
  const B = LEVEL.bounds;
  const bodies = collectBodies();
  const doors = collectDoors();
  const wallObs = [];
  for (let i = 0; i < LEVEL.walls.length; i++) wallObs.push({ label: LEVEL.walls[i].id, o: wallObb(LEVEL.walls[i]) });

  /* 1. overlapping props / furniture / barrels / crates */
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const A = bodies[i], B = bodies[j];
      if (isWallPiece(A) && isWallPiece(B)) {
        // one defensive line: pieces may touch / interpenetrate a little
        if (obbPenetration(A.o, B.o) < 0.35) continue;
      } else if (shelteredPair(A, B) || curtainPair(A, B)) {
        continue;
      }
      if (obbOverlap(A.o, B.o)) {
        problems.push('overlap: ' + A.label + ' / ' + B.label);
      }
    }
  }

  /* 2. objects blocking doors */
  for (let i = 0; i < doors.length; i++) {
    for (let j = 0; j < bodies.length; j++) {
      if (obbOverlap(doors[i].o, bodies[j].o)) {
        problems.push('door blocked: ' + doors[i].label + ' by ' + bodies[j].label);
      }
    }
  }

  /* 3. objects blocking waypoints */
  const wpNames = Object.keys(LEVEL.waypoints);
  for (let i = 0; i < wpNames.length; i++) {
    const wp = LEVEL.waypoints[wpNames[i]];
    for (let j = 0; j < bodies.length; j++) {
      if (pointInObb(wp.x, wp.z, bodies[j].o, 0.8)) {
        problems.push('waypoint blocked: ' + wpNames[i] + ' by ' + bodies[j].label);
      }
    }
  }

  /* 4. civilians inside walls or props */
  for (let i = 0; i < LEVEL.civilians.length; i++) {
    const c = LEVEL.civilians[i];
    for (let j = 0; j < wallObs.length; j++) {
      if (pointInObb(c.x, c.z, wallObs[j].o, 0.05)) {
        problems.push('civilian ' + c.name + ' inside wall ' + wallObs[j].label);
      }
    }
    for (let j = 0; j < bodies.length; j++) {
      if (pointInObb(c.x, c.z, bodies[j].o, 0.25)) {
        problems.push('civilian ' + c.name + ' inside ' + bodies[j].label);
      }
    }
  }

  /* 5. pickups inside walls or props (a pickup with an explicit y rests on something) */
  for (let i = 0; i < LEVEL.pickups.length; i++) {
    const p = LEVEL.pickups[i];
    for (let j = 0; j < wallObs.length; j++) {
      if (pointInObb(p.x, p.z, wallObs[j].o, 0.05)) {
        problems.push('pickup ' + p.type + '@' + p.x + ',' + p.z + ' inside wall ' + wallObs[j].label);
      }
    }
    if (p.y === undefined) {
      const inTent = pointInTent(p.x, p.z, bodies);
      for (let j = 0; j < bodies.length; j++) {
        if (inTent && bodies[j].kind === 'tent') continue;   // open shelter, not a solid
        if (pointInObb(p.x, p.z, bodies[j].o, 0.1)) {
          problems.push('pickup ' + p.type + '@' + p.x + ',' + p.z + ' inside ' + bodies[j].label);
        }
      }
    }
  }

  /* 6. spawns out of bounds */
  const zn = Object.keys(LEVEL.spawns);
  for (let i = 0; i < zn.length; i++) {
    const list = LEVEL.spawns[zn[i]];
    for (let j = 0; j < list.length; j++) {
      const s = list[j];
      if (s.x < B.x0 || s.x > B.x1 || s.z < B.z0 || s.z > B.z1) {
        problems.push('spawn out of bounds: ' + zn[i] + ' @' + s.x + ',' + s.z);
      }
    }
  }

  /* 7. props out of bounds */
  for (let i = 0; i < LEVEL.props.length; i++) {
    const p = LEVEL.props[i];
    if (p.x < B.x0 || p.x > B.x1 || p.z < B.z0 || p.z > B.z1) {
      problems.push('prop out of bounds: ' + p.model + ' @' + p.x + ',' + p.z);
    }
  }

  /* 8. barrels too close to civilians or to the player start */
  for (let i = 0; i < LEVEL.barrels.length; i++) {
    const b = LEVEL.barrels[i];
    for (let j = 0; j < LEVEL.civilians.length; j++) {
      const c = LEVEL.civilians[j];
      if (Math.hypot(b.x - c.x, b.z - c.z) < 5) {
        problems.push('barrel within 5 m of civilian ' + c.name + ' @' + b.x + ',' + b.z);
      }
    }
    if (Math.hypot(b.x - LEVEL.start.x, b.z - LEVEL.start.z) < 3) {
      problems.push('barrel within 3 m of start @' + b.x + ',' + b.z);
    }
  }

  return problems;
}
