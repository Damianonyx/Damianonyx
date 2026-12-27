import * as THREE from 'three';
import { lit, U, casts } from './shared.js';
import { clamp, lerp, smooth, rng } from './util.js';
import { streamPoint, groundY, WEB } from './layout.js';
import { pathNear } from './camera.js';
import { Geo, at, V, instances, Culler } from './geo.js';

// ---------------------------------------------------------------------------
// stream.js — the low flight over the stream, 24..34.5 s.
// Water is opaque (it shades its own refraction) so it lives in `group`.
// Everything here is a closed-form function of uTime: no state, no clocks.
// ---------------------------------------------------------------------------

const FROM = 24, TO = 34.5;
const YW = -5;                 // water surface height
const HALF = 60;               // water half width (cm)
const S0 = -600, S1 = 2100;    // s range: covers the straight extensions
const SPEED = 28;              // downstream flow speed, cm/s (downstream = -s)

// --- small helpers ---------------------------------------------------------
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _c = new THREE.Color();

function hash1(n) { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash1(xi + yi * 57), b = hash1(xi + 1 + yi * 57);
  const c = hash1(xi + (yi + 1) * 57), d = hash1(xi + 1 + (yi + 1) * 57);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}
// channel depth below the water plane (cm), 0 at the banks
function depthAt(d) { const t = clamp(1 - Math.abs(d) / HALF); return 17 * Math.pow(t, 0.75); }

// --- rocks: 26, none within 9 cm of the camera path in 3D -------------------
const ROCKS = (() => {
  const r = rng(4711), out = [];
  let guard = 0;
  while (out.length < 26 && guard++ < 4000) {
    const s = lerp(S0 + 60, S1 - 60, r()), d = (r() < 0.5 ? -1 : 1) * lerp(6, 66, Math.pow(r(), 0.7));
    const [x, z] = streamPoint(s, d);
    const rad = lerp(6, 35, Math.pow(r(), 1.6));
    const y = YW - rad * 0.35;
    const pn = pathNear(x, z);
    if (pn.d < rad + 12 && Math.abs(y - pn.y) < rad + 12) continue;
    out.push({ s, d, x, z, y, r: rad, h: lerp(0.5, 1.4, r()), seed: r() * 100, moss: r() });
  }
  return out;
})();

// water surface height: travelling ripple trains + standing waves behind rocks
function waterH(s, d, t) {
  const bank = 1 - smooth(38, 60, Math.abs(d));
  const mid = 1 - smooth(0, 40, Math.abs(d));
  let h = 0.16 * Math.sin(0.55 * s + 2.1 * t) + 0.11 * Math.sin(0.31 * s - 0.9 * d + 1.6 * t)
        + 0.07 * Math.sin(1.15 * s + 0.7 * d - 3.4 * t) + 0.05 * Math.sin(2.3 * s - 1.7 * d + 4.7 * t);
  for (let i = 0; i < ROCKS.length; i++) {
    const r = ROCKS[i];
    if (r.d < -HALF || r.d > HALF) continue;
    const ds = s - r.s, dd = d - r.d, q = ds * ds + dd * dd;
    if (q < 900) h += r.h * 0.5 * Math.exp(-q * 0.05) * Math.sin(2.4 * Math.sqrt(q) - 5.0 * t);
  }
  return YW + h * bank * (0.55 + 0.45 * mid);
}

// --- placement helpers ------------------------------------------------------
function pathClear(x, y, z, pad = 9) {
  const pn = pathNear(x, z);
  if (pn.d < pad && y > pn.y - pad && y < pn.y + pad) return false;
  return true;
}

