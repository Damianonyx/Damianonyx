import * as THREE from 'three';
import { SURF } from './util.js';

export { SURF };

const LAYERS = [
  'concrete', 'plaster', 'wood', 'woodfine', 'tile', 'corrugated',
  'shutter', 'stone', 'paving', 'asphalt', 'brick', 'kawara',
  'metal', 'cloth', 'panel', 'mosaic'
];

const VERT = /* glsl */`
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAG = /* glsl */`
#define PI 3.14159265359
#define TAU 6.28318530718

uniform int uLayer;
uniform int uMode;
uniform float uTexel;

in vec2 vUv;
out vec4 outColor;

// ---- periodic noise: every period is an integer, cell ids are wrapped ----
float h11(float n) {
  float q = fract(n * 0.1031);
  q *= q + 33.33;
  q *= q + q;
  return fract(q);
}
float h21(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
vec2 h22(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
float vn(vec2 p, vec2 per) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 a = mod(i, per);
  vec2 b = mod(i + vec2(1.0, 0.0), per);
  vec2 c = mod(i + vec2(0.0, 1.0), per);
  vec2 d = mod(i + vec2(1.0, 1.0), per);
  return mix(mix(h21(a), h21(b), u.x), mix(h21(c), h21(d), u.x), u.y);
}
float fbm(vec2 p, vec2 per, int oct) {
  float s = 0.0;
  float w = 0.5;
  float tot = 0.0;
  for (int i = 0; i < 4; i++) {
    if (i >= oct) break;
    s += w * vn(p, per);
    tot += w;
    p *= 2.0;
    per *= 2.0;
    w *= 0.5;
  }
  return s / tot;
}
float worley(vec2 p, vec2 per) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  float best = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 c = mod(i + g, per);
      vec2 o = h22(c);
      vec2 r = g + o - f;
      best = min(best, dot(r, r));
    }
  }
  return sqrt(best);
}
// two nearest feature distances, for crack borders (F2 - F1)
void worley2(vec2 p, vec2 per, out float f1, out float f2) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f1 = 8.0;
  f2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 c = mod(i + g, per);
      vec2 o = h22(c);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < f1) { f2 = f1; f1 = d; }
      else if (d < f2) { f2 = d; }
    }
  }
  f1 = sqrt(f1);
  f2 = sqrt(f2);
}
float ridge(vec2 p, vec2 per, int oct) {
  float v = fbm(p, per, oct);
  float r = 1.0 - abs(2.0 * v - 1.0);
  return r * r;
}
// distance to the nearest corner of the unit cell
float cornerDist(vec2 f) {
  return length(min(f, 1.0 - f));
}

// ---- shared fields ----
// hairline cracks along domain-warped worley borders, gated to a fraction of
// the area. width is in metres; the tile is 2 m.
float crackField(vec2 p, float scale, float width, float seed, float cover) {
  vec2 wp = vec2(
    fbm(p * 3.0 + vec2(seed, 0.0), vec2(3.0), 2),
    fbm(p * 3.0 + vec2(0.0, seed + 5.0), vec2(3.0), 2));
  vec2 q = (p + (wp - 0.5) * 0.10) * scale;
  float f1, f2;
  worley2(q, vec2(scale), f1, f2);
  float edge = f2 - f1;
  float wv = width * scale * (0.45 + 1.1 * vn(q * 3.0, vec2(scale * 3.0)));
  float line = 1.0 - smoothstep(wv * 0.35, wv, edge);
  float fade = smoothstep(0.28, 0.55, vn(q * 2.0 + 11.0, vec2(scale * 2.0)));
  float m = fbm(p * 2.0 + vec2(seed * 0.5, 0.0), vec2(2.0), 2);
  float gate = smoothstep(1.0 - cover - 0.12, 1.0 - cover + 0.12, m);
  return line * fade * gate;
}
// sparse rust sources on a grid, each bleeding a thin stain downward (-V)
float rustGrid(vec2 p, vec2 cell, vec2 per, float seed, float chance, float len, float wid, float jx) {
  vec2 g = p / cell;
  vec2 gi = floor(g);
  vec2 gf = fract(g);
  vec2 gw = mod(gi, per);
  float present = step(1.0 - chance, h21(gw + seed));
  vec2 o = h22(gw + seed + 3.0);
  o.x = 0.5 + (o.x - 0.5) * jx;
  o.y = 0.5 + (o.y - 0.5) * 0.5;
  vec2 d = gf - o;
  float core = 1.0 - smoothstep(0.015, 0.06, length(d));
  float dy = max(0.0, -d.y) * cell.y;
  float dx = d.x * cell.x;
  float streak = exp(-dy / len) * exp(-(dx * dx) / (wid * wid)) * step(0.0, -d.y);
  return present * max(core, streak * 0.85);
}
// split a rust source into a rare dark core and a wider thin halo
void rustSplit(vec2 p, float src, out float core, out float stain) {
  float rb = 0.55 * fbm(p * 55.0, vec2(55.0), 2) + 0.45 * fbm(p * 13.0, vec2(13.0), 2);
  float m = src * (0.30 + 1.0 * rb);
  core = smoothstep(0.42, 0.58, m);
  stain = smoothstep(0.20, 0.40, src) * (1.0 - core);
}
// vertical dirt drips: many widths, tapering, soft edges, no hard sides
float dripField(vec2 p, float cols, float seed, float cover, float maxLen) {
  float cx = p.x * cols;
  float ci = floor(cx);
  float cf = fract(cx);
  float cw = mod(ci, cols);
  float r1 = h21(vec2(cw, seed));
  float r2 = h21(vec2(cw, seed + 7.0));
  float r3 = h21(vec2(cw, seed + 13.0));
  float present = step(1.0 - cover, r1);
  float w = 0.06 + 0.40 * r2;
  float top = 0.05 + 0.85 * r3;
  float l = maxLen * (0.25 + 0.75 * h21(vec2(cw, seed + 21.0)));
  float dy = (top - p.y) / l;
  float ww = w * (1.0 - 0.75 * clamp(dy, 0.0, 1.0));
  float dx = abs(cf - 0.5) / max(ww, 0.001);
  float body = (1.0 - smoothstep(0.35, 1.0, dx)) * smoothstep(0.0, 0.10, dy) * (1.0 - smoothstep(0.55, 1.0, dy));
  float fine = 0.55 + 0.45 * vn(vec2(p.x * cols * 6.0, p.y * 6.0), vec2(cols * 6.0, 6.0));
  return present * body * fine;
}
// five small elongated knots; grain bends around them
void knots(vec2 p, out float core, out float ring, out vec2 bend) {
  core = 0.0;
  ring = 0.0;
  bend = vec2(0.0);
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    vec2 kc = vec2(0.08 + 0.84 * h11(fi * 3.17 + 1.0), 0.08 + 0.84 * h11(fi * 5.31 + 2.0));
    vec2 d = p - kc;
    d.y *= 0.42;
    float r = length(d);
    bend += d * exp(-r * r * 1800.0) * 2.5;
    core = max(core, 1.0 - smoothstep(0.004, 0.010, r));
    ring = max(ring, (1.0 - smoothstep(0.010, 0.020, r)) * smoothstep(0.004, 0.010, r));
  }
}
// one or two cathedral arches for flat-sawn timber
void arches(vec2 p, out vec2 bend) {
  bend = vec2(0.0);
  for (int i = 0; i < 2; i++) {
    float fi = float(i);
    vec2 c = vec2(0.25 + 0.5 * h11(fi * 4.7 + 1.0), 0.3 + 0.4 * h11(fi * 9.1 + 2.0));
    vec2 d = (p - c) * vec2(1.0, 0.22);
    float r = length(d);
    bend += d * exp(-r * r * 60.0) * 0.15;
  }
}