// --- water shader -----------------------------------------------------------
const WATER_FRAG = /* glsl */`
uniform vec4 uRocks[26];
uniform vec3 uO; uniform vec3 uT; uniform vec3 uN;
varying vec2 vSD;

float depthAt(float d){ float t = clamp(1.0 - abs(d) / 60.0, 0.0, 1.0); return 17.0 * pow(t, 0.75); }

// two-phase flow map: advected noise, cross-faded, never stretches
vec3 waterN(vec2 sd, float t) {
  float sp = 0.75 + 0.55 * (1.0 - smooth(0.0, 45.0, abs(sd.y)));
  float f = fract(t * sp / 64.0); f = f * f * (3.0 - 2.0 * f);
  vec2 p0 = sd * 0.045 + vec2(0.0, t * sp * 0.045);
  vec2 p1 = sd * 0.045 + vec2(0.0, (t - 32.0 / sp) * sp * 0.045);
  vec3 a = mix(tex(p0).rgb, tex(p1).rgb, f);
  vec3 b = mix(tex(p0 * 2.7 + 0.37).rgb, tex(p1 * 2.7 + 0.37).rgb, f);
  float k = 0.55 + 0.45 * (1.0 - smooth(0.0, 50.0, abs(sd.y)));
  return vec3((a.r - 0.5) * 0.9 + (b.g - 0.5) * 0.55, 0.0, (a.g - 0.5) * 0.9 + (b.b - 0.5) * 0.55) * k;
}

// analytic banks: 45 cm dark green walls at |d| = 75, vertical streaks
vec3 bankRefl(vec3 R, vec2 sd) {
  float el = R.y;
  float wall = 0.0;
  if (el < 0.16) {
    float dist = max(0.0, 75.0 - abs(sd.y)) / max(0.02, el);
    float h = dist * el;
    wall = (1.0 - smooth(0.0, 45.0, h)) * smooth(0.0, 6.0, dist);
  }
  float streak = tex(vec2(sd.x * 0.02, sd.y * 0.004)).g;
  vec3 veg = mix(vec3(0.012, 0.030, 0.010), vec3(0.035, 0.075, 0.022), streak);
  veg *= 0.55 + 0.45 * tex(vec2(sd.x * 0.11, sd.y * 0.02)).r;
  return veg * wall;
}

vec3 bedAlb(vec2 sd, float t) {
  vec2 p = sd * 0.55;
  float w1 = tex(p * 0.35).b, w2 = tex(p * 1.3 + 0.5).b;
  float peb = smooth(0.32, 0.62, w1) * 0.6 + smooth(0.35, 0.6, w2) * 0.4;
  vec3 brown = vec3(0.085, 0.062, 0.040), ochre = vec3(0.16, 0.11, 0.05);
  vec3 grey  = vec3(0.10, 0.10, 0.095), white = vec3(0.30, 0.29, 0.26);
  float m = tex(p * 0.21 + 0.13).r;
  vec3 alb = mix(brown, ochre, smooth(0.35, 0.65, m));
  alb = mix(alb, grey, smooth(0.55, 0.8, w2));
  alb = mix(alb, white, smooth(0.72, 0.9, peb) * 0.7);
  float weed = smooth(0.55, 0.75, tex(p * 0.09 + 0.71).g) * (1.0 - smooth(0.0, 8.0, abs(sd.y)) * 0.4);
  alb = mix(alb, vec3(0.030, 0.070, 0.020) * (0.6 + 0.8 * tex(p * 0.8).r), weed * 0.8);
  float c1 = tex(sd * 0.06 + vec2(0.0, t * 0.05)).b;
  float c2 = tex(sd * 0.11 + vec2(0.03, t * 0.08)).b;
  float ca = pow(clamp(1.0 - abs(c1 - c2) * 5.0, 0.0, 1.0), 3.0);
  alb *= 0.75 + 0.9 * ca;
  return alb;
}
`;

const WATER_VERT = /* glsl */`
uniform vec3 uO; uniform vec3 uT; uniform vec3 uN;
varying vec2 vSD;
`;