// ---- height field only: kept cheap because the normal pass calls it 13x ----
float hgt(int id, vec2 p) {
  if (id == 0) { // concrete: cast panels, formwork seams, tie holes
    float h = 0.5;
    h += 0.12 * (vn(p * 4.0, vec2(4.0)) - 0.5);
    h += 0.07 * (vn(p * 22.0, vec2(22.0)) - 0.5);
    h += 0.035 * (vn(p * 150.0, vec2(150.0)) - 0.5);
    float fy = fract(p.y * 4.0);
    float seam = smoothstep(0.0, 0.02, fy) * (1.0 - smoothstep(0.98, 1.0, fy));
    h -= (1.0 - seam) * 0.22;
    vec2 tp = fract(p * 2.0) - 0.5;
    h -= 0.30 * (1.0 - smoothstep(0.010, 0.018, length(tp)));
    return h;
  } else if (id == 1) { // plaster: lumpy render, hairline cracks on warped borders
    float h = 0.5;
    h += 0.10 * (vn(p * 6.0, vec2(6.0)) - 0.5);
    h += 0.05 * (vn(p * 40.0, vec2(40.0)) - 0.5);
    h += 0.02 * (vn(p * 200.0, vec2(200.0)) - 0.5);
    h -= 0.30 * crackField(p, 7.0, 0.003, 3.0, 0.25);
    return h;
  } else if (id == 2) { // wood: 10 boards of 0.2 m, grain along V, five knots
    float bx = p.x * 10.0;
    float bf = fract(bx);
    float gap = smoothstep(0.0, 0.05, bf) * (1.0 - smoothstep(0.95, 1.0, bf));
    float h = 0.55 * gap;
    float core, ring;
    vec2 bend;
    knots(p, core, ring, bend);
    vec2 gp = p + bend;
    float warp = vn(vec2(gp.x * 20.0, gp.y * 2.0), vec2(20.0, 2.0));
    float gr = vn(vec2(gp.x * 120.0 + warp * 5.0, gp.y * 3.0), vec2(120.0, 3.0));
    h += 0.10 * (gr - 0.5);
    h += 0.03 * (vn(p * 300.0, vec2(300.0)) - 0.5);
    h += 0.10 * core - 0.10 * ring;
    float ny = min(p.y, 1.0 - p.y) - 0.014;
    float n1 = length(vec2((bf - 0.30) * 0.1, ny));
    float n2 = length(vec2((bf - 0.70) * 0.1, ny));
    h += 0.25 * (1.0 - smoothstep(0.0035, 0.0055, min(n1, n2)));
    return h;
  } else if (id == 3) { // woodfine: 1-4 mm grain lines, pores, cathedral arches
    float bx = p.x * 8.0;
    float bf = fract(bx);
    float joint = smoothstep(0.0, 0.012, bf) * (1.0 - smoothstep(0.988, 1.0, bf));
    float h = 0.5 * joint;
    vec2 bend;
    arches(p, bend);
    vec2 gp = p + bend;
    float warp = fbm(vec2(gp.x * 2.0, gp.y * 3.0), vec2(2.0, 3.0), 2) - 0.5;
    float gx = gp.x * 520.0 + warp * 7.0;
    float g = vn(vec2(gx, gp.y * 2.0), vec2(520.0, 2.0));
    float line = smoothstep(0.72, 1.0, abs(2.0 * g - 1.0));
    h += 0.05 * (line - 0.5);
    float pore = smoothstep(0.78, 0.92, vn(vec2(gp.x * 420.0, gp.y * 130.0), vec2(420.0, 130.0)));
    h -= 0.05 * pore;
    h += 0.02 * (vn(p * 400.0, vec2(400.0)) - 0.5);
    return h;
  } else if (id == 4) { // tile: 20x20 warm off-white, tiny tilt, rare replaced tile
    vec2 g = p * 20.0;
    vec2 gi = floor(g);
    vec2 gf = fract(g);
    vec2 gw = mod(gi, 20.0);
    float gx = smoothstep(0.0, 0.07, gf.x) * (1.0 - smoothstep(0.93, 1.0, gf.x));
    float gy = smoothstep(0.0, 0.07, gf.y) * (1.0 - smoothstep(0.93, 1.0, gf.y));
    float face = gx * gy;
    vec2 tilt = (h22(gw) - 0.5) * 0.10;
    float h = 0.35 + 0.55 * face + dot(gf - 0.5, tilt);
    h += 0.02 * (vn(p * 120.0, vec2(120.0)) - 0.5);
    float rep = step(0.97, h21(gw + 3.0));
    float cd = abs(gf.x * 0.7 + gf.y * 0.3 - 0.5);
    h -= 0.10 * rep * (1.0 - smoothstep(0.0, 0.02, cd));
    return h;
  } else if (id == 5) { // corrugated: 26 sine ribs, fasteners, sheet overlap seams
    float rx = p.x * 26.0;
    float rf = fract(rx);
    float prof = 0.5 - 0.5 * cos(TAU * rf);
    float h = 0.15 + 0.75 * prof;
    h += 0.05 * (vn(p * 12.0, vec2(12.0)) - 0.5);
    h += 0.02 * (vn(p * 200.0, vec2(200.0)) - 0.5);
    float fd = length(vec2((rf - 0.5) / 26.0, (fract(p.y * 4.0) - 0.5) / 4.0));
    h += 0.30 * (1.0 - smoothstep(0.006, 0.010, fd));
    float seam = 1.0 - smoothstep(0.0, 0.012, abs(fract(p.y * 2.0 + 0.5) - 0.5));
    h -= 0.12 * seam;
    return h;
  } else if (id == 6) { // shutter: 25 rolled slats of 0.08 m
    float sy = p.y * 25.0;
    float sf = fract(sy);
    float prof = sqrt(max(0.0, 1.0 - pow(2.0 * sf - 1.0, 2.0)));
    float h = 0.25 + 0.60 * prof;
    h += 0.10 * smoothstep(0.75, 0.95, sf) * (1.0 - smoothstep(0.95, 1.0, sf));
    h += 0.04 * (vn(p * 16.0, vec2(16.0)) - 0.5);
    h += 0.015 * (vn(p * 260.0, vec2(260.0)) - 0.5);
    return h;
  } else if (id == 7) { // stone: 5 courses of 3-4 jittered blocks, pitted
    float ry = p.y * 5.0;
    float ri = floor(ry);
    float rf = fract(ry);
    float rs = mod(ri, 5.0);
    float nblk = 3.0 + floor(h11(rs + 11.0) * 2.0);
    float off = h11(rs + 23.0);
    float wob = (vn(vec2(p.y * 8.0, ri * 4.0), vec2(8.0, 20.0)) - 0.5) * 0.10;
    float bx = p.x * nblk + off + wob;
    float bf = fract(bx);
    float jx = smoothstep(0.0, 0.055, bf) * (1.0 - smoothstep(0.945, 1.0, bf));
    float jy = smoothstep(0.0, 0.07, rf) * (1.0 - smoothstep(0.93, 1.0, rf));
    float joint = jx * jy;
    float bev = smoothstep(0.0, 0.16, bf) * (1.0 - smoothstep(0.84, 1.0, bf))
              * smoothstep(0.0, 0.18, rf) * (1.0 - smoothstep(0.82, 1.0, rf));
    float h = 0.15 + 0.75 * joint + 0.10 * bev;
    h += 0.06 * (vn(vec2(p.x * 70.0 + p.y * 21.0, p.y * 9.0), vec2(7.0, 9.0)) - 0.5);
    h += 0.03 * (vn(p * 180.0, vec2(180.0)) - 0.5);
    float pit = worley(p * 90.0, vec2(90.0));
    h -= 0.10 * (1.0 - smoothstep(0.05, 0.18, pit));
    return h;
  } else if (id == 8) { // paving: 0.5 x 0.4 m slabs, staggered, chipped, pitted
    float ry = p.y * 5.0;
    float ri = floor(ry);
    float rf = fract(ry);
    float rs = mod(ri, 5.0);
    float off = h11(rs + 5.0);
    float bx = p.x * 4.0 + off;
    float bf = fract(bx);
    float jx = smoothstep(0.0, 0.035, bf) * (1.0 - smoothstep(0.965, 1.0, bf));
    float jy = smoothstep(0.0, 0.045, rf) * (1.0 - smoothstep(0.955, 1.0, rf));
    float joint = jx * jy;
    float chip = step(0.6, h21(vec2(mod(floor(bx), 4.0), rs) + 13.0));
    float chipMask = chip * (1.0 - smoothstep(0.02, 0.10, cornerDist(vec2(bf, rf))));
    float h = 0.2 + 0.7 * joint - 0.35 * chipMask;
    h += 0.05 * (vn(p * 30.0, vec2(30.0)) - 0.5);
    h += 0.025 * (vn(p * 220.0, vec2(220.0)) - 0.5);
    float pit = worley(p * 70.0, vec2(70.0));
    h -= 0.08 * (1.0 - smoothstep(0.04, 0.16, pit));
    return h;
  } else if (id == 9) { // asphalt: rounded 6-14 mm aggregate, one or two long cracks
    vec2 ap = p * 130.0;
    vec2 ai = floor(ap);
    vec2 aw = mod(ai, 130.0);
    float w = worley(ap, vec2(130.0));
    float rad = 0.22 + 0.26 * h21(aw);
    float stone = 1.0 - smoothstep(rad * 0.55, rad, w);
    float h = 0.20 + 0.50 * stone;
    h += 0.05 * (vn(p * 300.0, vec2(300.0)) - 0.5);
    h -= 0.30 * crackField(p, 2.0, 0.003, 5.0, 0.30);
    return h;
  } else if (id == 10) { // brick: 8 x 30 running bond
    float ry = p.y * 30.0;
    float ri = floor(ry);
    float rf = fract(ry);
    float off = 0.5 * mod(ri, 2.0);
    float bx = p.x * 8.0 + off;
    float bf = fract(bx);
    float jx = smoothstep(0.0, 0.05, bf) * (1.0 - smoothstep(0.95, 1.0, bf));
    float jy = smoothstep(0.0, 0.10, rf) * (1.0 - smoothstep(0.90, 1.0, rf));
    float h = 0.15 + 0.70 * jx * jy;
    h += 0.05 * (vn(p * 60.0, vec2(60.0)) - 0.5);
    h += 0.02 * (vn(p * 280.0, vec2(280.0)) - 0.5);
    float chip = step(0.75, h21(vec2(mod(floor(bx), 8.0), mod(ri, 30.0)) + 21.0));
    h -= 0.20 * chip * (1.0 - smoothstep(0.0, 0.12, cornerDist(vec2(bf, rf))));
    return h;
  } else if (id == 11) { // kawara: S-curve pantiles, thick lower lip, sawtooth rows
    vec2 g = p * 8.0;
    vec2 gi = floor(g);
    vec2 gf = fract(g);
    vec2 gw = mod(gi, 8.0);
    float row = floor(p.y * 6.0);
    float off = (h11(row + 3.0) - 0.5) * 0.18;
    float f = fract(gf.x + off);
    float pt = clamp((f - 0.30) / 0.30, -1.0, 1.0);
    float pan = -0.45 * (1.0 - pt * pt);
    float roll = 0.55 * sqrt(max(0.0, 1.0 - pow((f - 0.82) / 0.18, 2.0)));
    float vf = fract(p.y * 6.0);
    float thick = pow(1.0 - vf, 2.0);
    float h = 0.30 + 0.55 * (pan + roll) + 0.35 * thick;
    h += 0.03 * (vn(p * 90.0, vec2(90.0)) - 0.5);
    h += 0.02 * (vn(p * 260.0, vec2(260.0)) - 0.5);
    return h;
  } else if (id == 12) { // metal: fine hairlines along U, dents, scratches
    float brush = vn(vec2(p.x * 3.0, p.y * 600.0), vec2(3.0, 600.0));
    float sc = 1.0 - abs(2.0 * vn(vec2(p.x * 2.0, p.y * 40.0), vec2(2.0, 40.0)) - 1.0);
    float scm = smoothstep(0.96, 1.0, sc);
    float h = 0.5 + 0.04 * (brush - 0.5);
    float dent = worley(p * 60.0, vec2(60.0));
    h -= 0.10 * (1.0 - smoothstep(0.03, 0.12, dent));
    h -= 0.10 * scm;
    return h;
  } else if (id == 13) { // cloth: soft folds, coarse weave, faint tapering dirt
    float folds = fbm(vec2(p.x * 3.0, p.y * 5.0), vec2(3.0, 5.0), 3);
    float weave = sin(TAU * p.x * 150.0) * sin(TAU * p.y * 150.0);
    float dirt = dripField(p, 30.0, 4.0, 0.5, 0.5);
    return 0.5 + 0.30 * (folds - 0.5) + 0.06 * weave - 0.05 * dirt;
  } else if (id == 14) { // panel: 2 x 2 cladding, 8 mm seams, corner bolts
    vec2 g = p * 2.0;
    vec2 gf = fract(g);
    float seam = 0.004;
    float sx = smoothstep(0.0, seam, gf.x) * (1.0 - smoothstep(1.0 - seam, 1.0, gf.x));
    float sy = smoothstep(0.0, seam, gf.y) * (1.0 - smoothstep(1.0 - seam, 1.0, gf.y));
    float h = 0.2 + 0.6 * sx * sy;
    vec2 bd = abs(abs(gf - 0.5) - 0.47);
    float bolt = 1.0 - smoothstep(0.010, 0.016, length(bd));
    h += 0.35 * bolt;
    h += 0.03 * (vn(p * 20.0, vec2(20.0)) - 0.5);
    h += 0.01 * (vn(p * 300.0, vec2(300.0)) - 0.5);
    return h;
  } else if (id == 15) { // mosaic: grimy stucco, long tapering drip stains
    float st = fbm(p * 10.0, vec2(10.0), 2);
    float h = 0.5 + 0.15 * (st - 0.5);
    h += 0.03 * (vn(p * 220.0, vec2(220.0)) - 0.5);
    return h;
  }
  return 0.5;
}