const WATER_FRAG_MAIN = /* glsl */`
vec2 sd = vSD;
float t = uTime;
vec3 n1 = waterN(sd, t);
vec3 n2 = waterN(sd * 3.1 + 11.0, t * 1.7);
vec3 n = normalize(vec3(n1.x + n2.x * 0.45, 1.0, n1.z + n2.z * 0.45));
s.n = normalize(mix(vec3(0.0, 1.0, 0.0), n, 0.85));
s.alb = vec3(0.0);
s.rough = 0.08;
s.spec = 0.0;
s.coat = 0.0;

vec3 Vv = V;
vec3 R = reflect(-Vv, s.n);
R.y = abs(R.y) * 0.6 + 0.02;
R = normalize(R);

// refraction: bend the view ray into the water, intersect the bed analytically
float depth = depthAt(sd.y);
vec3 rr = refract(-Vv, s.n, 0.75);
float bedDist = depth / max(0.08, -rr.y);
vec2 bedP = sd + rr.xz * bedDist;
vec3 bed = bedAlb(bedP, t);
vec3 trans = exp(-vec3(0.42, 0.16, 0.20) * depth * 0.55);
vec3 refr = bed * trans + vec3(0.012, 0.045, 0.030) * (1.0 - trans);

// reflection: sky, darkened/greened by the banks
vec3 skyR = sky(R, 1.5);
vec3 bank = bankRefl(R, sd);
float bankMix = clamp(bank.g * 40.0, 0.0, 1.0);
vec3 refl = mix(skyR, bank, bankMix);
float fres = 0.02 + 0.98 * pow(1.0 - max(0.0, dot(Vv, s.n)), 5.0);

// sun glitter: two sharp GGX lobes, HDR sparkles only in small highlights
vec3 H = normalize(uSun + Vv);
float nh = max(0.0, dot(s.n, H));
float g1 = pow(nh, 900.0) * 22.0;
float g2 = pow(nh, 160.0) * 2.2;
float sparkle = (g1 + g2) * (0.35 + 0.65 * tex(sd * 0.9 + vec2(0.0, t * 0.7)).a);
vec3 sunCol = vec3(1.0, 0.62, 0.30) * 3.0;

// foam threads and bubbles downstream of rocks
float foam = 0.0;
for (int i = 0; i < 26; i++) {
  vec4 rk = uRocks[i];
  float ds = sd.x - rk.x, dd = sd.y - rk.y;
  float behind = -ds;
  if (behind > 0.0 && behind < 90.0 && abs(dd) < rk.z * 1.6 + behind * 0.12) {
    float w = exp(-behind * 0.035) * (1.0 - abs(dd) / (rk.z * 1.6 + behind * 0.12));
    foam += w * rk.w;
  }
}
foam *= smooth(0.45, 0.75, tex(sd * vec2(0.35, 0.9) + vec2(0.0, t * 0.9)).b);
foam += smooth(0.72, 0.9, tex(sd * 1.7 + vec2(0.0, t * 1.3)).a) * 0.25 * (1.0 - smooth(0.0, 10.0, abs(sd.y)));

vec3 col = mix(refr, refl, fres) + sunCol * sparkle + vec3(0.55, 0.60, 0.58) * foam * 0.5;
s.emit = col;
s.alb = vec3(0.0);
`;