// ---- albedo (linear) and roughness ----
vec3 alb(int id, vec2 p, float h, out float rough) {
  if (id == 0) {
    float macro = fbm(p * 3.0, vec2(3.0), 2);
    float streak = fbm(vec2(p.x * 8.0, p.y * 2.0), vec2(8.0, 2.0), 2);
    float grain = vn(p * 220.0, vec2(220.0));
    vec3 c = vec3(0.300, 0.295, 0.285);
    c *= 0.70 + 0.55 * macro;
    c *= 0.78 + 0.40 * streak;
    c *= 0.88 + 0.24 * grain;
    float fy = fract(p.y * 4.0);
    float seam = smoothstep(0.0, 0.02, fy) * (1.0 - smoothstep(0.98, 1.0, fy));
    c *= mix(0.45, 1.0, seam);
    vec2 tp = fract(p * 2.0) - 0.5;
    c *= mix(0.35, 1.0, smoothstep(0.010, 0.022, length(tp)));
    c *= 0.9 + 0.2 * h;
    rough = 0.70 + 0.18 * macro + 0.08 * grain;
    return c;
  } else if (id == 1) {
    float macro = fbm(p * 4.0, vec2(4.0), 2);
    float pt = fbm(p * 2.0, vec2(2.0), 2);
    float grain = vn(p * 240.0, vec2(240.0));
    float cr = crackField(p, 7.0, 0.003, 3.0, 0.25);
    vec3 c = vec3(0.400, 0.375, 0.335);
    c *= 0.75 + 0.45 * macro;
    c = mix(c, c * vec3(0.85, 0.88, 0.92), smoothstep(0.55, 0.80, pt));
    c *= 0.9 + 0.2 * grain;
    c *= 1.0 - 0.55 * cr;
    c *= 0.85 + 0.3 * h;
    rough = 0.80 + 0.12 * macro;
    return c;
  } else if (id == 2) {
    float bx = p.x * 10.0;
    float bi = floor(bx);
    float bf = fract(bx);
    float wid = mod(bi, 10.0);
    float tone = h11(wid + 3.0);
    float core, ring;
    vec2 bend;
    knots(p, core, ring, bend);
    vec2 gp = p + bend;
    float warp = vn(vec2(gp.x * 20.0, gp.y * 2.0), vec2(20.0, 2.0));
    float gr = vn(vec2(gp.x * 120.0 + warp * 5.0, gp.y * 3.0), vec2(120.0, 3.0));
    float grain = smoothstep(0.30, 0.70, gr);
    // per-board weathering, soft along the length of each board
    float ph = h11(wid + 77.0);
    float along = fbm(vec2(p.y * 2.0 + ph * 3.0, wid), vec2(2.0, 10.0), 2);
    float wamt = h11(wid + 31.0);
    float grey = smoothstep(0.42, 0.72, along) * (0.25 + 0.75 * wamt);
    vec3 c = mix(vec3(0.055, 0.040, 0.028), vec3(0.115, 0.085, 0.058), tone);
    c *= 0.65 + 0.70 * grain;
    c = mix(c, vec3(0.160, 0.155, 0.145), grey * 0.7);
    float gap = smoothstep(0.0, 0.05, bf) * (1.0 - smoothstep(0.95, 1.0, bf));
    c *= mix(0.12, 1.0, gap);
    c *= 1.0 - 0.70 * core;
    c = mix(c, vec3(0.050, 0.045, 0.040), ring * 0.5);
    float ny = min(p.y, 1.0 - p.y) - 0.014;
    float n1 = length(vec2((bf - 0.30) * 0.1, ny));
    float n2 = length(vec2((bf - 0.70) * 0.1, ny));
    c = mix(c, vec3(0.050, 0.045, 0.040), 1.0 - smoothstep(0.0035, 0.0055, min(n1, n2)));
    c *= 0.85 + 0.3 * h;
    rough = 0.62 + 0.25 * (1.0 - grain) + 0.10 * grey;
    return c;
  } else if (id == 3) {
    float bx = p.x * 8.0;
    float bi = floor(bx);
    float bf = fract(bx);
    float tone = h11(mod(bi, 8.0) + 17.0);
    vec2 bend;
    arches(p, bend);
    vec2 gp = p + bend;
    float warp = fbm(vec2(gp.x * 2.0, gp.y * 3.0), vec2(2.0, 3.0), 2) - 0.5;
    float gx = gp.x * 520.0 + warp * 7.0;
    float g = vn(vec2(gx, gp.y * 2.0), vec2(520.0, 2.0));
    float line = smoothstep(0.72, 1.0, abs(2.0 * g - 1.0));
    float pore = smoothstep(0.78, 0.92, vn(vec2(gp.x * 420.0, gp.y * 130.0), vec2(420.0, 130.0)));
    float broad = fbm(p * 2.0, vec2(2.0), 2);
    vec3 c = mix(vec3(0.075, 0.048, 0.030), vec3(0.150, 0.100, 0.062), tone);
    c *= 0.94 + 0.12 * broad;
    c *= 1.0 - 0.12 * line;
    c *= 1.0 - 0.18 * pore;
    float joint = smoothstep(0.0, 0.012, bf) * (1.0 - smoothstep(0.988, 1.0, bf));
    c *= mix(0.25, 1.0, joint);
    c *= 0.9 + 0.2 * h;
    rough = 0.30 + 0.18 * (1.0 - line) + 0.10 * broad;
    return c;
  } else if (id == 4) {
    vec2 g = p * 20.0;
    vec2 gi = floor(g);
    vec2 gf = fract(g);
    vec2 gw = mod(gi, 20.0);
    float tone = h21(gw);
    float gx = smoothstep(0.0, 0.07, gf.x) * (1.0 - smoothstep(0.93, 1.0, gf.x));
    float gy = smoothstep(0.0, 0.07, gf.y) * (1.0 - smoothstep(0.93, 1.0, gf.y));
    float face = gx * gy;
    float rep = step(0.97, h21(gw + 3.0));
    vec3 base = vec3(0.42, 0.40, 0.36) * (0.94 + 0.12 * tone);
    base = mix(base, base * 0.72, rep);
    vec3 c = base * (0.9 + 0.2 * vn(p * 150.0, vec2(150.0)));
    vec3 grout = vec3(0.100, 0.095, 0.085) * (0.8 + 0.4 * vn(p * 300.0, vec2(300.0)));
    c = mix(grout, c, face);
    float dirt = dripField(p, 24.0, 6.0, 0.6, 0.6);
    c = mix(c, vec3(0.075, 0.070, 0.060), dirt * 0.55);
    float drip = fbm(vec2(p.x * 14.0, p.y * 2.0), vec2(14.0, 2.0), 2);
    c *= 0.8 + 0.35 * drip;
    c *= 0.9 + 0.2 * h;
    rough = mix(0.85, 0.18 + 0.15 * tone, face);
    return c;
  } else if (id == 5) {
    float rx = p.x * 26.0;
    float rf = fract(rx);
    float prof = 0.5 - 0.5 * cos(TAU * rf);
    float src = rustGrid(p, vec2(1.0 / 26.0, 0.25), vec2(26.0, 4.0), 4.0, 0.35, 0.06, 0.004, 0.25);
    float core, stain;
    rustSplit(p, src, core, stain);
    vec3 paint = vec3(0.300, 0.300, 0.310) * (0.75 + 0.50 * vn(p * 40.0, vec2(40.0)));
    vec3 rustc = vec3(0.100, 0.045, 0.020);
    vec3 c = mix(paint, rustc, core);
    c = mix(c, rustc * 1.4, stain * 0.5);
    c *= 0.85 + 0.30 * prof;
    c *= 0.9 + 0.2 * h;
    rough = mix(0.45, 0.85, core);
    rough = mix(rough, 0.70, stain * 0.5);
    return c;
  } else if (id == 6) {
    float sy = p.y * 25.0;
    float sf = fract(sy);
    float prof = sqrt(max(0.0, 1.0 - pow(2.0 * sf - 1.0, 2.0)));
    float scr = ridge(vec2(p.x * 3.0, p.y * 60.0), vec2(3.0, 60.0), 2);
    float dent = fbm(p * 8.0, vec2(8.0), 2);
    float dirt = dripField(p, 34.0, 9.0, 0.55, 0.7);
    vec3 c = vec3(0.260, 0.260, 0.270) * (0.70 + 0.60 * prof);
    c *= 0.85 + 0.30 * dent;
    c = mix(c, vec3(0.090, 0.082, 0.072), dirt * 0.6);
    c *= 1.0 - 0.35 * smoothstep(0.90, 0.99, scr);
    c *= 0.9 + 0.2 * vn(p * 250.0, vec2(250.0));
    c *= 0.9 + 0.2 * h;
    rough = 0.42 + 0.25 * dent + 0.25 * dirt;
    return c;
  } else if (id == 7) {
    float ry = p.y * 5.0;
    float ri = floor(ry);
    float rf = fract(ry);
    float rs = mod(ri, 5.0);
    float nblk = 3.0 + floor(h11(rs + 11.0) * 2.0);
    float off = h11(rs + 23.0);
    float wob = (vn(vec2(p.y * 8.0, ri * 4.0), vec2(8.0, 20.0)) - 0.5) * 0.10;
    float bx = p.x * nblk + off + wob;
    float bf = fract(bx);
    float bwid = mod(floor(bx), nblk);
    float jx = smoothstep(0.0, 0.055, bf) * (1.0 - smoothstep(0.945, 1.0, bf));
    float jy = smoothstep(0.0, 0.07, rf) * (1.0 - smoothstep(0.93, 1.0, rf));
    float joint = 1.0 - jx * jy;
    float tone = h21(vec2(bwid, rs));
    float moss = fbm(p * 9.0, vec2(9.0), 2);
    vec3 c = mix(vec3(0.100, 0.100, 0.095), vec3(0.200, 0.195, 0.180), tone);
    c *= 0.8 + 0.4 * vn(p * 160.0, vec2(160.0));
    c *= 0.9 + 0.2 * vn(vec2(p.x * 70.0 + p.y * 21.0, p.y * 9.0), vec2(7.0, 9.0));
    float mm = clamp(joint * 1.2 + 0.5 * smoothstep(0.50, 0.80, moss) * (1.0 - rf), 0.0, 1.0);
    c = mix(c, vec3(0.045, 0.065, 0.030), mm * 0.85);
    float pit = worley(p * 90.0, vec2(90.0));
    c *= 1.0 - 0.35 * (1.0 - smoothstep(0.05, 0.18, pit));
    c *= 0.8 + 0.4 * h;
    rough = 0.75 + 0.15 * moss;
    return c;
  } else if (id == 8) {
    float ry = p.y * 5.0;
    float ri = floor(ry);
    float rf = fract(ry);
    float rs = mod(ri, 5.0);
    float off = h11(rs + 5.0);
    float bx = p.x * 4.0 + off;
    float bf = fract(bx);
    float bwid = mod(floor(bx), 4.0);
    float jx = smoothstep(0.0, 0.035, bf) * (1.0 - smoothstep(0.965, 1.0, bf));
    float jy = smoothstep(0.0, 0.045, rf) * (1.0 - smoothstep(0.955, 1.0, rf));
    float joint = 1.0 - jx * jy;
    float chip = step(0.6, h21(vec2(bwid, rs) + 13.0));
    float chipMask = chip * (1.0 - smoothstep(0.02, 0.10, cornerDist(vec2(bf, rf))));
    float tone = h21(vec2(bwid, rs));
    vec3 c = mix(vec3(0.120, 0.115, 0.105), vec3(0.220, 0.210, 0.190), tone);
    c *= 0.85 + 0.30 * vn(p * 180.0, vec2(180.0));
    c = mix(c, vec3(0.070, 0.065, 0.055), joint);
    float stain = fbm(p * 4.0, vec2(4.0), 2);
    c *= 0.75 + 0.45 * stain;
    c = mix(c, c * 1.3, chipMask);
    float pit = worley(p * 70.0, vec2(70.0));
    c *= 1.0 - 0.30 * (1.0 - smoothstep(0.04, 0.16, pit));
    c *= 0.85 + 0.3 * h;
    rough = 0.55 + 0.25 * stain + 0.15 * joint;
    return c;
  } else if (id == 9) {
    vec2 ap = p * 130.0;
    vec2 ai = floor(ap);
    vec2 aw = mod(ai, 130.0);
    float w = worley(ap, vec2(130.0));
    float rad = 0.22 + 0.26 * h21(aw);
    float stone = 1.0 - smoothstep(rad * 0.55, rad, w);
    float tone = h21(aw);
    vec3 binder = vec3(0.035, 0.035, 0.038) * (0.7 + 0.6 * fbm(p * 8.0, vec2(8.0), 2));
    vec3 stonec = mix(vec3(0.070, 0.070, 0.072), vec3(0.200, 0.195, 0.185), tone);
    stonec = mix(stonec, vec3(0.300, 0.290, 0.270), step(0.88, tone));
    vec3 c = mix(binder, stonec, stone);
    float cr = crackField(p, 2.0, 0.003, 5.0, 0.30);
    c = mix(c, vec3(0.012, 0.012, 0.013), cr * 0.8);
    float seam = 1.0 - smoothstep(0.0, 0.004, abs(fract(p.y * 2.0 + 0.5) - 0.5));
    c *= 1.0 - 0.10 * seam;
    float pt = fbm(p * 3.0, vec2(3.0), 2);
    c *= 0.8 + 0.4 * pt;
    c *= 0.9 + 0.2 * h;
    rough = mix(0.62, 0.38, stone);
    rough = mix(rough, 0.30, cr);
    return c;
  } else if (id == 10) {
    float ry = p.y * 30.0;
    float ri = floor(ry);
    float rf = fract(ry);
    float off = 0.5 * mod(ri, 2.0);
    float bx = p.x * 8.0 + off;
    float bf = fract(bx);
    float bwid = mod(floor(bx), 8.0);
    float jx = smoothstep(0.0, 0.05, bf) * (1.0 - smoothstep(0.95, 1.0, bf));
    float jy = smoothstep(0.0, 0.10, rf) * (1.0 - smoothstep(0.90, 1.0, rf));
    float joint = 1.0 - jx * jy;
    float tone = h21(vec2(bwid, mod(ri, 30.0)));
    vec3 c = mix(vec3(0.100, 0.045, 0.032), vec3(0.200, 0.095, 0.065), tone);
    c = mix(c, vec3(0.070, 0.060, 0.055), step(0.85, tone));
    c *= 0.85 + 0.30 * vn(p * 200.0, vec2(200.0));
    vec3 mortar = vec3(0.300, 0.280, 0.250) * (0.8 + 0.4 * vn(p * 250.0, vec2(250.0)));
    c = mix(c, mortar, joint);
    float soot = fbm(vec2(p.x * 6.0, p.y * 3.0), vec2(6.0, 3.0), 2);
    c *= 0.75 + 0.45 * soot;
    c = mix(c, vec3(0.320, 0.310, 0.290), smoothstep(0.70, 0.90, soot) * 0.25);
    c *= 0.9 + 0.2 * h;
    rough = mix(0.55, 0.85, joint);
    return c;
  } else if (id == 11) {
    vec2 g = p * 8.0;
    vec2 gi = floor(g);
    vec2 gf = fract(g);
    vec2 gw = mod(gi, 8.0);
    float row = floor(p.y * 6.0);
    float off = (h11(row + 3.0) - 0.5) * 0.18;
    float f = fract(gf.x + off);
    float pt = clamp((f - 0.30) / 0.30, -1.0, 1.0);
    float pan = -0.45 * (1.0 - pt * pt);
    float roll = 0.55 * sqrt(max(0.0, 1.0 - pow((f - 0.82) / 0.18, 2.0)));
    float vf = fract(p.y * 6.0);
    float thick = pow(1.0 - vf, 2.0);
    float tone = h21(gw);
    vec3 c = mix(vec3(0.055, 0.060, 0.070), vec3(0.110, 0.115, 0.125), tone);
    c *= 0.85 + 0.30 * vn(p * 150.0, vec2(150.0));
    float trough = 1.0 - smoothstep(0.0, 0.35, abs(f - 0.30));
    float dirt = fbm(p * 7.0, vec2(7.0), 2);
    c = mix(c, vec3(0.035, 0.045, 0.030), clamp(trough * 0.8 + 0.4 * smoothstep(0.50, 0.80, dirt), 0.0, 1.0) * 0.7);
    c *= 0.85 + 0.30 * thick;
    c *= mix(0.45, 1.0, smoothstep(0.0, 0.08, vf));
    c *= 0.9 + 0.2 * h;
    rough = 0.35 + 0.30 * dirt;
    return c;
  } else if (id == 12) {
    float brush = vn(vec2(p.x * 3.0, p.y * 600.0), vec2(3.0, 600.0));
    float sc = 1.0 - abs(2.0 * vn(vec2(p.x * 2.0, p.y * 40.0), vec2(2.0, 40.0)) - 1.0);
    float scm = smoothstep(0.96, 1.0, sc);
    float src = rustGrid(p, vec2(0.25, 0.25), vec2(4.0, 4.0), 12.0, 0.18, 0.05, 0.003, 0.6);
    src = max(src, (1.0 - smoothstep(0.0, 0.03, p.y)) * 0.5);
    float core, stain;
    rustSplit(p, src, core, stain);
    float fp = fbm(p * 6.0, vec2(6.0), 2);
    float fpMask = smoothstep(0.55, 0.75, fp) * smoothstep(0.45, 0.65, fbm(p * 18.0, vec2(18.0), 2));
    vec3 c = vec3(0.250, 0.255, 0.265) * (0.8 + 0.4 * brush);
    c = mix(c, vec3(0.420, 0.430, 0.450), scm);
    c *= 1.0 - 0.10 * fpMask;
    c = mix(c, vec3(0.100, 0.045, 0.020), core);
    c = mix(c, vec3(0.130, 0.060, 0.028), stain * 0.6);
    c *= 0.9 + 0.2 * h;
    rough = mix(0.32, 0.85, core);
    rough = mix(rough, 0.18, scm);
    rough = mix(rough, 0.55, fpMask * 0.5);
    return c;
  } else if (id == 13) {
    float folds = fbm(vec2(p.x * 3.0, p.y * 5.0), vec2(3.0, 5.0), 3);
    float weave = sin(TAU * p.x * 150.0) * sin(TAU * p.y * 150.0);
    float dirt = dripField(p, 26.0, 8.0, 0.45, 0.5);
    vec3 c = vec3(0.340, 0.330, 0.310) * (0.85 + 0.30 * folds);
    c *= 0.92 + 0.16 * weave;
    c *= 0.9 + 0.2 * vn(p * 300.0, vec2(300.0));
    c *= 0.8 + 0.35 * smoothstep(0.30, 0.70, folds);
    c = mix(c, vec3(0.120, 0.110, 0.095), dirt * 0.35);
    c *= 0.9 + 0.2 * h;
    rough = 0.85;
    return c;
  } else if (id == 14) {
    vec2 g = p * 2.0;
    vec2 gi = floor(g);
    vec2 gf = fract(g);
    vec2 gw = mod(gi, 2.0);
    float tone = h21(gw);
    float seam = 0.004;
    float sx = smoothstep(0.0, seam, gf.x) * (1.0 - smoothstep(1.0 - seam, 1.0, gf.x));
    float sy = smoothstep(0.0, seam, gf.y) * (1.0 - smoothstep(1.0 - seam, 1.0, gf.y));
    float face = sx * sy;
    vec2 bd = abs(abs(gf - 0.5) - 0.47);
    float bolt = 1.0 - smoothstep(0.010, 0.016, length(bd));
    float src = rustGrid(p, vec2(0.5, 0.5), vec2(2.0, 2.0), 15.0, 0.25, 0.07, 0.0035, 0.5);
    float seamX = 1.0 - smoothstep(0.0, 0.006, abs(fract(p.x * 2.0 + 0.5) - 0.5));
    src = max(src, seamX * 0.35 * smoothstep(0.4, 0.7, fbm(p * 9.0, vec2(9.0), 2)));
    float core, stain;
    rustSplit(p, src, core, stain);
    vec3 c = vec3(0.280, 0.285, 0.290) * (0.85 + 0.30 * tone);
    c *= 0.9 + 0.2 * vn(p * 120.0, vec2(120.0));
    c = mix(c, vec3(0.060, 0.060, 0.065), 1.0 - face);
    c = mix(c, vec3(0.160, 0.160, 0.170), bolt);
    c = mix(c, vec3(0.100, 0.045, 0.020), core);
    c = mix(c, vec3(0.120, 0.055, 0.025), stain * 0.5);
    c *= 0.9 + 0.2 * h;
    rough = 0.38 + 0.20 * tone;
    rough = mix(rough, 0.80, 1.0 - face);
    rough = mix(rough, 0.85, core);
    return c;
  } else if (id == 15) {
    float st = fbm(p * 10.0, vec2(10.0), 2);
    float grain = vn(p * 240.0, vec2(240.0));
    float dm = dripField(p, 40.0, 11.0, 0.6, 0.8);
    vec3 c = vec3(0.200, 0.195, 0.185) * (0.7 + 0.6 * st);
    c *= 0.85 + 0.30 * grain;
    c = mix(c, vec3(0.070, 0.068, 0.062), dm * 0.7);
    c = mix(c, vec3(0.300, 0.290, 0.270), smoothstep(0.75, 0.95, st) * 0.3);
    c *= 0.9 + 0.2 * h;
    rough = 0.80 + 0.10 * st;
    return c;
  }
  rough = 0.8;
  return vec3(0.5);
}