// --- build ------------------------------------------------------------------
export async function buildStream(ctx) {
  const { breathe } = ctx;
  const group = new THREE.Group();
  const over = new THREE.Group();

  // stream frame: origin, tangent (upstream), normal (across)
  const [ox, oz] = streamPoint(0, 0);
  const [tx, tz] = streamPoint(1, 0);
  const T = new THREE.Vector3(tx - ox, 0, tz - oz).normalize();
  const N = new THREE.Vector3(-T.z, 0, T.x);
  const O = new THREE.Vector3(ox, 0, oz);

  // ---------------- water surface grid -------------------------------------
  const NS = 460, ND = 40;
  const sVals = new Float32Array(NS + 1);
  {
    let acc = 0; const w = new Float32Array(NS + 1);
    for (let i = 0; i <= NS; i++) {
      const s = lerp(S0, S1, i / NS);
      const [x, z] = streamPoint(s, 0);
      const pn = pathNear(x, z);
      const near = Math.exp(-Math.pow((pn.t - 29.5) / 2.2, 2));
      w[i] = 1 + 5 * near; acc += w[i];
    }
    let a = 0;
    for (let i = 0; i <= NS; i++) { a += w[i]; sVals[i] = lerp(S0, S1, a / acc); }
  }
  const dVals = new Float32Array(ND + 1);
  for (let j = 0; j <= ND; j++) {
    const u = j / ND;
    dVals[j] = (u < 0.5 ? -1 : 1) * HALF * Math.pow(Math.abs(u * 2 - 1), 0.8);
  }
  const g = new Geo();
  for (let i = 0; i <= NS; i++) {
    for (let j = 0; j <= ND; j++) {
      const s = sVals[i], d = dVals[j];
      const [x, z] = streamPoint(s, d);
      const y = waterH(s, d, 0);
      g.vert([x, y, z], [0, 1, 0], [s * 0.02, d * 0.02], [1, 1, 1, 1]);
    }
  }
  for (let i = 0; i < NS; i++) for (let j = 0; j < ND; j++) {
    const a = i * (ND + 1) + j, b = a + ND + 1;
    g.tri(a, b, a + 1); g.tri(a + 1, b, b + 1);
  }
  const waterGeo = g.build();

  const waterUniforms = {
    uO: { value: O }, uT: { value: T }, uN: { value: N },
    
    uRocks: { value: ROCKS.map(r => new THREE.Vector4(r.s, r.d, r.r, r.h)) },
  };
  const waterMat = lit({
    uniforms: waterUniforms,
    vertHead: WATER_VERT,
    vert: /* glsl */`
      vSD = vec2(dot(w.xyz - uO, uT), dot(w.xyz - uO, uN));
    `,
    fragHead: WATER_FRAG,
    frag: WATER_FRAG_MAIN,
    cutHead: '',
    cut: '',
    side: THREE.FrontSide,
    blend: false,
    rides: false,
    defines: { WATER: 1 },
  });
  const water = new THREE.Mesh(waterGeo, waterMat);
  water.frustumCulled = false;
  water.renderOrder = 1;
  group.add(water);

  // ---------------- banks and bed ------------------------------------------
  // Bank ribbons: from the water edge up to the meadow, following groundY.
  {
    const bg = new Geo();
    const rows = 200, cols = 12;
    for (let i = 0; i <= rows; i++) {
      const s = lerp(S0 - 100, S1 + 100, i / rows);
      for (let j = 0; j <= cols; j++) {
        const u = j / cols;
        const d = lerp(HALF - 2, 130, Math.pow(u, 1.4));
        const [x, z] = streamPoint(s, d);
        const y = groundY(x, z);
        const moss = vnoise(x * 0.08, z * 0.08);
        const wet = 1 - smooth(0, 6, y - YW);
        const r = lerp(0.055, 0.030, moss) * (1 - wet * 0.5);
        const gg = lerp(0.085, 0.055, moss) * (1 - wet * 0.4);
        const b = lerp(0.030, 0.022, moss) * (1 - wet * 0.3);
        bg.vert([x, y, z], [0, 1, 0], [x * 0.05, z * 0.05], [r, gg, b, 1]);
      }
    }
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
      const a = i * (cols + 1) + j, b = a + cols + 1;
      bg.tri(a, b, a + 1); bg.tri(a + 1, b, b + 1);
    }
    const bankGeo = bg.build();
    const bankMat = lit({
      uniforms: {},
      vertHead: '', vert: '',
      fragHead: '',
      frag: /* glsl */`
        float m = tex(vW.xz * 0.15).g;
        s.alb = vC.rgb * (0.7 + 0.6 * m);
        s.rough = 0.85;
        s.n = normalize(vN + vec3(tex(vW.xz * 0.4).r - 0.5, 0.0, tex(vW.xz * 0.4).b - 0.5) * 0.4);
      `,
      cutHead: '', cut: '',
      side: THREE.DoubleSide,
    });
    const banks = new THREE.Mesh(bankGeo, bankMat);
    banks.receiveShadow = true;
    group.add(banks);
  }
  // dark bed under the water so nothing shows through at grazing angles
  {
    const bg = new Geo();
    const rows = 160, cols = 16;
    for (let i = 0; i <= rows; i++) {
      const s = lerp(S0 - 100, S1 + 100, i / rows);
      for (let j = 0; j <= cols; j++) {
        const d = lerp(-HALF, HALF, j / cols);
        const [x, z] = streamPoint(s, d);
        const y = YW - depthAt(d) - 0.5;
        bg.vert([x, y, z], [0, 1, 0], [x * 0.05, z * 0.05], [0.03, 0.045, 0.03, 1]);
      }
    }
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
      const a = i * (cols + 1) + j, b = a + cols + 1;
      bg.tri(a, b, a + 1); bg.tri(a + 1, b, b + 1);
    }
    const bedGeo = bg.build();
    const bedMat = lit({
      uniforms: {},
      vertHead: '', vert: '',
      fragHead: '',
      frag: /* glsl */`
        s.alb = vC.rgb * (0.6 + 0.8 * tex(vW.xz * 0.3).b);
        s.rough = 0.9;
      `,
      cutHead: '', cut: '',
      side: THREE.DoubleSide,
    });
    group.add(new THREE.Mesh(bedGeo, bedMat));
  }

  // ---------------- rocks ---------------------------------------------------
  {
    const rg = new Geo();
    // icosphere template
    const ico = new THREE.IcosahedronGeometry(1, 2);
    const pos = ico.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      _v.fromBufferAttribute(pos, i).normalize();
      const disp = 1 + 0.35 * (vnoise(_v.x * 2.3 + 5, _v.y * 2.3 + _v.z * 1.7) - 0.5) * 2;
      pos.setXYZ(i, _v.x * disp, _v.y * disp, _v.z * disp);
    }
    ico.computeVertexNormals();
    const tmp = new Geo().from(ico);
    const rockGeo = tmp.build();
    const rockMat = lit({
      uniforms: {},
      vertHead: '', vert: '',
      fragHead: '',
      frag: /* glsl */`
        float m = tex(vW.xz * 0.6 + vW.y * 0.1).g;
        float wet = 1.0 - smooth(-5.0, -2.0, vW.y);
        vec3 dry = mix(vec3(0.09, 0.085, 0.075), vec3(0.13, 0.12, 0.10), m);
        vec3 moss = vec3(0.035, 0.075, 0.025) * (0.6 + 0.8 * tex(vW.xz * 1.3).r);
        float top = smooth(0.2, 0.7, vN.y);
        s.alb = mix(dry, moss, top * 0.8);
        s.alb *= 1.0 - wet * 0.55;
        s.rough = mix(0.85, 0.25, wet);
        s.coat = wet * 0.6;
        s.n = normalize(vN + vec3(tex(vW.xz * 2.0).r - 0.5, 0.0, tex(vW.xz * 2.0).b - 0.5) * 0.5);
      `,
      cutHead: '', cut: '',
      side: THREE.FrontSide,
    });
    const items = [];
    for (const r of ROCKS) {
      _e.set(r.seed * 0.3, r.seed, r.seed * 0.7);
      _q.setFromEuler(_e);
      _m.compose(_v.set(r.x, r.y, r.z), _q, _v2.set(r.r, r.r * lerp(0.6, 1.0, hash1(r.seed)), r.r));
      items.push({ m: _m.clone(), seed: [hash1(r.seed), hash1(r.seed + 1), hash1(r.seed + 2), hash1(r.seed + 3)] });
    }
    const rocks = instances(rockGeo, rockMat, items);
    casts(rocks);
    group.add(rocks);
  }

  // ---------------- pebbles at the shore ------------------------------------
  {
    const pg = new Geo();
    pg.ellipsoid(0, 0, 0, 1, 0.55, 0.8, 7, 5, [0.12, 0.11, 0.09, 1]);
    const pebGeo = pg.build();
    const pebMat = lit({
      uniforms: {},
      vertHead: '', vert: '',
      fragHead: '',
      frag: /* glsl */`
        float m = tex(vW.xz * 2.0).b;
        s.alb = mix(vec3(0.07, 0.065, 0.055), vec3(0.16, 0.15, 0.13), m);
        s.rough = 0.7;
      `,
      cutHead: '', cut: '',
      side: THREE.FrontSide,
    });
    const items = [];
    const r = rng(991);
    let guard = 0;
    while (items.length < 900 && guard++ < 6000) {
      const s = lerp(S0, S1, r());
      const d = (r() < 0.5 ? -1 : 1) * lerp(HALF - 6, HALF + 14, r());
      const [x, z] = streamPoint(s, d);
      const y = groundY(x, z);
      if (!pathClear(x, y, z, 9)) continue;
      const sc = lerp(0.5, 2.6, Math.pow(r(), 1.5));
      _e.set(r() * 0.4, r() * 6.28, r() * 0.4);
      _q.setFromEuler(_e);
      _m.compose(_v.set(x, y + sc * 0.2, z), _q, _v2.set(sc, sc * 0.7, sc));
      items.push({ m: _m.clone(), seed: [r(), r(), r(), r()] });
    }
    const pebbles = instances(pebGeo, pebMat, items);
    group.add(pebbles);
  }

  // ---------------- reeds and sedges ----------------------------------------
  // One blade geometry, instanced 1400 times in groups along both banks.
  {
    const bg = new Geo();
    // a tall tapered blade with a slight bend, 6 segments
    const segs = 6;
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const w = 0.35 * (1 - u * 0.85);
      const bend = u * u * 0.35;
      bg.vert([-w, u, bend, 0, 1, 0], [0, 1, 0], [u, 0], [1, 1, 1, 1]);
      bg.vert([w, u, bend, 0, 1, 0], [0, 1, 0], [u, 1], [1, 1, 1, 1]);
    }
    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      bg.tri(a, a + 2, a + 1); bg.tri(a + 1, a + 2, a + 3);
    }
    const bladeGeo = bg.build();
    const bladeMat = lit({
      uniforms: {},
      vertHead: '',
      vert: /* glsl */`
        float h = position.y;
        w.xyz += sway(w.xyz, h * h * 0.6);
        vC.rgb *= 0.7 + 0.6 * h;
      `,
      fragHead: '',
      frag: /* glsl */`
        float m = tex(vUv * vec2(3.0, 1.0)).g;
        s.alb = mix(vec3(0.030, 0.075, 0.018), vec3(0.065, 0.130, 0.030), m);
        s.rough = 0.7;
        s.trans = 0.7;
        s.transCol = vec3(0.55, 0.85, 0.35);
        s.n = normalize(vN);
      `,
      cutHead: '', cut: '',
      side: THREE.DoubleSide,
    });
    const items = [];
    const r = rng(313);
    let guard = 0;
    while (items.length < 1400 && guard++ < 12000) {
      // groups: pick a group centre then scatter
      const s = lerp(S0, S1, r());
      const side = r() < 0.5 ? -1 : 1;
      const d = side * lerp(58, 95, Math.pow(r(), 0.8));
      const [x, z] = streamPoint(s, d);
      const y = groundY(x, z);
      if (!pathClear(x, y, z, 9)) continue;
      const h = lerp(60, 130, r());
      const w = lerp(0.7, 1.4, r());
      _e.set(lerp(-0.15, 0.15, r()), r() * 6.28, lerp(-0.2, 0.2, r()));
      _q.setFromEuler(_e);
      _m.compose(_v.set(x, y, z), _q, _v2.set(w, h, w));
      items.push({ m: _m.clone(), seed: [r(), r(), r(), r()] });
    }
    const reeds = instances(bladeGeo, bladeMat, items);
    casts(reeds);
    group.add(reeds);
  }

  // ---------------- cattails, marigolds, forget-me-nots, ferns ---------------
  {
    // cattail: stalk + brown head
    const cg = new Geo();
    cg.tube([[0, 0, 0], [0.05, 40, 0.05], [0.1, 80, 0.1], [0.12, 100, 0.12]], 0.35, 6, [0.05, 0.10, 0.03, 1]);
    cg.ellipsoid(0.12, 105, 0.12, 1.6, 7, 1.6, 8, 6, [0.10, 0.055, 0.025, 1]);
    const catGeo = cg.build();
    const catMat = lit({
      uniforms: {},
      vertHead: '',
      vert: /* glsl */`
        float h = position.y / 110.0;
        w.xyz += sway(w.xyz, h * h * 0.5);
      `,
      fragHead: '',
      frag: /* glsl */`
        s.alb = vC.rgb;
        s.rough = 0.8;
        s.trans = 0.4;
        s.transCol = vec3(0.5, 0.7, 0.3);
      `,
      cutHead: '', cut: '',
      side: THREE.DoubleSide,
    });
    const items = [];
    const r = rng(77);
    let guard = 0;
    while (items.length < 90 && guard++ < 2000) {
      const s = lerp(S0, S1, r());
      const side = r() < 0.5 ? -1 : 1;
      const d = side * lerp(60, 90, r());
      const [x, z] = streamPoint(s, d);
      const y = groundY(x, z);
      if (!pathClear(x, y, z, 9)) continue;
      const sc = lerp(0.8, 1.3, r());
      _e.set(lerp(-0.1, 0.1, r()), r() * 6.28, lerp(-0.1, 0.1, r()));
      _q.setFromEuler(_e);
      _m.compose(_v.set(x, y, z), _q, _v2.set(sc, sc, sc));
      items.push({ m: _m.clone(), seed: [r(), r(), r(), r()] });
    }
    const cattails = instances(catGeo, catMat, items);
    casts(cattails);
    group.add(cattails);
  }
  {
    // small flowers: marigold (yellow) and forget-me-not (pale blue)
    const fg = new Geo();
    fg.tube([[0, 0, 0], [0, 12, 0], [0, 22, 0]], 0.25, 5, [0.04, 0.09, 0.025, 1]);
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2;
      fg.ellipsoid(Math.cos(a) * 1.6, 23, Math.sin(a) * 1.6, 1.5, 0.5, 1.5, 6, 4, [1, 1, 1, 1]);
    }
    fg.ellipsoid(0, 23.5, 0, 1.2, 0.8, 1.2, 6, 4, [1, 1, 1, 1]);
    const flGeo = fg.build();
    const flMat = lit({
      uniforms: {},
      vertHead: '',
      vert: /* glsl */`
        float h = position.y / 24.0;
        w.xyz += sway(w.xyz, h * h * 0.4);
        vC.rgb *= vS.r > 0.5 ? vec3(0.85, 0.62, 0.06) : vec3(0.35, 0.45, 0.85);
      `,
      fragHead: '',
      frag: /* glsl */`
        s.alb = vC.rgb;
        s.rough = 0.6;
        s.trans = 0.5;
        s.transCol = vec3(0.8, 0.8, 0.5);
      `,
      cutHead: '', cut: '',
      side: THREE.DoubleSide,
    });
    const items = [];
    const r = rng(555);
    let guard = 0;
    while (items.length < 160 && guard++ < 3000) {
      const s = lerp(S0, S1, r());
      const side = r() < 0.5 ? -1 : 1;
      const d = side * lerp(62, 95, r());
      const [x, z] = streamPoint(s, d);
      const y = groundY(x, z);
      if (!pathClear(x, y, z, 9)) continue;
      const sc = lerp(0.7, 1.2, r());
      _e.set(0, r() * 6.28, 0);
      _q.setFromEuler(_e);
      _m.compose(_v.set(x, y, z), _q, _v2.set(sc, sc, sc));
      items.push({ m: _m.clone(), seed: [r(), r(), r(), r()] });
    }
    const flowers = instances(flGeo, flMat, items);
    group.add(flowers);
  }
  {
    // ferns: a few arched fronds
    const fg = new Geo();
    for (let k = 0; k < 5; k++) {
      const a = k / 5 * Math.PI * 2;
      const pts = [];
      for (let i = 0; i <= 6; i++) {
        const u = i / 6;
        pts.push([Math.cos(a) * u * 18, Math.sin(u * 1.4) * 22, Math.sin(a) * u * 18]);
      }
      fg.tube(pts, u => 0.5 * (1 - u * 0.8), 8, [0.035, 0.085, 0.022, 1]);
    }
    const fernGeo = fg.build();
    const fernMat = lit({
      uniforms: {},
      vertHead: '',
      vert: /* glsl */`
        float h = length(position.xz) / 18.0;
        w.xyz += sway(w.xyz, h * h * 0.5);
      `,
      fragHead: '',
      frag: /* glsl */`
        s.alb = vC.rgb * (0.7 + 0.6 * tex(vUv * 4.0).g);
        s.rough = 0.7;
        s.trans = 0.6;
        s.transCol = vec3(0.4, 0.7, 0.3);
        s.n = normalize(vN);
      `,
      cutHead: '', cut: '',
      side: THREE.DoubleSide,
    });
    const items = [];
    const r = rng(888);
    let guard = 0;
    while (items.length < 70 && guard++ < 2000) {
      const s = lerp(S0, S1, r());
      const side = r() < 0.5 ? -1 : 1;
      const d = side * lerp(65, 100, r());
      const [x, z] = streamPoint(s, d);
      const y = groundY(x, z);
      if (!pathClear(x, y, z, 9)) continue;
      const sc = lerp(0.8, 1.5, r());
      _e.set(0, r() * 6.28, 0);
      _q.setFromEuler(_e);
      _m.compose(_v.set(x, y, z), _q, _v2.set(sc, sc, sc));
      items.push({ m: _m.clone(), seed: [r(), r(), r(), r()] });
    }
    const ferns = instances(fernGeo, fernMat, items);
    casts(ferns);
    group.add(ferns);
  }

  // ---------------- two leaning reeds at the web -----------------------------
  {
    const side = _v.set(-WEB.n.z, 0, WEB.n.x).normalize();
    const bases = [
      _v2.set(WEB.c.x + side.x * 21, WEB.c.y - 55, WEB.c.z + side.z * 21).clone(),
      _v3.set(WEB.c.x - side.x * 22, WEB.c.y - 55, WEB.c.z - side.z * 22).clone(),
    ];
    const rg = new Geo();
    for (let i = 0; i < 2; i++) {
      const b = bases[i];
      const lean = i === 0 ? 1 : -1;
      const pts = [
        [b.x, b.y, b.z],
        [b.x + side.x * lean * 4, b.y + 40, b.z + side.z * lean * 4],
        [b.x + side.x * lean * 10, b.y + 80, b.z + side.z * lean * 10],
        [b.x + side.x * lean * 16, b.y + 110, b.z + side.z * lean * 16],
      ];
      rg.tube(pts, u => 0.5 * (1 - u * 0.6), 10, [0.06, 0.11, 0.035, 1]);
      // a few leaves
      for (let k = 0; k < 4; k++) {
        const u = 0.2 + k * 0.2;
        const p = pts[Math.min(3, Math.floor(u * 3))];
        const a = k * 1.7 + i;
        rg.tube([p, [p[0] + Math.cos(a) * 8, p[1] + 6, p[2] + Math.sin(a) * 8], [p[0] + Math.cos(a) * 16, p[1] + 4, p[2] + Math.sin(a) * 16]], 0.4, 5, [0.05, 0.10, 0.03, 1]);
      }
    }
    const reedGeo = rg.build();
    const reedMat = lit({
      uniforms: {},
      vertHead: '',
      vert: /* glsl */`
        float h = (position.y - ${ (WEB.c.y - 55).toFixed(2) }) / 110.0;
        w.xyz += sway(w.xyz, h * h * 0.4);
      `,
      fragHead: '',
      frag: /* glsl */`
        s.alb = vC.rgb * (0.7 + 0.6 * tex(vUv * 3.0).g);
        s.rough = 0.7;
        s.trans = 0.6;
        s.transCol = vec3(0.5, 0.8, 0.35);
      `,
      cutHead: '', cut: '',
      side: THREE.DoubleSide,
    });
    const reeds = new THREE.Mesh(reedGeo, reedMat);
    casts(reeds);
    group.add(reeds);
  }

  // ---------------- floating petals and a leaf -------------------------------
  {
    const pg = new Geo();
    // petal: a small curved quad
    pg.vert([-1.2, 0, 0], [0, 1, 0], [0, 0], [0.85, 0.80, 0.70, 1]);
    pg.vert([1.2, 0, 0], [0, 1, 0], [1, 0], [0.85, 0.80, 0.70, 1]);
    pg.vert([0, 0.3, 2.2], [0, 1, 0], [0.5, 1], [0.90, 0.85, 0.75, 1]);
    pg.tri(0, 1, 2);
    const petGeo = pg.build();
    const petMat = lit({
      uniforms: {},
      vertHead: '',
      vert: /* glsl */`
        w.xyz += vec3(0.0, 0.15 * sin(uTime * 1.3 + vS.r * 6.28), 0.0);
      `,
      fragHead: '',
      frag: /* glsl */`
        s.alb = vC.rgb;
        s.rough = 0.55;
        s.trans = 0.5;
        s.transCol = vec3(0.9, 0.85, 0.7);
      `,
      cutHead: '', cut: '',
      side: THREE.DoubleSide,
    });
    const items = [];
    const r = rng(1234);
    for (let i = 0; i < 14; i++) {
      const s = lerp(S0, S1, r());
      const d = lerp(-40, 40, r());
      const [x, z] = streamPoint(s, d);
      const y = waterH(s, d, 0) + 0.1;
      _e.set(0, r() * 6.28, 0);
      _q.setFromEuler(_e);
      const sc = lerp(0.8, 1.6, r());
      _m.compose(_v.set(x, y, z), _q, _v2.set(sc, sc, sc));
      items.push({ m: _m.clone(), seed: [r(), r(), r(), r()] });
    }
    const petals = instances(petGeo, petMat, items);
    group.add(petals);
    // one leaf
    const lg = new Geo();
    lg.ellipsoid(0, 0, 0, 2.5, 0.2, 4.5, 8, 5, [0.10, 0.16, 0.04, 1]);
    const leafGeo = lg.build();
    const leafMat = lit({
      uniforms: {},
      vertHead: '',
      vert: /* glsl */`
        w.xyz += vec3(0.0, 0.2 * sin(uTime * 1.1), 0.0);
      `,
      fragHead: '',
      frag: /* glsl */`
        s.alb = vC.rgb * (0.7 + 0.6 * tex(vUv * 3.0).g);
        s.rough = 0.6;
        s.trans = 0.5;
        s.transCol = vec3(0.5, 0.7, 0.3);
      `,
      cutHead: '', cut: '',
      side: THREE.DoubleSide,
    });
    const leaf = new THREE.Mesh(leafGeo, leafMat);
    const [lx, lz] = streamPoint(300, 12);
    leaf.position.set(lx, waterH(300, 12, 0) + 0.15, lz);
    leaf.rotation.y = 0.7;
    group.add(leaf);
  }

  // ---------------- culling --------------------------------------------------
  const culler = new Culler([]);
  // plants and pebbles are instanced; the culler keeps them front to back
  // (entries are registered by the caller if needed; here we cull by group).

  const api = {
    group, over, from: FROM, to: TO,
    update(t, camera, view) {
      // water time is the shared uniform; nothing else is stateful
    },
    cull(camera) {
      // instanced meshes are culled by Three's frustum culling; the water
      // grid is one mesh and always visible during the pass
    },
  };
  return api;
}