// metres of relief over the 2 m tile, per layer
float relief(int id) {
  if (id == 0) return 0.010;
  if (id == 1) return 0.004;
  if (id == 2) return 0.006;
  if (id == 3) return 0.002;
  if (id == 4) return 0.004;
  if (id == 5) return 0.018;
  if (id == 6) return 0.010;
  if (id == 7) return 0.020;
  if (id == 8) return 0.012;
  if (id == 9) return 0.006;
  if (id == 10) return 0.008;
  if (id == 11) return 0.030;
  if (id == 12) return 0.002;
  if (id == 13) return 0.004;
  if (id == 14) return 0.004;
  return 0.006;
}

vec4 surf(int id, vec2 p, out float rough) {
  float h = hgt(id, p);
  vec3 c = alb(id, p, h, rough);
  return vec4(c, h);
}

void main() {
  vec2 p = vUv;
  int id = uLayer;
  if (uMode == 0) {
    float rough;
    vec4 s = surf(id, p, rough);
    outColor = vec4(sqrt(clamp(s.rgb, 0.0, 1.0)), clamp(s.w, 0.0, 1.0));
    return;
  }
  float rough;
  vec4 s = surf(id, p, rough);
  float hC = s.w;
  float hL = hgt(id, p - vec2(uTexel, 0.0));
  float hR = hgt(id, p + vec2(uTexel, 0.0));
  float hD = hgt(id, p - vec2(0.0, uTexel));
  float hU = hgt(id, p + vec2(0.0, uTexel));
  float rel = relief(id);
  // 1 tile = 2 m, so 2 texels = 4*uTexel metres
  vec2 grad = vec2(hR - hL, hU - hD) * rel / (4.0 * uTexel);
  vec3 n = normalize(vec3(-grad.x, -grad.y, 1.0));
  float blur = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.7853981634;
    blur += hgt(id, p + vec2(cos(a), sin(a)) * (10.0 * uTexel));
  }
  blur *= 0.125;
  float cav = clamp(1.0 - (blur - hC) * 4.0, 0.0, 1.0);
  outColor = vec4(n.xy * 0.5 + 0.5, clamp(rough, 0.0, 1.0), cav);
}
`;

export function buildSurfaces(renderer) {
  const S = 1024;
  const N = LAYERS.length;
  const opts = {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    generateMipmaps: true,
    depthBuffer: false,
    stencilBuffer: false,
    colorSpace: THREE.NoColorSpace
  };
  const rtA = new THREE.WebGLArrayRenderTarget(S, S, N, opts);
  const rtN = new THREE.WebGLArrayRenderTarget(S, S, N, opts);
  const aniso = renderer.capabilities.getMaxAnisotropy();
  rtA.texture.name = 'surfaces_albedo';
  rtN.texture.name = 'surfaces_normal';
  for (const rt of [rtA, rtN]) {
    const t = rt.texture;
    t.colorSpace = THREE.NoColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = aniso;
  }

  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uLayer: { value: 0 },
      uMode: { value: 0 },
      uTexel: { value: 1 / S }
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    depthTest: false,
    depthWrite: false
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const prevRT = renderer.getRenderTarget();
  const prevAC = renderer.autoClear;
  renderer.autoClear = false;
  // immutable storage is allocated at first target setup, so the full mip
  // chain must exist before generateMipmaps is switched off; three.js only
  // builds render-target mipmaps at the end of render(), hence the last layer
  renderer.initRenderTarget(rtA);
  renderer.initRenderTarget(rtN);
  rtA.texture.generateMipmaps = false;
  rtN.texture.generateMipmaps = false;
  for (let i = 0; i < N; i++) {
    const id = SURF[LAYERS[i]];
    mat.uniforms.uLayer.value = id;
    if (i === N - 1) {
      // every layer of both arrays is complete: generate the whole chain now
      rtA.texture.generateMipmaps = true;
      rtN.texture.generateMipmaps = true;
    }
    mat.uniforms.uMode.value = 0;
    renderer.setRenderTarget(rtA, id);
    renderer.render(scene, cam);
    mat.uniforms.uMode.value = 1;
    renderer.setRenderTarget(rtN, id);
    renderer.render(scene, cam);
  }
  renderer.setRenderTarget(prevRT);
  renderer.autoClear = prevAC;
  geo.dispose();
  mat.dispose();

  return { albedo: rtA.texture, normal: rtN.texture };
}
