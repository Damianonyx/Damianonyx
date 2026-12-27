import * as THREE from '../../vendor/three.module.js';

/* ============================================================================
   LAST EXTRACTION — GPU texture baker
   ----------------------------------------------------------------------------
   Renders every tileable PBR surface of the city into two RGBA8 texture arrays
   (albedo + detail) with fragment shaders, once at start-up.  One material
   indexes the layers, so the whole city is a single draw call per surface type.

   albedo : rgb = sRGB encoded albedo (NoColorSpace, readers pow(c,2.2))
            a   = height 0..1 (0.5 = nominal surface)
   detail : rg  = tangent space normal xy * 0.5 + 0.5
            b   = roughness
            a   = ao / cavity

   Everything is periodic: every lattice coordinate is wrapped with an integer
   period so uv 0..1 tiles perfectly.  No Math.random / Date.now anywhere.
   ========================================================================== */

const TAU = Math.PI * 2;

/* ---------------------------------------------------------------- rng ---- */
function makeRng (seed) {
    let a = seed >>> 0;
    return function () {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/* ------------------------------------------------------------- layers ---- */
export const WORLD = [
    { name: 'asphalt',         size: 4.0 },
    { name: 'asphalt_broken',  size: 4.0 },
    { name: 'sidewalk',        size: 3.0 },
    { name: 'pavers',          size: 2.4 },
    { name: 'brick_red',       size: 2.0 },
    { name: 'brick_brown',     size: 2.0 },
    { name: 'concrete',        size: 4.0 },
    { name: 'concrete_panel',  size: 3.0 },
    { name: 'plaster',         size: 4.0 },
    { name: 'stone',           size: 2.4 },
    { name: 'corrugated',      size: 2.0 },
    { name: 'metal_paint',     size: 2.0 },
    { name: 'steel',           size: 2.0 },
    { name: 'roof_tar',        size: 4.0 },
    { name: 'floor_vinyl',     size: 2.4 },
    { name: 'floor_lino',      size: 4.0 },
    { name: 'wall_tile',       size: 1.2 },
    { name: 'ceiling_tile',    size: 2.4 },
    { name: 'wood_planks',     size: 2.0 },
    { name: 'plywood',         size: 2.4 },
    { name: 'rubble',          size: 3.0 },
    { name: 'soil',            size: 3.0 },
    { name: 'drywall',         size: 4.0 },
    { name: 'fabric',          size: 1.0 }
];

export const LAYER = {};
for (let i = 0; i < WORLD.length; i++) LAYER[WORLD[i].name] = i;

/* height (mm) -> 0..1 normalisation per layer: alpha = 0.5 + h * H_NORM */
const H_NORM = new Float32Array([
    0.20, 0.12, 0.25, 0.30, 0.12, 0.12, 0.30, 0.18, 0.30, 0.15,
    0.25, 0.50, 2.00, 0.30, 0.50, 2.00, 0.30, 0.30, 0.30, 0.50,
    0.15, 0.30, 0.40, 0.40
]);

/* ------------------------------------------------------- GLSL common ---- */
const GLSL_COMMON = /* glsl */`
float hash12(vec2 p){
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p){
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
}

/* periodic value noise --------------------------------------------------- */
float pv(vec2 p, vec2 per){
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash12(mod(i, per));
    float b = hash12(mod(i + vec2(1.0, 0.0), per));
    float c = hash12(mod(i + vec2(0.0, 1.0), per));
    float d = hash12(mod(i + vec2(1.0, 1.0), per));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

/* periodic fbm / ridged --------------------------------------------------- */
float pfbm(vec2 p, vec2 per, int oct){
    float s = 0.0, a = 0.5, n = 0.0;
    for (int i = 0; i < 6; i++){
        if (i >= oct) break;
        s += a * pv(p, per);
        n += a;
        p *= 2.0; per *= 2.0; a *= 0.5;
    }
    return s / max(n, 1e-5);
}
float pridge(vec2 p, vec2 per, int oct){
    float s = 0.0, a = 0.5, n = 0.0;
    for (int i = 0; i < 6; i++){
        if (i >= oct) break;
        float v = 1.0 - abs(pv(p, per) * 2.0 - 1.0);
        s += a * v * v;
        n += a;
        p *= 2.0; per *= 2.0; a *= 0.5;
    }
    return s / max(n, 1e-5);
}

/* periodic Worley F1/F2/cell-id ------------------------------------------ */
vec3 pworley(vec2 p, vec2 per, float jit){
    vec2 i = floor(p);
    vec2 f = fract(p);
    float f1 = 8.0, f2 = 8.0, id = 0.0;
    for (int y = -1; y <= 1; y++){
        for (int x = -1; x <= 1; x++){
            vec2 g = vec2(float(x), float(y));
            vec2 cell = mod(i + g, per);
            vec2 o = 0.5 + (hash22(cell) - 0.5) * jit;
            vec2 r = g + o - f;
            float d = dot(r, r);
            if (d < f1){ f2 = f1; f1 = d; id = hash12(cell); }
            else if (d < f2){ f2 = d; }
        }
    }
    return vec3(sqrt(f1), sqrt(f2), id);
}

/* periodic domain warp: p' = p + periodic offset, so p'(p+per) = p'(p)+per */
vec2 pwarp(vec2 p, vec2 per, float amp, int oct){
    vec2 q = vec2(pfbm(p, per, oct), pfbm(p + vec2(5.2, 1.3), per, oct));
    return p + amp * (q - 0.5) * 2.0;
}

/* uv-space conveniences (cells must be integers) -------------------------- */
float fbm2(vec2 uv, float cells, int oct){ return pfbm(uv * cells, vec2(cells), oct); }
float fbm2v(vec2 uv, vec2 cells, int oct){ return pfbm(uv * cells, cells, oct); }
float ridge2(vec2 uv, float cells, int oct){ return pridge(uv * cells, vec2(cells), oct); }
vec3 worley2(vec2 uv, float cells, float jit){ return pworley(uv * cells, vec2(cells), jit); }
vec3 worley2v(vec2 uv, vec2 cells, float jit){ return pworley(uv * cells, cells, jit); }
vec3 worleyW(vec2 uv, float cells, float jit, float amp, int oct){
    vec2 per = vec2(cells);
    vec2 p = uv * per;
    return pworley(pwarp(p, per, amp, oct), per, jit);
}

/* GLSL ES 3.00 does not implicitly convert int to float: every helper that
   is called with integer cell counts (fbm2(uv, 3, 4), ridge2(uv, 8, 3), ...)
   needs an explicit int overload.  Same for the vec2-cell variants.        */
float fbm2(vec2 uv, int cells, int oct){ return fbm2(uv, float(cells), oct); }
float ridge2(vec2 uv, int cells, int oct){ return ridge2(uv, float(cells), oct); }
vec3 worley2(vec2 uv, int cells, int jit){ return worley2(uv, float(cells), float(jit)); }
vec3 worley2v(vec2 uv, ivec2 cells, int jit){ return worley2v(uv, vec2(cells), float(jit)); }
vec3 worleyW(vec2 uv, int cells, int jit, float amp, int oct){ return worleyW(uv, float(cells), float(jit), amp, oct); }

float smin(float a, float b, float k){
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
}
vec3 s2l(vec3 c){ return pow(max(c, vec3(0.0)), vec3(2.2)); }
vec3 srgb(vec3 c){ return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2)); }
`;

/* ------------------------------------------------- GLSL world materials -- */
/* Every material: uv 0..1, col = LINEAR albedo, h = height in millimetres,
   rough 0..1, ao 0..1.  Structure first, then three scales of variation.    */
const WORLD_GLSL = /* glsl */`

/* ---------------------------------------------------------- dirt helpers -- */
/* Broad stains are deliberately low contrast.  The fine octave breaks up
   the border without turning the mask into a two-tone camouflage pattern.  */
float dirtMask(vec2 uv, float cells, int oct, float thr, float soft){
    vec2 per = vec2(cells);
    vec2 q = pwarp(uv * per, per, 0.38, 3);
    float n = pfbm(q, per, max(oct, 3));
    float fine = fbm2(uv, max(cells * 9.0, 32.0), 2);
    n += (fine - 0.5) * 0.12;
    float width = max(0.35, soft * 2.0);
    return smoothstep(thr - width * 0.5, thr + width * 0.5, n);
}

/* Ragged masks still have a wide, soft body.  Two independent fine scales
   make the edge irregular while keeping the transition continuous.         */
float raggedMask(vec2 uv, float cells, int oct, float thr, float soft,
                 float fineCells, float fineAmt){
    vec2 per = vec2(cells);
    vec2 q = pwarp(uv * per, per, 0.45, 3);
    float n = pfbm(q, per, max(oct, 3));
    n += (fbm2(uv, fineCells, 2) - 0.5) * fineAmt;
    n += (fbm2(uv + vec2(0.17, 0.43), max(fineCells * 2.0, 64.0), 2) - 0.5) * fineAmt * 0.35;
    float width = max(0.35, soft * 2.0);
    return smoothstep(thr - width * 0.5, thr + width * 0.5, n);
}

/* Vertical runs use stretched periodic cells, with a fine cross-run breakup. */
float runMask(vec2 uv, float cells, int oct, float thr, float soft){
    vec2 per = vec2(cells, max(1.0, floor(cells * 0.22)));
    vec2 q = pwarp(uv * per, per, 0.32, 3);
    float n = pfbm(q, per, max(oct, 3));
    float fine = fbm2v(uv, vec2(cells * 2.0, max(2.0, floor(cells * 0.5))), 2);
    n += (fine - 0.5) * 0.10;
    float width = max(0.35, soft * 2.0);
    return smoothstep(thr - width * 0.5, thr + width * 0.5, n);
}

/* Grime is a multiplier, never a pair of flat colour islands.  Cap its
   contribution so even the darkest broad stain stays below 12 percent.     */
float grime(vec2 uv, float amt){
    float a = dirtMask(uv, 3.0, 3, 0.44, 0.35);
    float b = dirtMask(uv + vec2(0.37, 0.61), 11.0, 3, 0.50, 0.35);
    float k = min(amt, 0.12);
    return 1.0 - k * clamp(a * 0.55 + b * 0.35, 0.0, 1.0);
}

/* Sparse, noise-shaped paint damage.  Unlike a Worley cell pattern these
   chips do not repeat as a regular leopard print.                          */
float paintChips(vec2 uv, float cells, out float halo){
    vec2 per = vec2(cells);
    vec2 q = pwarp(uv * per, per, 0.55, 3);
    float n = pfbm(q, per, 4);
    float fine = fbm2(uv, max(cells * 4.0, 64.0), 2);
    float scratch = fbm2v(uv, vec2(max(2.0, floor(cells * 0.12)), max(8.0, floor(cells * 1.5))), 3);
    float field = n + (fine - 0.5) * 0.16;
    float chip = smoothstep(0.70, 0.79, field);
    chip *= smoothstep(0.56, 0.76, scratch);
    halo = smoothstep(0.60, 0.72, field) * (1.0 - chip) * 0.55;
    return chip;
}
float paintChipField(vec2 uv, out float halo){
    float h1, h2;
    float c1 = paintChips(uv, 90.0, h1);
    float c2 = paintChips(uv + vec2(0.13, 0.47), 26.0, h2);
    halo = max(h1, h2 * 0.70);
    return max(c1, c2 * 0.80);
}

/* 0 asphalt — 4 m -------------------------------------------------------- */
void mat_0(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    /* 1–3 cm aggregate: a fine speckle in bitumen, not a gravel patch. */
    vec3 w = worleyW(uv, 210.0, 1.0, 0.25, 2);
    float edge = w.y - w.x;
    float stone = smoothstep(0.010, 0.22, edge);
    float sid = w.z;
    float grit = fbm2(uv, 340, 2);

    /* Hairline branching cracks, with tar left in the recess. */
    vec2 pc = vec2(3.0);
    float cr = pridge(pwarp(uv * pc, pc, 0.55, 3), pc, 3);
    float crack = smoothstep(0.84, 0.94, cr) * smoothstep(0.38, 0.73, fbm2(uv, 2, 3));
    vec2 pb = vec2(9.0);
    float br = pridge(pwarp(uv * pb, pb, 0.50, 3), pb, 3);
    float branch = smoothstep(0.88, 0.96, br) * smoothstep(0.34, 0.70, fbm2(uv, 4, 3));
    crack = clamp(crack + branch * 0.45, 0.0, 1.0);

    /* Old sealed repairs and small oil spots stay close to the base value. */
    float tarPatch = dirtMask(uv, 4.0, 3, 0.60, 0.35);
    float oil = dirtMask(uv + vec2(0.21, 0.53), 5.0, 3, 0.58, 0.35);
    float stain = fbm2(uv, 3, 4);
    float stain2 = fbm2(uv + vec2(0.31, 0.77), 9, 3);

    /* Two faint tyre-polished lines, broken up so they are not decals. */
    float tyreA = 1.0 - smoothstep(0.025, 0.075, abs(uv.x - 0.22));
    float tyreB = 1.0 - smoothstep(0.025, 0.075, abs(uv.x - 0.78));
    float tyre = clamp(tyreA + tyreB, 0.0, 1.0) * (0.55 + 0.45 * fbm2(uv, 12, 2));

    h = stone * (0.35 + 0.45 * sid) + grit * 0.18 - crack * 1.4 + (stain - 0.5) * 0.18 + tarPatch * 0.15;
    vec3 base = s2l(vec3(0.306, 0.306, 0.310));       /* sRGB 78 */
    vec3 stoneCol = base * mix(0.74, 1.26, sid);
    col = mix(base, stoneCol, stone * 0.80);
    col *= 0.96 + 0.08 * stain;
    col = mix(col, col * 0.58, crack * 0.72);
    col = mix(col, col * 0.94, tarPatch * 0.35);
    col = mix(col, col * 0.72, oil * 0.32);
    col *= 1.0 - tyre * 0.055;
    col *= grime(uv, 0.28);
    col *= 0.97 + 0.06 * stain2;
    rough = mix(0.90, 0.78, stone);
    rough = mix(rough, 0.62, crack * 0.60);
    rough = mix(rough, 0.72, tarPatch * 0.30);
    rough = mix(rough, 0.28, oil * 0.55);
    rough = mix(rough, rough * 0.82, tyre * 0.40);
    rough = clamp(rough + (grit - 0.5) * 0.08, 0.05, 1.0);
    ao = clamp(1.0 - crack * 0.35 - (1.0 - stone) * 0.08 - oil * 0.08, 0.0, 1.0);
}

/* 1 asphalt_broken — alligator cracking, potholes ------------------------ */
void mat_1(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    float stain = fbm2(uv, 4, 4);
    vec3 w1 = worleyW(uv, 9.0, 1.0, 0.50, 3);
    float net1 = 1.0 - smoothstep(0.0, 0.090, w1.y - w1.x);
    vec3 w2 = worleyW(uv, 22.0, 1.0, 0.40, 2);
    float net2 = 1.0 - smoothstep(0.0, 0.060, w2.y - w2.x);
    float crack = clamp(net1 * 0.85 + net2 * 0.45, 0.0, 1.0);
    crack *= smoothstep(0.25, 0.65, fbm2(uv, 3, 3));

    /* Shallow losses have soft, dust-filled rims rather than black holes. */
    float chunk = raggedMask(uv, 6.0, 3, 0.66, 0.35, 90.0, 0.22);
    vec3 wg = worley2(uv, 170.0, 1.0);
    float grav = smoothstep(0.02, 0.24, wg.y - wg.x);
    float gid = wg.z;
    float grit = fbm2(uv, 300, 2);

    vec3 wp = worleyW(uv, 5.0, 1.0, 0.60, 3);
    float pot = 1.0 - smoothstep(0.0, 0.48, wp.x);
    pot *= smoothstep(0.40, 0.75, fbm2(uv + vec2(0.2, 0.6), 4, 3));
    float oil = dirtMask(uv + vec2(0.6, 0.1), 4.0, 3, 0.60, 0.35);

    h = -pot * 3.5 - chunk * 1.8 + grav * (pot + chunk) * 1.8 + grit * 0.25 - crack * 1.2 + (stain - 0.5) * 0.25;
    vec3 base = s2l(vec3(0.300, 0.300, 0.310));
    col = base * (0.94 + 0.12 * stain);
    col = mix(col, col * 0.62, crack * 0.65);
    col = mix(col, col * 0.90, chunk * 0.35);
    col = mix(col, mix(s2l(vec3(0.28, 0.27, 0.25)), s2l(vec3(0.48, 0.45, 0.40)), gid), chunk * grav * 0.35);
    col = mix(col, col * 0.72, oil * 0.35);
    col *= grime(uv, 0.28);
    rough = mix(0.90, 0.66, crack * 0.65);
    rough = mix(rough, 0.82, pot * 0.65);
    rough = mix(rough, 0.88, chunk * (1.0 - grav) * 0.55);
    rough = mix(rough, 0.76, chunk * grav * 0.55);
    rough = mix(rough, 0.28, oil * 0.50);
    rough = clamp(rough + (grit - 0.5) * 0.08, 0.05, 1.0);
    ao = clamp(1.0 - crack * 0.35 - pot * 0.35 - chunk * 0.25, 0.0, 1.0);
}

/* 2 sidewalk — 2x2 slabs, joints, gum, chipped corners -------------------- */
void mat_2(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    vec2 p = uv * 2.0;
    vec2 cell = floor(p);
    vec2 f = fract(p);
    float cid = hash12(cell);
    vec2 d = min(f, 1.0 - f) * 1.5;
    float joint = 1.0 - smoothstep(0.006, 0.014, min(d.x, d.y));
    float cd = length(abs(f - 0.5) * 2.0);
    float chipN = fbm2(uv, 24, 3);
    float chip = smoothstep(1.02, 1.32, cd + (chipN - 0.5) * 0.5) * step(0.72, hash12(cell + 11.0));
    float pores = fbm2(uv, 200, 2);
    float stain = fbm2(uv, 5, 4);
    float stain2 = fbm2(uv + vec2(0.4, 0.1), 13, 3);

    /* Broad dirt is only a value variation.  Gum is a few 3 cm stains. */
    float blob = dirtMask(uv + vec2(0.21, 0.53), 5.0, 3, 0.50, 0.35);
    vec3 wg = worley2(uv, 70.0, 1.0);
    float gum = (1.0 - smoothstep(0.0, 0.42, wg.x)) * step(0.965, wg.z);
    gum *= 0.65 + 0.35 * fbm2(uv, 36, 2);

    vec2 pc = vec2(6.0);
    float cr = pridge(pwarp(uv * pc, pc, 0.55, 3), pc, 3);
    float slabCrack = smoothstep(0.86, 0.95, cr) * step(0.68, hash12(cell + 3.0));

    h = -joint * 3.0 - chip * 2.0 - slabCrack * 1.6 - blob * 0.10 - gum * 0.35
        + (pores - 0.5) * 0.35 + (stain - 0.5) * 0.35;
    vec3 base = mix(s2l(vec3(0.46, 0.45, 0.42)), s2l(vec3(0.55, 0.53, 0.49)), cid);
    col = base * (0.94 + 0.12 * stain);
    col = mix(col, s2l(vec3(0.36, 0.35, 0.33)), joint * 0.65);
    col = mix(col, s2l(vec3(0.43, 0.42, 0.39)), chip * 0.35);
    col *= 1.0 - blob * 0.08;
    col = mix(col, s2l(vec3(0.12, 0.12, 0.13)), gum * 0.70);
    col = mix(col, col * 0.65, slabCrack * 0.50);
    col *= grime(uv, 0.32);
    col *= 0.96 + 0.08 * stain2;
    rough = mix(0.86, 0.68, joint);
    rough = mix(rough, 0.45, gum);
    rough = clamp(rough + (stain2 - 0.5) * 0.10, 0.05, 1.0);
    ao = clamp(1.0 - joint * 0.5 - chip * 0.20 - gum * 0.25 - slabCrack * 0.35, 0.0, 1.0);
}

/* 3 pavers — 0.4 m granite, sandy joints, moss --------------------------- */
void mat_3(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    vec2 p = uv * 6.0;
    vec2 cell = floor(p);
    vec2 f = fract(p);
    float cid = hash12(cell);
    vec2 d = min(f, 1.0 - f) * 0.4;
    float joint = 1.0 - smoothstep(0.004, 0.010, min(d.x, d.y));
    float mossN = fbm2(uv, 18, 3);
    float moss = joint * smoothstep(0.42, 0.72, mossN);
    float grain = fbm2(uv, 120, 3);
    float stain = fbm2(uv, 4, 4);
    float bevel = smoothstep(0.0, 0.05, min(f.x, 1.0 - f.x)) * smoothstep(0.0, 0.05, min(f.y, 1.0 - f.y));
    float sunk = step(0.88, hash12(cell + 5.0)) * smoothstep(0.35, 0.65, fbm2(uv, 24, 2));
    vec3 wl = worley2(uv, 34.0, 1.0);
    float leaf = (1.0 - smoothstep(0.0, 0.20, wl.x)) * step(0.82, wl.z);

    h = -joint * 2.5 - sunk * 3.0 + (grain - 0.5) * 0.4 + (cid - 0.5) * 0.6 + bevel * 0.3 - leaf * 0.4;
    vec3 base = mix(vec3(0.105, 0.103, 0.100), vec3(0.165, 0.160, 0.152), cid);
    base = mix(base, vec3(0.085, 0.090, 0.082), smoothstep(0.6, 0.9, fbm2(uv, 30, 2)) * 0.4);
    col = base * (0.85 + 0.30 * stain);
    col = mix(col, vec3(0.070, 0.068, 0.060), joint * 0.75);
    col = mix(col, vec3(0.045, 0.062, 0.028), moss * 0.85);
    col = mix(col, vec3(0.055, 0.052, 0.048), sunk * 0.6);
    col = mix(col, vec3(0.075, 0.060, 0.028), leaf * 0.7);
    col *= grime(uv, 0.40);
    rough = mix(0.82, 0.95, joint);
    rough = mix(rough, 0.90, moss);
    rough = mix(rough, 0.55, leaf * 0.5);
    rough = clamp(rough + (grain - 0.5) * 0.10, 0.05, 1.0);
    ao = clamp(1.0 - joint * 0.5 - moss * 0.3 - sunk * 0.4, 0.0, 1.0);
}

/* brick helper: running bond, recessed mortar ---------------------------- */
void brickPattern(vec2 uv, vec2 tile, vec2 brick, float mortar, float bond,
                  out float id, out float mort, out vec2 f, out vec2 cell){
    vec2 m = uv * tile;
    vec2 p = m / brick;
    float row = floor(p.y);
    p.x += mod(row, 2.0) * bond;
    cell = floor(p);
    f = fract(p);
    vec2 d = min(f, 1.0 - f) * brick;
    float dm = min(d.x, d.y);
    mort = 1.0 - smoothstep(mortar, mortar + 0.003, dm);
    id = hash12(cell);
}

/* 4 brick_red — 8 courses/m --------------------------------------------- */
void mat_4(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    float id; float mort; vec2 f; vec2 cell;
    brickPattern(uv, vec2(2.0), vec2(0.25, 0.125), 0.006, 0.5, id, mort, f, cell);
    float stain = fbm2(uv, 4, 4);
    float stain2 = fbm2(uv + vec2(0.2, 0.5), 11, 3);
    float grain = fbm2(uv, 90, 3);
    float tone = 0.5 + (hash12(cell + 17.0) - 0.5) * 0.55;
    float outlier = step(0.94, hash12(cell + 91.0));
    float hgt  = hash12(cell + 31.0);
    float spall = smoothstep(0.90, 0.97, hash12(cell + 71.0));
    vec2 eb = min(f, 1.0 - f);
    float bevel = smoothstep(0.0, 0.06, eb.x) * smoothstep(0.0, 0.06, eb.y);
    float runs = runMask(uv, 10.0, 3, 0.52, 0.35);

    h = -mort * 6.0 + bevel * 1.2 + (hgt - 0.5) * 1.5 + (grain - 0.5) * 0.5 - spall * 1.5;
    vec3 redA = s2l(vec3(0.502, 0.275, 0.220));  /* 128, 70, 56 */
    vec3 red = redA * mix(0.84, 1.16, tone);
    red = mix(red, s2l(vec3(0.32, 0.30, 0.27)), outlier * 0.65);
    col = red * (0.94 + 0.12 * stain);
    col = mix(col, s2l(vec3(0.50, 0.48, 0.44)), mort * 0.78);
    col = mix(col, s2l(vec3(0.40, 0.37, 0.33)), spall * 0.35);
    col *= 0.97 + 0.06 * stain2;
    col *= 1.0 - runs * 0.12;
    col *= grime(uv, 0.28);
    rough = mix(0.85, 0.95, mort);
    rough = clamp(rough + (grain - 0.5) * 0.10, 0.05, 1.0);
    ao = clamp(1.0 - mort * 0.45 - (1.0 - bevel) * 0.15 - spall * 0.20, 0.0, 1.0);
}

/* 5 brick_brown ---------------------------------------------------------- */
void mat_5(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    float id; float mort; vec2 f; vec2 cell;
    brickPattern(uv, vec2(2.0), vec2(0.25, 0.125), 0.006, 0.5, id, mort, f, cell);
    float stain = fbm2(uv, 4, 4);
    float stain2 = fbm2(uv + vec2(0.6, 0.2), 11, 3);
    float grain = fbm2(uv, 90, 3);
    float tone = 0.5 + (hash12(cell + 17.0) - 0.5) * 0.55;
    float outlier = step(0.94, hash12(cell + 91.0));
    float hgt  = hash12(cell + 31.0);
    float spall = smoothstep(0.90, 0.97, hash12(cell + 71.0));
    vec2 eb = min(f, 1.0 - f);
    float bevel = smoothstep(0.0, 0.06, eb.x) * smoothstep(0.0, 0.06, eb.y);
    float runs = runMask(uv, 10.0, 3, 0.52, 0.35);

    h = -mort * 6.0 + bevel * 1.2 + (hgt - 0.5) * 1.5 + (grain - 0.5) * 0.5 - spall * 1.5;
    vec3 brownA = s2l(vec3(0.439, 0.361, 0.290)); /* 112, 92, 74 */
    vec3 br = brownA * mix(0.84, 1.16, tone);
    br = mix(br, s2l(vec3(0.30, 0.28, 0.25)), outlier * 0.65);
    col = br * (0.94 + 0.12 * stain);
    col = mix(col, s2l(vec3(0.48, 0.46, 0.42)), mort * 0.78);
    col = mix(col, s2l(vec3(0.38, 0.35, 0.31)), spall * 0.35);
    col *= 0.97 + 0.06 * stain2;
    col *= 1.0 - runs * 0.12;
    col *= grime(uv, 0.28);
    rough = mix(0.85, 0.95, mort);
    rough = clamp(rough + (grain - 0.5) * 0.10, 0.05, 1.0);
    ao = clamp(1.0 - mort * 0.45 - (1.0 - bevel) * 0.15 - spall * 0.20, 0.0, 1.0);
}

/* 6 concrete — formwork seams, tie holes, pores, water stains ------------ */
void mat_6(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    float fy = fract(uv.y * 4.0);
    float dseam = min(fy, 1.0 - fy);
    float seam = 1.0 - smoothstep(0.002, 0.007, dseam);
    vec2 tp = uv * 4.0 + 0.5;
    vec2 tf = fract(tp) - 0.5;
    float td = length(tf);
    float tie = 1.0 - smoothstep(0.008, 0.016, td);
    float pores = fbm2(uv, 260, 2);
    vec3 poreW = worley2(uv, 180.0, 1.0);
    float pore = (1.0 - smoothstep(0.0, 0.10, poreW.x)) * step(0.5, poreW.z);
    float stain = fbm2(uv, 3, 4);
    float streak = fbm2v(uv, vec2(6.0, 2.0), 4);
    float stain2 = fbm2(uv + vec2(0.3, 0.7), 9, 3);
    float spall = raggedMask(uv, 7.0, 3, 0.70, 0.35, 110.0, 0.22);
    float runs = runMask(uv, 9.0, 3, 0.52, 0.35);

    h = -seam * 2.0 - tie * 1.5 - pore * 0.8 - spall * 0.65 + (pores - 0.5) * 0.30 + (stain - 0.5) * 0.25;
    vec3 base = s2l(vec3(0.50, 0.48, 0.44));
    col = base * (0.92 + 0.16 * stain);
    col = mix(col, s2l(vec3(0.40, 0.39, 0.36)), seam * 0.50);
    col = mix(col, s2l(vec3(0.34, 0.33, 0.31)), tie * 0.60);
    col = mix(col, s2l(vec3(0.46, 0.44, 0.40)), spall * 0.35);
    col *= 1.0 - smoothstep(0.50, 0.85, streak) * 0.10;
    col *= 0.97 + 0.06 * stain2;
    col *= 1.0 - runs * 0.12;
    col *= grime(uv, 0.28);
    rough = 0.88 + (pores - 0.5) * 0.08;
    rough = mix(rough, 0.74, tie);
    rough = mix(rough, 0.94, spall * 0.65);
    rough = clamp(rough, 0.05, 1.0);
    ao = clamp(1.0 - seam * 0.40 - tie * 0.40 - pore * 0.25 - spall * 0.18, 0.0, 1.0);
}

/* 7 concrete_panel — precast panels, 15 mm joints, streaks --------------- */
void mat_7(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    vec2 p = uv * 2.0;
    vec2 cell = floor(p);
    vec2 f = fract(p);
    float cid = hash12(cell);
    vec2 d = min(f, 1.0 - f) * 1.5;
    float joint = 1.0 - smoothstep(0.006, 0.014, min(d.x, d.y));
    float stain = fbm2(uv, 4, 4);
    float streak = fbm2v(uv, vec2(10.0, 2.0), 4);
    float pores = fbm2(uv, 220, 2);
    float chip = smoothstep(0.90, 1.00, fbm2(uv, 40, 3));
    float rust = runMask(uv, 12.0, 3, 0.54, 0.35) * smoothstep(0.40, 0.75, fbm2(uv, 6, 3));

    h = -joint * 5.0 + (pores - 0.5) * 0.30 + (cid - 0.5) * 0.55 - chip * 0.65;
    vec3 base = mix(s2l(vec3(0.52, 0.50, 0.46)), s2l(vec3(0.62, 0.60, 0.55)), cid);
    col = base * (0.94 + 0.12 * stain);
    col = mix(col, s2l(vec3(0.38, 0.37, 0.35)), joint * 0.65);
    col = mix(col, s2l(vec3(0.43, 0.25, 0.14)), rust * 0.25);
    col *= 1.0 - smoothstep(0.50, 0.85, streak) * 0.10;
    col *= grime(uv, 0.28);
    rough = 0.90 + (pores - 0.5) * 0.08;
    rough = clamp(rough, 0.05, 1.0);
    ao = clamp(1.0 - joint * 0.45 - chip * 0.18, 0.0, 1.0);
}

/* 8 plaster — painted, hairline cracks, flaked to brick/grey ------------- */
void mat_8(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    float stain = fbm2(uv, 3, 4);
    float stain2 = fbm2(uv + vec2(0.5, 0.2), 8, 3);
    float fine = fbm2(uv, 150, 2);
    float cr = ridge2(uv, 7, 4);
    float crack = smoothstep(0.82, 0.94, cr) * smoothstep(0.35, 0.70, fbm2(uv, 5, 3));

    /* Only about 8 percent flakes.  The body is quiet; the thin lifted
       edge carries the 10 mm lip and the grey/brick undercoat is below.   */
    vec2 fp = vec2(5.0);
    float flakeN = pfbm(pwarp(uv * fp, fp, 0.45, 3), fp, 4);
    float flakeFine = fbm2(uv, 130, 2);
    float flakeField = flakeN + (flakeFine - 0.5) * 0.055;
    float flake = smoothstep(0.665, 0.705, flakeField);
    float lipBand = 1.0 - smoothstep(0.0, 0.035, abs(flakeField - 0.685));
    float pEdge = lipBand * (1.0 - flake);
    float sLip = (1.0 - smoothstep(0.0, 0.060, abs(flakeField - 0.720))) * flake;
    float subGrain = fbm2(uv, 220, 2);
    vec3 wp = worley2(uv, 90.0, 1.0);
    float subPit = (1.0 - smoothstep(0.0, 0.22, wp.x)) * step(0.6, wp.z);
    float runs = runMask(uv, 9.0, 3, 0.52, 0.35);

    h = -crack * 0.55 - flake * 1.20 - sLip * 0.80 + pEdge * 10.0 - subPit * 0.25
        + (fine - 0.5) * 0.20 + (stain - 0.5) * 0.20;
    vec3 paint = s2l(vec3(0.659, 0.620, 0.549)); /* warm 168, 158, 140 */
    col = paint * (0.94 + 0.12 * stain);
    float underBrick = smoothstep(0.35, 0.70, fbm2(uv + vec2(0.2, 0.7), 3, 3));
    vec3 sub = mix(s2l(vec3(0.40, 0.38, 0.35)), s2l(vec3(0.43, 0.25, 0.20)), underBrick * 0.55);
    sub *= 0.85 + 0.30 * subGrain;
    sub = mix(sub, s2l(vec3(0.30, 0.28, 0.25)), subPit * 0.45);
    col = mix(col, sub, flake * 0.88);
    col = mix(col, paint * 1.10, pEdge * (1.0 - flake) * 0.75);
    col = mix(col, sub * 0.72, sLip * flake * 0.55);
    col = mix(col, col * 0.82, crack * 0.45);
    col *= 0.97 + 0.06 * stain2;
    col *= 1.0 - runs * 0.12;
    col *= grime(uv, 0.25);
    rough = mix(0.84, 0.94, flake);
    rough = mix(rough, 0.96, crack);
    rough = clamp(rough + (fine - 0.5) * 0.08, 0.05, 1.0);
    ao = clamp(1.0 - crack * 0.30 - flake * 0.12 - sLip * 0.25 - subPit * 0.20, 0.0, 1.0);
}

/* 9 stone — limestone ashlar 0.6 x 0.3, tooled edges --------------------- */
void mat_9(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    float id; float mort; vec2 f; vec2 cell;
    brickPattern(uv, vec2(2.4), vec2(0.6, 0.3), 0.008, 0.5, id, mort, f, cell);
    float stain = fbm2(uv, 4, 4);
    float grain = fbm2(uv, 80, 3);
    float veins = ridge2(uv, 20, 3);
    float tone = hash12(cell + 3.0);
    float hgt  = hash12(cell + 7.0);
    vec2 eb = min(f, 1.0 - f);
    float bevel = smoothstep(0.0, 0.08, eb.x) * smoothstep(0.0, 0.08, eb.y);
    float runs = runMask(uv, 8.0, 3, 0.52, 0.35);
    float moss = mort * smoothstep(0.55, 0.85, fbm2(uv, 14, 3));

    h = -mort * 5.0 + bevel * 1.5 + (hgt - 0.5) * 1.2 + (grain - 0.5) * 0.4;
    vec3 base = mix(s2l(vec3(0.588, 0.565, 0.518)), s2l(vec3(0.64, 0.61, 0.56)), tone);
    col = base * (0.94 + 0.12 * stain);
    col = mix(col, s2l(vec3(0.48, 0.46, 0.42)), mort * 0.70);
    col = mix(col, s2l(vec3(0.25, 0.32, 0.16)), moss * 0.45);
    col = mix(col, col * 0.88, smoothstep(0.60, 0.95, veins) * 0.20);
    col *= 1.0 - runs * 0.12;
    col *= grime(uv, 0.25);
    rough = mix(0.75, 0.90, mort);
    rough = clamp(rough + (grain - 0.5) * 0.10, 0.05, 1.0);
    ao = clamp(1.0 - mort * 0.40 - (1.0 - bevel) * 0.15, 0.0, 1.0);
}

/* 10 corrugated — 0.1 m period, rust at bottom and bolts ----------------- */
void mat_10(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    float period = 20.0;
    float ph = fract(uv.x * period);
    float prof = sin(ph * 6.28318530718);
    float ridge = prof * 0.5 + 0.5;
    vec2 bp = uv * vec2(4.0, 6.0);
    vec2 bf = fract(bp) - 0.5;
    float bd = length(bf * vec2(0.5, 0.333));
    float bolt = 1.0 - smoothstep(0.012, 0.030, bd);

    /* Rust is carried by long vertical runs, with a soft 35 percent cover. */
    float rustN = fbm2v(uv, vec2(7.0, 3.0), 4);
    float rustRun = runMask(uv, 12.0, 3, 0.48, 0.35);
    float rustFine = fbm2(uv, 90, 2);
    float rustField = rustN * 0.35 + rustRun * 0.65 + (rustFine - 0.5) * 0.08;
    float rust = smoothstep(0.50, 0.85, rustField);
    rust = clamp(rust * 0.85 + bolt * 0.25 * smoothstep(0.35, 0.70, rustRun), 0.0, 1.0);
    float streak = fbm2v(uv, vec2(14.0, 2.0), 4);
    float stain = fbm2(uv, 3, 4);
    h = prof * 1.5 - bolt * 1.0 - rust * 0.40 + (rustN - 0.5) * 0.20;
    vec3 paint = s2l(vec3(0.43, 0.47, 0.42));
    col = paint * (0.92 + 0.16 * stain);
    col = mix(col, s2l(vec3(0.43, 0.25, 0.14)), rust * 0.80);
    col = mix(col, s2l(vec3(0.40, 0.40, 0.42)), bolt * 0.50);
    col *= 1.0 - smoothstep(0.50, 0.85, streak) * 0.10;
    col *= grime(uv, 0.28);
    rough = mix(0.55, 0.90, rust);
    rough = mix(rough, 0.40, bolt);
    rough = clamp(rough + (stain - 0.5) * 0.08, 0.05, 1.0);
    ao = clamp(1.0 - rust * 0.25 - bolt * 0.25 - (1.0 - ridge) * 0.10, 0.0, 1.0);
}

/* 11 metal_paint — painted steel, scratches, chips with rust halo -------- */
void mat_11(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    float stain = fbm2(uv, 4, 4);
    float fine = fbm2(uv, 120, 2);
    float scr = smoothstep(0.68, 0.82, fbm2v(uv, vec2(5.0, 50.0), 3));
    scr *= smoothstep(0.40, 0.75, fbm2(uv, 18, 3));

    /* Damage is sparse and local to panel edges, scratches and chip rims. */
    float halo;
    float chip = paintChipField(uv, halo);
    float haloBelow;
    float chipBelow = paintChipField(uv + vec2(0.0, 0.035), haloBelow);
    float bleed = chipBelow * (1.0 - chip) * smoothstep(0.35, 0.70, runMask(uv, 18.0, 3, 0.42, 0.35));
    float runs = runMask(uv, 8.0, 3, 0.52, 0.35);
    vec2 ed = min(uv, 1.0 - uv);
    float edge = 1.0 - smoothstep(0.0, 0.055, min(ed.x, ed.y));
    float edgeNoise = fbm2(uv, 24, 3);
    float edgeRust = edge * smoothstep(0.35, 0.70, edgeNoise) * 0.22;
    float rust = clamp(halo * 0.75 + chip * 0.55 + bleed * 0.30 + edgeRust + scr * 0.10, 0.0, 1.0);

    h = -chip * 0.55 - halo * 0.18 - bleed * 0.12 + (fine - 0.5) * 0.12 - scr * 0.12;
    vec3 paint = s2l(vec3(0.43, 0.48, 0.44));
    col = paint * (0.94 + 0.12 * stain);
    col = mix(col, s2l(vec3(0.65, 0.66, 0.64)), scr * 0.25);
    col = mix(col, s2l(vec3(0.43, 0.25, 0.14)), halo * 0.65);
    col = mix(col, s2l(vec3(0.30, 0.17, 0.10)), chip * 0.55);
    col = mix(col, s2l(vec3(0.38, 0.22, 0.12)), bleed * 0.35);
    col = mix(col, s2l(vec3(0.40, 0.23, 0.13)), edgeRust * 0.55);
    col *= 1.0 - runs * 0.10;
    col *= grime(uv, 0.25);
    rough = mix(0.50, 0.86, halo);
    rough = mix(rough, 0.80, chip);
    rough = mix(rough, 0.34, scr);
    rough = clamp(rough + (fine - 0.5) * 0.08, 0.05, 1.0);
    ao = clamp(1.0 - chip * 0.30 - halo * 0.10 - bleed * 0.10, 0.0, 1.0);
}

/* 12 steel — brushed bare steel, smudges --------------------------------- */
void mat_12(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    float brush = fbm2v(uv, vec2(2.0, 300.0), 3);
    float smudge = fbm2(uv, 5, 4);
    float stain = fbm2(uv + vec2(0.2, 0.8), 12, 3);
    float scr = 1.0 - smoothstep(0.0, 0.010, abs(fbm2v(uv, vec2(6.0, 40.0), 3) - 0.5));
    float runs = runMask(uv, 10.0, 2, 0.52, 0.16);

    h = (brush - 0.5) * 0.15 - scr * 0.10;
    vec3 base = vec3(0.300, 0.298, 0.292);
    col = base * (0.85 + 0.30 * smudge);
    col = mix(col, vec3(0.180, 0.178, 0.172), smoothstep(0.5, 0.8, stain) * 0.50);
    col = mix(col, vec3(0.400, 0.398, 0.390), scr * 0.40);
    col *= 1.0 - runs * 0.25;
    col *= grime(uv, 0.30);
    rough = mix(0.35, 0.55, smudge);
    rough = clamp(rough + (brush - 0.5) * 0.15, 0.05, 1.0);
    ao = 1.0;
}

/* 13 roof_tar — tar and gravel ------------------------------------------- */
void mat_13(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    vec2 sp = uv * vec2(2.0, 3.0);
    float row = floor(sp.y);
    vec2 fp = vec2(sp.x + mod(row, 2.0) * 0.5, sp.y);
    vec2 cell = floor(fp);
    vec2 f = fract(fp);
    float cid = hash12(cell);
    vec2 d = min(f, 1.0 - f);
    float hseam = 1.0 - smoothstep(0.004, 0.012, d.y);
    float vseam = 1.0 - smoothstep(0.004, 0.012, d.x);
    float seam = max(hseam, vseam * 0.7);
    float lip = smoothstep(0.0, 0.05, f.y) * (1.0 - smoothstep(0.05, 0.16, f.y));
    vec3 w = worleyW(uv, 170.0, 1.0, 0.30, 2);
    float gravel = smoothstep(0.02, 0.24, w.y - w.x);
    float gid = w.z;
    float grit = fbm2(uv, 300, 2);
    float puddle = dirtMask(uv, 4.0, 3, 0.58, 0.35);
    float stain = fbm2(uv, 3, 4);
    vec3 wc = worley2(uv, 7.0, 1.0);
    float crack = 1.0 - smoothstep(0.0, 0.060, wc.y - wc.x);
    crack *= smoothstep(0.40, 0.75, fbm2(uv, 3, 3));

    h = gravel * 0.85 + lip * 0.70 - seam * 2.0 - crack * 1.0 + (stain - 0.5) * 0.25;
    vec3 base = s2l(vec3(0.235, 0.235, 0.245));
    col = mix(base, s2l(vec3(0.36, 0.35, 0.34)), gravel * 0.70);
    col = mix(col, s2l(vec3(0.43, 0.41, 0.38)), gid * 0.20 * gravel);
    col *= 0.92 + 0.16 * stain;
    col = mix(col, col * 0.62, seam * 0.60);
    col = mix(col, col * 0.70, crack * 0.45);
    col = mix(col, col * 0.72, puddle * 0.35);
    col *= grime(uv, 0.28);
    rough = mix(0.66, 0.84, gravel);
    rough = mix(rough, 0.42, crack * 0.60);
    rough = mix(rough, 0.12, puddle * 0.70);
    rough = clamp(rough, 0.05, 1.0);
    ao = clamp(1.0 - seam * 0.35 - crack * 0.30 - (1.0 - gravel) * 0.10, 0.0, 1.0);
}

/* 14 floor_vinyl — 0.3 m commercial tiles, two creams -------------------- */
void mat_14(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    vec2 p = uv * 8.0;
    vec2 cell = floor(p);
    vec2 f = fract(p);
    float cid = hash12(cell);
    vec2 d = min(f, 1.0 - f) * 0.3;
    float joint = 1.0 - smoothstep(0.002, 0.006, min(d.x, d.y));
    float tone = step(0.5, cid);
    float stain = fbm2(uv, 5, 4);
    float scuff = fbm2(uv, 30, 3);
    float dirt = fbm2(uv, 3, 4);
    float cd = length(abs(f - 0.5) * 2.0);
    float miss = smoothstep(1.15, 1.35, cd + (fbm2(uv, 40, 2) - 0.5) * 0.4) * step(0.85, hash12(cell + 5.0));
    float wear = dirtMask(uv, 6.0, 3, 0.50, 0.35);
    float spill = raggedMask(uv, 9.0, 3, 0.66, 0.35, 80.0, 0.22);

    h = -joint * 1.0 - miss * 1.5 + (scuff - 0.5) * 0.12;
    vec3 cream1 = vec3(0.340, 0.328, 0.292);
    vec3 cream2 = vec3(0.285, 0.272, 0.245);
    col = mix(cream1, cream2, tone);
    col *= 0.94 + 0.12 * stain;
    col = mix(col, s2l(vec3(0.48, 0.46, 0.42)), joint * 0.50);
    col = mix(col, s2l(vec3(0.34, 0.32, 0.29)), miss * 0.55);
    col = mix(col, col * 0.86, smoothstep(0.50, 0.85, scuff) * 0.12);
    col = mix(col, col * 0.88, wear * 0.18);
    col = mix(col, s2l(vec3(0.30, 0.28, 0.25)), spill * 0.22);
    col *= 0.94 + 0.12 * dirt;
    rough = mix(0.45, 0.70, joint);
    rough = mix(rough, 0.80, miss);
    rough = mix(rough, 0.38, spill * 0.60);
    rough = clamp(rough + (scuff - 0.5) * 0.10, 0.05, 1.0);
    ao = clamp(1.0 - joint * 0.30 - miss * 0.35, 0.0, 1.0);
}

/* 15 floor_lino — speckled hospital linoleum ----------------------------- */
void mat_15(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    vec3 w = worley2(uv, 220.0, 1.0);
    float speck = smoothstep(0.0, 0.25, w.x) * step(0.55, w.z);
    float stain = fbm2(uv, 4, 4);
    float scuff = fbm2v(uv, vec2(3.0, 20.0), 3);
    float fine = fbm2(uv, 150, 2);
    float wear = dirtMask(uv + vec2(0.4, 0.2), 3.0, 3, 0.50, 0.35);
    float stain2 = raggedMask(uv, 7.0, 3, 0.64, 0.35, 60.0, 0.22);

    h = (fine - 0.5) * 0.10 - speck * 0.06;
    vec3 base = s2l(vec3(0.66, 0.68, 0.64));
    col = base * (0.94 + 0.12 * stain);
    col = mix(col, s2l(vec3(0.40, 0.44, 0.39)), speck * 0.40);
    col = mix(col, col * 0.88, smoothstep(0.50, 0.85, scuff) * 0.15);
    col = mix(col, col * 0.90, wear * 0.15);
    col = mix(col, s2l(vec3(0.38, 0.36, 0.32)), stain2 * 0.20);
    col *= grime(uv, 0.25);
    rough = mix(0.42, 0.58, stain);
    rough = mix(rough, 0.34, stain2 * 0.50);
    rough = clamp(rough + (scuff - 0.5) * 0.12, 0.05, 1.0);
    ao = 1.0 - speck * 0.12;
}

/* 16 wall_tile — glazed ceramic 0.15 m, dirty grout ---------------------- */
void mat_16(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    vec2 p = uv * 8.0;
    vec2 cell = floor(p);
    vec2 f = fract(p);
    float cid = hash12(cell);
    vec2 d = min(f, 1.0 - f) * 0.15;
    float grout = 1.0 - smoothstep(0.002, 0.006, min(d.x, d.y));
    float stain = fbm2(uv, 5, 4);
    float grimeN = fbm2(uv, 12, 3);
    float cr = ridge2(uv, 16, 3);
    float crack = smoothstep(0.84, 0.95, cr) * step(0.80, hash12(cell + 9.0));
    vec2 eb = min(f, 1.0 - f);
    float bevel = smoothstep(0.0, 0.10, eb.x) * smoothstep(0.0, 0.10, eb.y);
    float miss = step(0.94, hash12(cell + 21.0)) * smoothstep(0.35, 0.70, fbm2(uv, 30, 2));
    float runs = runMask(uv, 10.0, 3, 0.52, 0.35);

    h = -grout * 1.5 + bevel * 0.65 - crack * 0.35 - miss * 1.5 + (cid - 0.5) * 0.12;
    vec3 base = mix(s2l(vec3(0.78, 0.80, 0.78)), s2l(vec3(0.88, 0.89, 0.86)), cid);
    col = base * (0.96 + 0.08 * stain);
    col = mix(col, s2l(vec3(0.55, 0.54, 0.50)), grout * 0.55);
    col = mix(col, s2l(vec3(0.34, 0.32, 0.29)), miss * 0.50);
    col = mix(col, col * 0.78, crack * 0.40);
    col *= 1.0 - smoothstep(0.45, 0.80, grimeN) * 0.08;
    col *= 1.0 - runs * 0.10;
    col *= grime(uv, 0.22);
    rough = mix(0.12, 0.78, grout);
    rough = mix(rough, 0.48, crack);
    rough = mix(rough, 0.88, miss);
    rough = clamp(rough + (grimeN - 0.5) * 0.06, 0.05, 1.0);
    ao = clamp(1.0 - grout * 0.40 - crack * 0.20 - miss * 0.35, 0.0, 1.0);
}

/* 17 ceiling_tile — 0.6 m mineral fibre in a metal grid ------------------ */
void mat_17(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    vec2 p = uv * 4.0;
    vec2 cell = floor(p);
    vec2 f = fract(p);
    float cid = hash12(cell);
    vec2 d = min(f, 1.0 - f) * 0.6;
    float grid = 1.0 - smoothstep(0.006, 0.014, min(d.x, d.y));
    vec3 w = worley2(uv, 160.0, 1.0);
    float pin = (1.0 - smoothstep(0.0, 0.12, w.x)) * step(0.6, w.z);
    float stain = fbm2(uv, 3, 4);
    float water = dirtMask(uv + vec2(0.3, 0.1), 6.0, 3, 0.58, 0.35);
    float fibre = fbm2(uv, 90, 2);
    float sag = raggedMask(uv, 5.0, 3, 0.66, 0.35, 50.0, 0.22);

    /* A few jittered rings, not a full-sheet brown noise stain. */
    vec3 ww = worley2(uv, 5.0, 1.0);
    float ring = 1.0 - smoothstep(0.0, 0.045, abs(ww.x - 0.34));
    ring *= step(0.86, ww.z);
    ring *= smoothstep(0.25, 0.65, fbm2(uv, 9, 3));

    h = -grid * 2.5 - pin * 0.35 - sag * 0.80 - ring * 0.10 + (fibre - 0.5) * 0.20 + (cid - 0.5) * 0.18;
    vec3 base = s2l(vec3(0.86, 0.85, 0.80));
    col = base * (0.96 + 0.08 * stain);
    col = mix(col, s2l(vec3(0.48, 0.49, 0.50)), grid * 0.55);
    col = mix(col, s2l(vec3(0.48, 0.32, 0.18)), water * 0.10);
    col = mix(col, s2l(vec3(0.48, 0.32, 0.18)), ring * 0.28);
    col = mix(col, s2l(vec3(0.46, 0.44, 0.40)), pin * 0.30);
    col = mix(col, col * 0.88, sag * 0.15);
    col *= grime(uv, 0.22);
    rough = mix(0.84, 0.46, grid);
    rough = mix(rough, 0.62, water * 0.50);
    rough = clamp(rough + (fibre - 0.5) * 0.08, 0.05, 1.0);
    ao = clamp(1.0 - grid * 0.35 - pin * 0.25 - water * 0.08 - ring * 0.10 - sag * 0.15, 0.0, 1.0);
}

/* 18 wood_planks — 0.2 m boards along V, grain, nails, gaps -------------- */
void mat_18(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    vec2 p = uv * vec2(10.0, 1.0);
    vec2 cell = floor(p);
    vec2 f = fract(p);
    float cid = hash12(cell);
    float gap = 1.0 - smoothstep(0.0, 0.02, min(f.x, 1.0 - f.x));
    float grain = fbm2v(uv, vec2(60.0, 3.0), 4);
    float rings = sin((uv.y * 40.0 + fbm2v(uv, vec2(8.0, 2.0), 3) * 6.0) * 6.28318530718) * 0.5 + 0.5;
    float knots = worley2v(uv, vec2(12.0, 36.0), 1.0).x;
    float knot = 1.0 - smoothstep(0.0, 0.18, knots);
    float stain = fbm2(uv, 4, 4);
    float weather = fbm2(uv, 8, 3);
    vec2 np = uv * vec2(10.0, 6.0);
    vec2 nf = fract(np) - 0.5;
    float nail = 1.0 - smoothstep(0.02, 0.05, length(nf));
    float rot = raggedMask(uv, 8.0, 3, 0.66, 0.35, 70.0, 0.22);

    h = -gap * 2.0 + (grain - 0.5) * 0.45 + rings * 0.22 - knot * 0.55 - nail * 0.40 - rot * 0.50;
    vec3 base = mix(s2l(vec3(0.34, 0.25, 0.17)), s2l(vec3(0.48, 0.36, 0.24)), cid);
    col = base * (0.92 + 0.16 * stain);
    col = mix(col, col * 0.72, smoothstep(0.40, 0.80, grain) * 0.25);
    col = mix(col, s2l(vec3(0.20, 0.19, 0.17)), gap * 0.50);
    col = mix(col, s2l(vec3(0.28, 0.28, 0.30)), nail * 0.60);
    col = mix(col, s2l(vec3(0.62, 0.59, 0.53)), smoothstep(0.55, 0.90, weather) * 0.15);
    col = mix(col, col * 0.78, rot * 0.25);
    col *= grime(uv, 0.25);
    rough = mix(0.75, 0.90, gap);
    rough = mix(rough, 0.94, rot * 0.65);
    rough = clamp(rough + (grain - 0.5) * 0.10, 0.05, 1.0);
    ao = clamp(1.0 - gap * 0.45 - knot * 0.20 - nail * 0.30 - rot * 0.15, 0.0, 1.0);
}

/* 19 plywood ------------------------------------------------------------- */
void mat_19(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    float grain = fbm2v(uv, vec2(40.0, 3.0), 4);
    float rings = sin((uv.x * 30.0 + fbm2v(uv, vec2(4.0, 2.0), 3) * 8.0) * 6.28318530718) * 0.5 + 0.5;
    float stain = fbm2(uv, 4, 4);
    float plyPatch = fbm2(uv, 6, 3);
    float seam = 1.0 - smoothstep(0.0, 0.004, abs(uv.x - 0.5));
    float stain2 = fbm2(uv + vec2(0.4, 0.2), 10, 3);
    float water = raggedMask(uv, 6.0, 3, 0.64, 0.35, 60.0, 0.22);

    h = (grain - 0.5) * 0.40 + rings * 0.18 - seam * 0.80 + (stain - 0.5) * 0.18 - water * 0.30;
    vec3 base = s2l(vec3(0.50, 0.39, 0.27));
    col = base * (0.92 + 0.16 * stain);
    col = mix(col, col * 0.76, smoothstep(0.40, 0.80, grain) * 0.20);
    col = mix(col, s2l(vec3(0.30, 0.24, 0.17)), seam * 0.40);
    col = mix(col, s2l(vec3(0.62, 0.55, 0.43)), smoothstep(0.55, 0.90, plyPatch) * 0.12);
    col = mix(col, col * 0.82, water * 0.18);
    col *= 0.94 + 0.12 * stain2;
    col *= grime(uv, 0.25);
    rough = 0.70 + (grain - 0.5) * 0.14;
    rough = mix(rough, 0.84, water * 0.65);
    rough = clamp(rough, 0.05, 1.0);
    ao = 1.0 - seam * 0.35;
}

/* 20 rubble — broken concrete, dust, brick bits -------------------------- */
void mat_20(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    vec3 wb = worleyW(uv, 7.0, 1.0, 0.65, 3);
    float bigD = wb.x + (fbm2(uv, 40.0, 3) - 0.5) * 0.25;
    float big = smoothstep(0.0, 0.35, bigD);
    float bigId = wb.z;
    vec3 ws = worleyW(uv, 26.0, 1.0, 0.60, 2);
    float smallD = ws.x + (fbm2(uv, 120.0, 2) - 0.5) * 0.20;
    float small = smoothstep(0.0, 0.30, smallD);
    float smallId = ws.z;
    float dust = fbm2(uv, 8, 4);
    float fine = fbm2(uv, 120, 2);
    vec3 wbr = worley2(uv, 40.0, 1.0);
    float brick = smoothstep(0.0, 0.24, wbr.y - wbr.x) * step(0.80, wbr.z);

    float chunk = max(big, small * 0.85);
    h = big * 5.0 + small * 2.5 + (fine - 0.5) * 0.60 - (1.0 - chunk) * 1.0;
    vec3 conc = mix(s2l(vec3(0.48, 0.46, 0.42)), s2l(vec3(0.62, 0.59, 0.54)), bigId);
    conc = mix(conc, s2l(vec3(0.42, 0.40, 0.37)), smallId * 0.35);
    col = conc * (0.92 + 0.16 * dust);
    col = mix(col, s2l(vec3(0.34, 0.33, 0.31)), (1.0 - chunk) * 0.20);
    col = mix(col, s2l(vec3(0.45, 0.25, 0.20)), brick * 0.55);
    col = mix(col, s2l(vec3(0.60, 0.57, 0.51)), smoothstep(0.55, 0.90, dust) * 0.15);
    col *= grime(uv, 0.25);
    rough = mix(0.92, 0.84, chunk);
    rough = clamp(rough + (fine - 0.5) * 0.08, 0.05, 1.0);
    ao = clamp(1.0 - (1.0 - chunk) * 0.30 - brick * 0.15, 0.0, 1.0);
}

/* 21 soil — wet mud, leaves, grass --------------------------------------- */
void mat_21(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    float mud = fbm2(uv, 6, 4);
    float clod = worleyW(uv, 30.0, 1.0, 0.50, 3).x;
    float clodM = 1.0 - smoothstep(0.0, 0.35, clod);
    vec3 wl = worley2(uv, 50.0, 1.0);
    float leaf = smoothstep(0.0, 0.24, wl.y - wl.x) * step(0.75, wl.z);
    vec3 wg = worley2(uv, 90.0, 1.0);
    float grass = (1.0 - smoothstep(0.0, 0.18, wg.x)) * step(0.85, wg.z);
    float wet = fbm2(uv, 3, 3);
    float puddle = dirtMask(uv, 4.0, 3, 0.58, 0.35);
    float dirt = dirtMask(uv + vec2(0.3, 0.7), 6.0, 3, 0.50, 0.35);

    h = clodM * 1.6 + (mud - 0.5) * 0.60 - leaf * 0.35 - grass * 0.20 - puddle * 0.80;
    vec3 base = s2l(vec3(0.329, 0.275, 0.204)); /* 84, 70, 52 */
    base *= mix(0.88, 1.12, mud);
    col = base * (0.94 + 0.12 * wet);
    col = mix(col, s2l(vec3(0.38, 0.28, 0.12)), leaf * 0.45);
    col = mix(col, s2l(vec3(0.20, 0.30, 0.12)), grass * 0.45);
    col = mix(col, col * 0.82, smoothstep(0.45, 0.80, wet) * 0.12);
    col = mix(col, s2l(vec3(0.12, 0.13, 0.14)), puddle * 0.30);
    col *= 1.0 - dirt * 0.10;
    col *= grime(uv, 0.20);
    rough = mix(0.85, 0.48, smoothstep(0.45, 0.80, wet));
    rough = mix(rough, 0.12, puddle * 0.70);
    rough = clamp(rough, 0.05, 1.0);
    ao = clamp(1.0 - (1.0 - clodM) * 0.20 - leaf * 0.12 - puddle * 0.18, 0.0, 1.0);
}

/* 22 drywall — painted interior, scuffs, holes --------------------------- */
void mat_22(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    float stain = fbm2(uv, 3, 4);
    float fine = fbm2(uv, 100, 2);
    float scuff = fbm2v(uv, vec2(4.0, 12.0), 3);
    vec3 w = worley2(uv, 10.0, 1.0);
    float hole = (1.0 - smoothstep(0.0, 0.14, w.x)) * step(0.88, w.z);
    float crack = smoothstep(0.84, 0.95, ridge2(uv, 8, 3));
    float runs = runMask(uv, 9.0, 3, 0.52, 0.35);
    float damp = raggedMask(uv, 5.0, 3, 0.64, 0.35, 50.0, 0.22);

    h = -hole * 1.5 - crack * 0.25 + (fine - 0.5) * 0.14 + (stain - 0.5) * 0.16 - damp * 0.25;
    vec3 base = s2l(vec3(0.72, 0.70, 0.64));
    col = base * (0.94 + 0.12 * stain);
    col = mix(col, s2l(vec3(0.32, 0.30, 0.27)), hole * 0.60);
    col = mix(col, col * 0.86, smoothstep(0.50, 0.85, scuff) * 0.12);
    col = mix(col, col * 0.86, crack * 0.20);
    col = mix(col, s2l(vec3(0.40, 0.35, 0.28)), damp * 0.18);
    col *= 1.0 - runs * 0.10;
    col *= grime(uv, 0.22);
    rough = mix(0.82, 0.90, scuff);
    rough = mix(rough, 0.94, damp * 0.65);
    rough = clamp(rough + (fine - 0.5) * 0.08, 0.05, 1.0);
    ao = clamp(1.0 - hole * 0.40 - crack * 0.18 - damp * 0.10, 0.0, 1.0);
}

/* 23 fabric — canvas tarp weave, folds, stains --------------------------- */
void mat_23(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    float weave = sin(uv.x * 6.28318530718 * 64.0) * sin(uv.y * 6.28318530718 * 64.0);
    float fold = fbm2(uv, 3, 4);
    float fold2 = fbm2(uv + vec2(0.3, 0.7), 6, 3);
    float stain = fbm2(uv, 5, 4);
    float thread = fbm2(uv, 200, 2);
    float mildew = raggedMask(uv, 6.0, 3, 0.64, 0.35, 70.0, 0.22);

    h = weave * 0.12 + (fold - 0.5) * 1.0 + (thread - 0.5) * 0.14 - mildew * 0.18;
    vec3 base = s2l(vec3(0.30, 0.32, 0.25));
    col = base * (0.92 + 0.16 * stain);
    col = mix(col, col * 0.82, smoothstep(0.45, 0.80, fold2) * 0.15);
    col = mix(col, col * 0.85, smoothstep(0.45, 0.80, stain) * 0.15);
    col = mix(col, s2l(vec3(0.28, 0.32, 0.20)), mildew * 0.25);
    col *= grime(uv, 0.25);
    rough = 0.90 + (thread - 0.5) * 0.08;
    rough = clamp(rough, 0.05, 1.0);
    ao = clamp(0.92 + weave * 0.08 - smoothstep(0.45, 0.80, fold2) * 0.10 - mildew * 0.10, 0.0, 1.0);
}
`;

/* ------------------------------------------- GLSL character detail mats -- */
/* dmat_X(uv, out h mm, out tint) — tint 1.0 = neutral albedo multiplier.   */
const DETAIL_GLSL = /* glsl */`
void dmat_0(vec2 uv, out float h, out float tint){
    float pores = worley2(uv, 60.0, 1.0).x;
    float pore = 1.0 - smoothstep(0.0, 0.25, pores);
    float wrinkle = ridge2(uv, 8, 3);
    float wr = smoothstep(0.70, 0.90, wrinkle) * 0.5;
    float fine = fbm2(uv, 120, 2);
    h = -pore * 0.05 - wr * 0.08 + (fine - 0.5) * 0.02;
    tint = 1.0 - pore * 0.15 - wr * 0.10 + (fine - 0.5) * 0.06;
}
void dmat_1(vec2 uv, out float h, out float tint){
    float veins = ridge2(uv, 10, 4);
    float vein = smoothstep(0.75, 0.92, veins);
    vec3 w = worley2(uv, 20.0, 1.0);
    float blister = (1.0 - smoothstep(0.0, 0.30, w.x)) * step(0.70, w.z);
    float slough = smoothstep(0.60, 0.80, fbm2(uv, 6, 3));
    float fine = fbm2(uv, 80, 2);
    h = vein * 0.15 + blister * 0.30 - slough * 0.20 + (fine - 0.5) * 0.05;
    tint = 1.0 - vein * 0.20 + blister * 0.10 - slough * 0.25 + (fine - 0.5) * 0.10;
}
void dmat_2(vec2 uv, out float h, out float tint){
    float fibre = fbm2v(uv, vec2(40.0, 4.0), 4);
    float strand = sin((uv.x * 30.0 + fbm2v(uv, vec2(6.0, 2.0), 3) * 4.0) * 6.28318530718) * 0.5 + 0.5;
    vec3 w = worley2(uv, 25.0, 1.0);
    float lump = 1.0 - smoothstep(0.0, 0.40, w.x);
    h = (fibre - 0.5) * 0.30 + strand * 0.10 + lump * 0.20;
    tint = 1.0 + (fibre - 0.5) * 0.30 - lump * 0.10;
}
void dmat_3(vec2 uv, out float h, out float tint){
    float wx = sin(uv.x * 6.28318530718 * 60.0);
    float wy = sin(uv.y * 6.28318530718 * 60.0);
    float weave = max(wx, wy) * 0.5 + 0.5;
    float thick = max(sin(uv.x * 6.28318530718 * 6.0), sin(uv.y * 6.28318530718 * 6.0));
    thick = smoothstep(0.70, 1.00, thick);
    h = weave * 0.03 + thick * 0.05;
    tint = 1.0 + weave * 0.05 + thick * 0.08;
}
void dmat_4(vec2 uv, out float h, out float tint){ dmat_3(uv, h, tint); }
void dmat_5(vec2 uv, out float h, out float tint){
    float bx = sin(uv.x * 6.28318530718 * 40.0);
    float by = sin(uv.y * 6.28318530718 * 40.0);
    float weave = max(abs(bx), abs(by));
    h = weave * 0.05;
    tint = 1.0 + weave * 0.10;
}
void dmat_6(vec2 uv, out float h, out float tint){
    float diag = sin((uv.x + uv.y) * 6.28318530718 * 40.0);
    float weave = sin(uv.x * 6.28318530718 * 80.0) * sin(uv.y * 6.28318530718 * 80.0);
    h = diag * 0.03 + weave * 0.01;
    tint = 1.0 + diag * 0.08 + weave * 0.04;
}
void dmat_7(vec2 uv, out float h, out float tint){
    vec2 p = uv * 20.0;
    vec2 f = fract(p);
    float vshape = abs(f.x - 0.5) * 2.0;
    float d = abs(f.y - (1.0 - vshape));
    float stitch = 1.0 - smoothstep(0.0, 0.25, d);
    float loop = sin(f.x * 3.14159265359) * sin(f.y * 3.14159265359);
    h = stitch * 0.08 + loop * 0.03;
    tint = 1.0 + stitch * 0.10;
}
void dmat_8(vec2 uv, out float h, out float tint){
    vec3 w = worley2(uv, 40.0, 1.0);
    float cell = 1.0 - smoothstep(0.0, 0.30, w.y - w.x);
    float crease = ridge2(uv, 6, 3);
    float cr = smoothstep(0.70, 0.90, crease);
    float fine = fbm2(uv, 100, 2);
    h = -cell * 0.05 - cr * 0.08 + (fine - 0.5) * 0.02;
    tint = 1.0 - cell * 0.10 - cr * 0.12 + (fine - 0.5) * 0.05;
}
void dmat_9(vec2 uv, out float h, out float tint){
    vec3 w = worley2(uv, 50.0, 1.0);
    float stipple = 1.0 - smoothstep(0.0, 0.30, w.x);
    float fine = fbm2(uv, 120, 2);
    h = stipple * 0.06 + (fine - 0.5) * 0.02;
    tint = 1.0 + stipple * 0.05;
}
void dmat_10(vec2 uv, out float h, out float tint){
    vec3 w = worley2(uv, 40.0, 1.0);
    float stipple = 1.0 - smoothstep(0.0, 0.35, w.x);
    h = stipple * 0.04;
    tint = 1.0 + stipple * 0.06;
}
void dmat_11(vec2 uv, out float h, out float tint){
    float mach = fbm2v(uv, vec2(2.0, 200.0), 3);
    float scr = 1.0 - smoothstep(0.0, 0.010, abs(fbm2v(uv, vec2(5.0, 40.0), 3) - 0.5));
    h = (mach - 0.5) * 0.02 - scr * 0.02;
    tint = 1.0 + (mach - 0.5) * 0.05 + scr * 0.10;
}
void dmat_12(vec2 uv, out float h, out float tint){
    float peel = fbm2(uv, 30.0, 3);
    float scr = 1.0 - smoothstep(0.0, 0.008, abs(fbm2v(uv, vec2(4.0, 30.0), 3) - 0.5));
    vec3 w = worley2(uv, 60.0, 1.0);
    float dust = (1.0 - smoothstep(0.0, 0.20, w.x)) * step(0.80, w.z);
    h = (peel - 0.5) * 0.05 - scr * 0.02 + dust * 0.03;
    tint = 1.0 + (peel - 0.5) * 0.04 + dust * 0.10;
}
void dmat_13(vec2 uv, out float h, out float tint){
    vec3 w = worleyW(uv, 20.0, 1.0, 0.50, 3);
    float pit = 1.0 - smoothstep(0.0, 0.25, w.x);
    float flake = smoothstep(0.60, 0.80, w.z) * (1.0 - smoothstep(0.0, 0.20, w.y - w.x));
    float fine = fbm2(uv, 80, 2);
    h = -pit * 0.15 + flake * 0.10 + (fine - 0.5) * 0.05;
    tint = 1.0 - pit * 0.20 + flake * 0.15 + (fine - 0.5) * 0.10;
}
void dmat_14(vec2 uv, out float h, out float tint){
    float smear = fbm2v(uv, vec2(3.0, 12.0), 4);
    float fine = fbm2(uv, 60, 2);
    h = (smear - 0.5) * 0.01 + (fine - 0.5) * 0.005;
    tint = 1.0 + (smear - 0.5) * 0.03;
}
void dmat_15(vec2 uv, out float h, out float tint){
    float strand = sin((uv.x * 40.0 + fbm2v(uv, vec2(4.0, 2.0), 3) * 3.0) * 6.28318530718) * 0.5 + 0.5;
    float fine = fbm2v(uv, vec2(100.0, 4.0), 2);
    h = strand * 0.03 + (fine - 0.5) * 0.01;
    tint = 1.0 + strand * 0.15 + (fine - 0.5) * 0.10;
}
void dmat_16(vec2 uv, out float h, out float tint){
    vec3 w = worley2(uv, 50.0, 1.0);
    float pore = 1.0 - smoothstep(0.0, 0.25, w.x);
    float fine = fbm2(uv, 100, 2);
    h = -pore * 0.04 + (fine - 0.5) * 0.02;
    tint = 1.0 - pore * 0.12 + (fine - 0.5) * 0.05;
}
void dmat_17(vec2 uv, out float h, out float tint){
    vec3 w = worley2(uv, 40.0, 1.0);
    float pore = 1.0 - smoothstep(0.0, 0.20, w.x);
    float fine = fbm2(uv, 80, 2);
    h = -pore * 0.06 + (fine - 0.5) * 0.03;
    tint = 1.0 - pore * 0.15 + (fine - 0.5) * 0.06;
}
void dmat_18(vec2 uv, out float h, out float tint){
    float grain = fbm2v(uv, vec2(50.0, 3.0), 4);
    float rings = sin((uv.x * 20.0 + fbm2v(uv, vec2(4.0, 2.0), 3) * 5.0) * 6.28318530718) * 0.5 + 0.5;
    h = (grain - 0.5) * 0.05 + rings * 0.02;
    tint = 1.0 + (grain - 0.5) * 0.15 + rings * 0.05;
}
void dmat_19(vec2 uv, out float h, out float tint){
    float veins = ridge2(uv, 8, 4);
    float vein = smoothstep(0.70, 0.90, veins);
    float wr = ridge2(uv + vec2(0.3, 0.1), 5, 3);
    float wrinkle = smoothstep(0.60, 0.85, wr);
    float fine = fbm2(uv, 60, 2);
    h = vein * 0.06 + wrinkle * 0.04 + (fine - 0.5) * 0.02;
    tint = 1.0 + vein * 0.10 - wrinkle * 0.08 + (fine - 0.5) * 0.05;
}
void dmat_20(vec2 uv, out float h, out float tint){
    float fine = fbm2(uv, 40, 2);
    h = (fine - 0.5) * 0.01;
    tint = 1.0 + (fine - 0.5) * 0.03;
}
void dmat_21(vec2 uv, out float h, out float tint){
    float wx = sin(uv.x * 6.28318530718 * 50.0);
    float wy = sin(uv.y * 6.28318530718 * 50.0);
    float weave = max(wx, wy) * 0.5 + 0.5;
    float slub = fbm2v(uv, vec2(6.0, 2.0), 3);
    float sl = smoothstep(0.60, 0.85, slub);
    h = weave * 0.03 + sl * 0.04;
    tint = 1.0 + weave * 0.06 + sl * 0.10;
}
`;

/* --------------------------------------------------------- shader src --- */
const VERT = /* glsl */`
out vec2 vUv;
void main(){
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const EVAL_MAT = /* glsl */`
void evalMat(vec2 uv, out vec3 col, out float h, out float rough, out float ao){
    col = vec3(0.0); h = 0.0; rough = 1.0; ao = 1.0;
    switch (uLayer){
        case 0:  mat_0(uv, col, h, rough, ao); break;
        case 1:  mat_1(uv, col, h, rough, ao); break;
        case 2:  mat_2(uv, col, h, rough, ao); break;
        case 3:  mat_3(uv, col, h, rough, ao); break;
        case 4:  mat_4(uv, col, h, rough, ao); break;
        case 5:  mat_5(uv, col, h, rough, ao); break;
        case 6:  mat_6(uv, col, h, rough, ao); break;
        case 7:  mat_7(uv, col, h, rough, ao); break;
        case 8:  mat_8(uv, col, h, rough, ao); break;
        case 9:  mat_9(uv, col, h, rough, ao); break;
        case 10: mat_10(uv, col, h, rough, ao); break;
        case 11: mat_11(uv, col, h, rough, ao); break;
        case 12: mat_12(uv, col, h, rough, ao); break;
        case 13: mat_13(uv, col, h, rough, ao); break;
        case 14: mat_14(uv, col, h, rough, ao); break;
        case 15: mat_15(uv, col, h, rough, ao); break;
        case 16: mat_16(uv, col, h, rough, ao); break;
        case 17: mat_17(uv, col, h, rough, ao); break;
        case 18: mat_18(uv, col, h, rough, ao); break;
        case 19: mat_19(uv, col, h, rough, ao); break;
        case 20: mat_20(uv, col, h, rough, ao); break;
        case 21: mat_21(uv, col, h, rough, ao); break;
        case 22: mat_22(uv, col, h, rough, ao); break;
        case 23: mat_23(uv, col, h, rough, ao); break;
    }
}
`;

const EVAL_DMAT = /* glsl */`
void evalDmat(vec2 uv, out float h, out float tint){
    h = 0.0; tint = 1.0;
    switch (uLayer){
        case 0:  dmat_0(uv, h, tint); break;
        case 1:  dmat_1(uv, h, tint); break;
        case 2:  dmat_2(uv, h, tint); break;
        case 3:  dmat_3(uv, h, tint); break;
        case 4:  dmat_4(uv, h, tint); break;
        case 5:  dmat_5(uv, h, tint); break;
        case 6:  dmat_6(uv, h, tint); break;
        case 7:  dmat_7(uv, h, tint); break;
        case 8:  dmat_8(uv, h, tint); break;
        case 9:  dmat_9(uv, h, tint); break;
        case 10: dmat_10(uv, h, tint); break;
        case 11: dmat_11(uv, h, tint); break;
        case 12: dmat_12(uv, h, tint); break;
        case 13: dmat_13(uv, h, tint); break;
        case 14: dmat_14(uv, h, tint); break;
        case 15: dmat_15(uv, h, tint); break;
        case 16: dmat_16(uv, h, tint); break;
        case 17: dmat_17(uv, h, tint); break;
        case 18: dmat_18(uv, h, tint); break;
        case 19: dmat_19(uv, h, tint); break;
        case 20: dmat_20(uv, h, tint); break;
        case 21: dmat_21(uv, h, tint); break;
    }
}
`;

const FRAG_ALBEDO = /* glsl */`
uniform int uLayer;
uniform float uRes;
uniform float uHNorm;
in vec2 vUv;
out vec4 fragColor;
` + GLSL_COMMON + WORLD_GLSL + EVAL_MAT + /* glsl */`
void main(){
    vec3 col; float h; float rough; float ao;
    evalMat(vUv, col, h, rough, ao);
    float a = clamp(0.5 + h * uHNorm, 0.0, 1.0);
    fragColor = vec4(srgb(col), a);
}
`;

const FRAG_DETAIL = /* glsl */`
uniform int uLayer;
uniform float uRes;
uniform float uSize;
uniform sampler2DArray uAlbedo;
in vec2 vUv;
out vec4 fragColor;
` + GLSL_COMMON + WORLD_GLSL + EVAL_MAT + /* glsl */`
void main(){
    vec2 duv = vec2(1.0 / uRes);
    vec3 dc;
    float hc, rc, ac;
    evalMat(vUv, dc, hc, rc, ac);
    float hx1, r1, a1; evalMat(vUv + vec2(duv.x, 0.0), dc, hx1, r1, a1);
    float hx0, r0, a0; evalMat(vUv - vec2(duv.x, 0.0), dc, hx0, r0, a0);
    float hy1, r2, a2; evalMat(vUv + vec2(0.0, duv.y), dc, hy1, r2, a2);
    float hy0, r3, a3; evalMat(vUv - vec2(0.0, duv.y), dc, hy0, r3, a3);

    float texelM = uSize / uRes;
    float sx = (hx1 - hx0) * 0.001 / (2.0 * texelM);
    float sy = (hy1 - hy0) * 0.001 / (2.0 * texelM);
    vec3 n = normalize(vec3(-sx * 1.6, -sy * 1.6, 1.0));

    /* wide cavity from the baked height (alpha) at +/- 4 texels */
    float w = 4.0 * duv.x;
    float c0  = texture(uAlbedo, vec3(vUv,                    float(uLayer))).a;
    float cx1 = texture(uAlbedo, vec3(vUv + vec2(w, 0.0),     float(uLayer))).a;
    float cx0 = texture(uAlbedo, vec3(vUv - vec2(w, 0.0),     float(uLayer))).a;
    float cy1 = texture(uAlbedo, vec3(vUv + vec2(0.0, w),     float(uLayer))).a;
    float cy0 = texture(uAlbedo, vec3(vUv - vec2(0.0, w),     float(uLayer))).a;
    float wide = (c0 + cx1 + cx0 + cy1 + cy0) * 0.2;
    float cavity = c0 - wide;
    float cavAO = clamp(1.0 + cavity * 2.2, 0.0, 1.0);

    fragColor = vec4(n.xy * 0.5 + 0.5, rc, ac * cavAO);
}
`;

const FRAG_DDETAIL = /* glsl */`
uniform int uLayer;
uniform float uRes;
uniform float uSize;
in vec2 vUv;
out vec4 fragColor;
` + GLSL_COMMON + DETAIL_GLSL + EVAL_DMAT + /* glsl */`
void main(){
    vec2 duv = vec2(1.0 / uRes);
    float hc, tc; evalDmat(vUv, hc, tc);
    float hx1, t1; evalDmat(vUv + vec2(duv.x, 0.0), hx1, t1);
    float hx0, t0; evalDmat(vUv - vec2(duv.x, 0.0), hx0, t0);
    float hy1, t2; evalDmat(vUv + vec2(0.0, duv.y), hy1, t2);
    float hy0, t3; evalDmat(vUv - vec2(0.0, duv.y), hy0, t3);

    float texelM = uSize / uRes;
    float sx = (hx1 - hx0) * 0.001 / (2.0 * texelM);
    float sy = (hy1 - hy0) * 0.001 / (2.0 * texelM);
    vec3 n = normalize(vec3(-sx * 2.2, -sy * 2.2, 1.0));

    float w = 4.0 * duv.x;
    float hx1w, tw1; evalDmat(vUv + vec2(w, 0.0), hx1w, tw1);
    float hx0w, tw0; evalDmat(vUv - vec2(w, 0.0), hx0w, tw0);
    float hy1w, tw2; evalDmat(vUv + vec2(0.0, w), hy1w, tw2);
    float hy0w, tw3; evalDmat(vUv - vec2(0.0, w), hy0w, tw3);
    float wide = (hc + hx1w + hx0w + hy1w + hy0w) * 0.2;
    float cav = clamp(0.5 + (hc - wide) * 6.0, 0.0, 1.0);

    fragColor = vec4(n.xy * 0.5 + 0.5, cav, clamp(tc * 0.5, 0.0, 1.0));
}
`;

/* ------------------------------------------------------- GL helpers ----- */
function attachLayer (renderer, rt, layer) {
    const gl = renderer.getContext();
    if (!gl.framebufferTextureLayer) return;
    const fbProps = renderer.properties.get(rt);
    const texProps = renderer.properties.get(rt.texture);
    const fb = fbProps && fbProps.__webglFramebuffer;
    const tex = texProps && texProps.__webglTexture;
    if (!fb || !tex) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex, 0, layer);
}

function renderLayer (renderer, quad, rt, layer) {
    renderer.setRenderTarget(null);
    renderer.setRenderTarget(rt);
    attachLayer(renderer, rt, layer);
    renderer.render(quad.scene, quad.camera);
}

function finalizeArray (renderer, rt) {
    const gl = renderer.getContext();
    const texProps = renderer.properties.get(rt.texture);
    const tex = texProps && texProps.__webglTexture;
    if (!tex) return;
    const prev = gl.getParameter(gl.TEXTURE_BINDING_2D_ARRAY);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const ext = gl.getExtension('EXT_texture_filter_anisotropic') ||
                gl.getExtension('WEBGL_ext_texture_filter_anisotropic');
    if (ext) {
        const max = gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
        gl.texParameterf(gl.TEXTURE_2D_ARRAY, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, max));
    }
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, prev);
}

function makeQuad () {
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const geo = new THREE.PlaneGeometry(2, 2);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
    mesh.frustumCulled = false;
    scene.add(mesh);
    return { scene, camera, geo, mesh };
}

function arrayTarget (size, depth) {
    const rt = new THREE.WebGLArrayRenderTarget(size, size, depth, {
        depthBuffer: false,
        stencilBuffer: false,
        type: THREE.UnsignedByteType,
        format: THREE.RGBAFormat
    });
    const t = rt.texture;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearFilter;      /* no mipmaps while drawing */
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    t.colorSpace = THREE.NoColorSpace;
    t.anisotropy = 8;
    return rt;
}

/* ---------------------------------------------------------------- settle --
   The layer loop only queues work: without a sync point the driver accepts
   every draw and the page pays for all of them in one long block on the
   first real readback.  Put a fence after each layer and poll it across
   frames so the queue drains while the loading screen is still animating.  */
async function settle (renderer, tick) {
    const gl = renderer.getContext();
    if (typeof gl.fenceSync !== 'function') {
        gl.flush();
        await tick();
        return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const t0 = performance.now();
    for (;;) {
        await tick();
        if (gl.isContextLost()) break;
        const status = gl.clientWaitSync(sync, 0, 0);
        if (status === gl.ALREADY_SIGNALED ||
            status === gl.CONDITION_SATISFIED ||
            status === gl.WAIT_FAILED) break;
        if (performance.now() - t0 > 15000) break;
        await new Promise((resolve) => setTimeout(resolve, 8));
    }
    gl.deleteSync(sync);
}

/* ============================================================ bakeTextures */
export async function bakeTextures (renderer, size = 1024, opts = {}) {
    const depth = WORLD.length;
    const prevRT = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevScissor = renderer.getScissorTest();
    const prevViewport = renderer.getViewport(new THREE.Vector4());

    const albedoRT = arrayTarget(size, depth);
    const detailRT = arrayTarget(size, depth);

    const quad = makeQuad();
    const albedoMat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: VERT,
        fragmentShader: FRAG_ALBEDO,
        uniforms: {
            uLayer: { value: 0 },
            uRes: { value: size },
            uHNorm: { value: 0.2 }
        },
        depthTest: false,
        depthWrite: false
    });
    const detailMat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: VERT,
        fragmentShader: FRAG_DETAIL,
        uniforms: {
            uLayer: { value: 0 },
            uRes: { value: size },
            uSize: { value: 4.0 },
            uAlbedo: { value: albedoRT.texture }
        },
        depthTest: false,
        depthWrite: false
    });

    renderer.autoClear = true;
    renderer.setScissorTest(false);

    quad.mesh.material = albedoMat;
    for (let i = 0; i < depth; i++) {
        albedoMat.uniforms.uLayer.value = i;
        albedoMat.uniforms.uHNorm.value = H_NORM[i];
        renderLayer(renderer, quad, albedoRT, i);

        detailMat.uniforms.uLayer.value = i;
        detailMat.uniforms.uSize.value = WORLD[i].size;
        quad.mesh.material = detailMat;
        renderLayer(renderer, quad, detailRT, i);
        quad.mesh.material = albedoMat;

        /* Yield between layers: the driver gets to retire the queued work
           instead of accumulating one enormous command buffer.  Nothing is
           drawn in between, so the pixels are identical to a single burst. */
        if (opts.tick) {
            await settle(renderer, opts.tick);
            if (opts.onProgress) opts.onProgress((i + 1) / depth);
            renderer.autoClear = true;
            renderer.setScissorTest(false);
        } else {
            renderer.getContext().flush();
            if (opts.onProgress) opts.onProgress((i + 1) / depth);
        }
    }

    /* one mipmap generation per array, raw GL */
    albedoRT.texture.minFilter = THREE.LinearMipmapLinearFilter;
    detailRT.texture.minFilter = THREE.LinearMipmapLinearFilter;
    if (opts.tick) await settle(renderer, opts.tick);
    finalizeArray(renderer, albedoRT);
    if (opts.tick) await settle(renderer, opts.tick);
    finalizeArray(renderer, detailRT);
    if (opts.tick) await settle(renderer, opts.tick);

    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAutoClear;
    renderer.setScissorTest(prevScissor);
    renderer.setViewport(prevViewport);

    quad.geo.dispose();
    albedoMat.dispose();
    detailMat.dispose();

    const sizes = new Float32Array(depth);
    for (let i = 0; i < depth; i++) sizes[i] = WORLD[i].size;

    return {
        albedo: albedoRT.texture,
        detail: detailRT.texture,
        sizes,
        dispose () {
            albedoRT.dispose();
            detailRT.dispose();
        }
    };
}

/* ============================================================ bakeDetail == */
export const DETAIL_SIZE = new Float32Array([
    0.06, 0.12, 0.10, 0.03, 0.03, 0.025, 0.02, 0.04, 0.06, 0.08,
    0.03, 0.10, 0.60, 0.25, 0.30, 0.04, 0.08, 0.30, 0.30, 0.25,
    0.20, 0.025
]);

export async function bakeDetail (renderer, size = 512, opts = {}) {
    const depth = DETAIL_SIZE.length;
    const prevRT = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevScissor = renderer.getScissorTest();
    const prevViewport = renderer.getViewport(new THREE.Vector4());

    const rt = arrayTarget(size, depth);

    const quad = makeQuad();
    const mat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: VERT,
        fragmentShader: FRAG_DDETAIL,
        uniforms: {
            uLayer: { value: 0 },
            uRes: { value: size },
            uSize: { value: 0.06 }
        },
        depthTest: false,
        depthWrite: false
    });
    quad.mesh.material = mat;

    renderer.autoClear = true;
    renderer.setScissorTest(false);

    for (let i = 0; i < depth; i++) {
        mat.uniforms.uLayer.value = i;
        mat.uniforms.uSize.value = DETAIL_SIZE[i];
        renderLayer(renderer, quad, rt, i);

        if (opts.tick) {
            await settle(renderer, opts.tick);
            if (opts.onProgress) opts.onProgress((i + 1) / depth);
            renderer.autoClear = true;
            renderer.setScissorTest(false);
        } else {
            renderer.getContext().flush();
            if (opts.onProgress) opts.onProgress((i + 1) / depth);
        }
    }

    rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
    if (opts.tick) await settle(renderer, opts.tick);
    finalizeArray(renderer, rt);
    if (opts.tick) await settle(renderer, opts.tick);

    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAutoClear;
    renderer.setScissorTest(prevScissor);
    renderer.setViewport(prevViewport);

    quad.geo.dispose();
    mat.dispose();
    return rt.texture;
}

/* ============================================================= bakeSigns == */
const FONT_STACK = 'Impact, "Arial Black", "Helvetica Neue", Arial, sans-serif';
let fitW = 0;
function fnt (px, weight = 'bold') { return weight + ' ' + px.toFixed(1) + 'px ' + FONT_STACK; }

function rr (c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
}

function text (c, str, x, y, px, color, align = 'center', weight = 'bold') {
    c.font = fnt(px, weight);
    if (fitW > 0 && x > 0 && x < fitW) {
        let room;
        if (align === 'center') room = 2 * Math.min(x, fitW - x) - 0.07 * fitW;
        else if (align === 'left') room = fitW - x - 0.035 * fitW;
        else room = x - 0.035 * fitW;
        if (room > 0) {
            const tw = c.measureText(str).width;
            if (tw > room) {
                px *= room / tw;
                c.font = fnt(px, weight);
            }
        }
    }
    c.fillStyle = color;
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.fillText(str, x, y);
}

function sprayText (c, str, x, y, px, color, rng, rot = 0) {
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    c.font = fnt(px);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (let i = 0; i < 7; i++) {
        c.globalAlpha = 0.055;
        c.fillStyle = color;
        c.fillText(str, (rng() - 0.5) * px * 0.10, (rng() - 0.5) * px * 0.10);
    }
    c.globalAlpha = 0.92;
    c.fillStyle = color;
    c.fillText(str, 0, 0);
    c.globalAlpha = 0.65;
    c.strokeStyle = color;
    c.lineCap = 'round';
    const n = Math.floor(str.length * 1.6);
    for (let i = 0; i < n; i++) {
        const dx = (rng() - 0.5) * str.length * px * 0.46;
        const dy = px * 0.30;
        const len = px * (0.15 + rng() * 0.85);
        c.lineWidth = Math.max(1, px * 0.028);
        c.beginPath();
        c.moveTo(dx, dy);
        c.lineTo(dx + (rng() - 0.5) * 3, dy + len);
        c.stroke();
    }
    c.restore();
    c.globalAlpha = 1;
}

function runningMan (c, x, y, s, color) {
    c.strokeStyle = color;
    c.fillStyle = color;
    c.lineWidth = s * 0.13;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath(); c.arc(x + s * 0.10, y - s * 0.55, s * 0.14, 0, TAU); c.fill();
    c.beginPath(); c.moveTo(x + s * 0.05, y - s * 0.38); c.lineTo(x - s * 0.05, y - s * 0.05); c.stroke();
    c.beginPath(); c.moveTo(x + s * 0.02, y - s * 0.30); c.lineTo(x + s * 0.28, y - s * 0.18); c.stroke();
    c.beginPath(); c.moveTo(x + s * 0.02, y - s * 0.30); c.lineTo(x - s * 0.22, y - s * 0.42); c.stroke();
    c.beginPath(); c.moveTo(x - s * 0.05, y - s * 0.05); c.lineTo(x + s * 0.22, y + s * 0.18); c.lineTo(x + s * 0.40, y + s * 0.10); c.stroke();
    c.beginPath(); c.moveTo(x - s * 0.05, y - s * 0.05); c.lineTo(x - s * 0.30, y + s * 0.20); c.lineTo(x - s * 0.45, y + s * 0.05); c.stroke();
}

function arrow (c, x, y, w, h, color, dir = 1) {
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(x - w * 0.5, y - h * 0.18);
    c.lineTo(x + w * 0.12, y - h * 0.18);
    c.lineTo(x + w * 0.12, y - h * 0.42);
    c.lineTo(x + w * 0.5, y);
    c.lineTo(x + w * 0.12, y + h * 0.42);
    c.lineTo(x + w * 0.12, y + h * 0.18);
    c.lineTo(x - w * 0.5, y + h * 0.18);
    c.closePath();
    c.fill();
}

function weather (c, x, y, w, h, rng, amount = 1) {
    c.save();
    c.beginPath(); c.rect(x, y, w, h); c.clip();
    c.globalCompositeOperation = 'destination-out';
    const n = Math.floor(22 * amount);
    for (let i = 0; i < n; i++) {
        const bx = x + rng() * w;
        const by = y + rng() * h;
        const r = Math.max(1, (0.02 + rng() * 0.13) * Math.min(w, h));
        const g = c.createRadialGradient(bx, by, 0, bx, by, r);
        const a = 0.12 + rng() * 0.55;
        g.addColorStop(0, 'rgba(0,0,0,' + a.toFixed(3) + ')');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = g;
        c.beginPath(); c.arc(bx, by, r, 0, TAU); c.fill();
    }
    const ns = Math.floor(34 * amount);
    for (let i = 0; i < ns; i++) {
        const sx = x + rng() * w;
        const sy = y + rng() * h;
        const len = (0.05 + rng() * 0.45) * Math.max(w, h);
        const ang = rng() * TAU;
        c.strokeStyle = 'rgba(0,0,0,' + (0.08 + rng() * 0.40).toFixed(3) + ')';
        c.lineWidth = 0.5 + rng() * 1.6;
        c.beginPath();
        c.moveTo(sx, sy);
        c.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
        c.stroke();
    }
    c.globalCompositeOperation = 'source-atop';
    const nd = Math.floor(14 * amount);
    for (let i = 0; i < nd; i++) {
        const bx = x + rng() * w;
        const by = y + rng() * h;
        const r = Math.max(1, (0.05 + rng() * 0.28) * Math.min(w, h));
        const g = c.createRadialGradient(bx, by, 0, bx, by, r);
        const col = rng() < 0.5 ? '62,46,30' : '18,16,14';
        g.addColorStop(0, 'rgba(' + col + ',' + (0.08 + rng() * 0.30).toFixed(3) + ')');
        g.addColorStop(1, 'rgba(' + col + ',0)');
        c.fillStyle = g;
        c.beginPath(); c.arc(bx, by, r, 0, TAU); c.fill();
    }
    /* rust / water streaks running down */
    const nv = Math.floor(7 * amount);
    for (let i = 0; i < nv; i++) {
        const sx = x + rng() * w;
        const sw = Math.max(1, (0.004 + rng() * 0.02) * w);
        const sy = y + rng() * h * 0.5;
        const sh = h * (0.2 + rng() * 0.8);
        const g = c.createLinearGradient(0, sy, 0, sy + sh);
        g.addColorStop(0, 'rgba(70,48,26,' + (0.10 + rng() * 0.22).toFixed(3) + ')');
        g.addColorStop(1, 'rgba(70,48,26,0)');
        c.fillStyle = g;
        c.fillRect(sx, sy, sw, sh);
    }
    c.restore();
    c.globalCompositeOperation = 'source-over';
}

const SIGNS = [
    { name: 'FRESHWAY', w: 512, h: 128, amt: 1.0, draw (c, w, h, r) {
        c.fillStyle = '#0c6b3e'; rr(c, 0, 0, w, h, 10); c.fill();
        c.fillStyle = '#0a5733'; rr(c, 6, 6, w - 12, h - 12, 7); c.fill();
        text(c, 'FRESHWAY', w * 0.5, h * 0.46, h * 0.56, '#f2f6f1');
        text(c, 'FRESH  EVERY  DAY', w * 0.5, h * 0.80, h * 0.15, '#a9d8bd', 'center', 'normal');
    } },
    { name: 'HOSPITAL', w: 512, h: 128, amt: 1.0, draw (c, w, h, r) {
        c.fillStyle = '#123a6b'; rr(c, 0, 0, w, h, 8); c.fill();
        c.fillStyle = '#f4f7fa';
        c.fillRect(w * 0.05, h * 0.30, h * 0.40, h * 0.40);
        c.fillStyle = '#123a6b';
        c.fillRect(w * 0.05 + h * 0.16, h * 0.30, h * 0.08, h * 0.40);
        c.fillRect(w * 0.05 + h * 0.06, h * 0.40, h * 0.28, h * 0.20);
        text(c, 'ST. MERCY', w * 0.56, h * 0.40, h * 0.34, '#f4f7fa');
        text(c, 'HOSPITAL', w * 0.56, h * 0.72, h * 0.26, '#cfe0f2');
    } },
    { name: 'EMERGENCY', w: 384, h: 128, amt: 1.0, draw (c, w, h, r) {
        c.fillStyle = '#a01818'; rr(c, 0, 0, w, h, 8); c.fill();
        text(c, 'EMERGENCY', w * 0.42, h * 0.5, h * 0.46, '#f7f2ee');
        arrow(c, w * 0.84, h * 0.5, w * 0.20, h * 0.5, '#f7f2ee');
    } },
    { name: 'PHARMACY', w: 256, h: 128, amt: 0.8, draw (c, w, h, r) {
        c.fillStyle = '#eef3ee'; rr(c, 0, 0, w, h, 8); c.fill();
        c.fillStyle = '#0f7a3c';
        c.fillRect(w * 0.10, h * 0.28, h * 0.44, h * 0.44);
        c.fillStyle = '#eef3ee';
        c.fillRect(w * 0.10 + h * 0.17, h * 0.28, h * 0.10, h * 0.44);
        c.fillRect(w * 0.10 + h * 0.07, h * 0.38, h * 0.30, h * 0.24);
        text(c, 'PHARMACY', w * 0.62, h * 0.5, h * 0.30, '#0f7a3c');
    } },
    { name: 'HOTEL', w: 128, h: 512, amt: 1.2, draw (c, w, h, r) {
        c.fillStyle = '#1b1f2a'; rr(c, 0, 0, w, h, 10); c.fill();
        c.strokeStyle = '#c9a24a'; c.lineWidth = 4; rr(c, 8, 8, w - 16, h - 16, 7); c.stroke();
        const letters = 'HARLAN HOTEL'.split('');
        const step = (h - 40) / letters.length;
        for (let i = 0; i < letters.length; i++) {
            text(c, letters[i], w * 0.5, 20 + step * (i + 0.5), step * 0.78, '#e8cf8a');
        }
    } },
    { name: 'BANK', w: 384, h: 128, amt: 0.9, draw (c, w, h, r) {
        c.fillStyle = '#101a16'; rr(c, 0, 0, w, h, 8); c.fill();
        c.strokeStyle = '#b9a05a'; c.lineWidth = 3; rr(c, 6, 6, w - 12, h - 12, 6); c.stroke();
        text(c, 'MERIDIAN TRUST', w * 0.5, h * 0.5, h * 0.40, '#d8c48a');
    } },
    { name: 'STREET1', w: 256, h: 96, amt: 1.0, draw (c, w, h, r) {
        c.fillStyle = '#0d5a34'; rr(c, 0, 0, w, h, 6); c.fill();
        c.strokeStyle = '#eef2ee'; c.lineWidth = 4; rr(c, 5, 5, w - 10, h - 10, 4); c.stroke();
        text(c, 'HARLAN AVE', w * 0.5, h * 0.5, h * 0.46, '#f2f5f0');
    } },
    { name: 'STREET2', w: 256, h: 96, amt: 1.0, draw (c, w, h, r) {
        c.fillStyle = '#0d5a34'; rr(c, 0, 0, w, h, 6); c.fill();
        c.strokeStyle = '#eef2ee'; c.lineWidth = 4; rr(c, 5, 5, w - 10, h - 10, 4); c.stroke();
        text(c, 'KESSLER ST', w * 0.5, h * 0.5, h * 0.46, '#f2f5f0');
    } },
    { name: 'QUARANTINE', w: 512, h: 128, amt: 1.3, draw (c, w, h, r) {
        c.fillStyle = '#d8b400'; rr(c, 0, 0, w, h, 6); c.fill();
        c.save(); c.beginPath(); rr(c, 0, 0, w, h, 6); c.clip();
        c.fillStyle = '#141414';
        for (let i = -2; i < 14; i++) {
            c.save(); c.translate(i * 48, 0); c.rotate(0.6); c.fillRect(0, -40, 22, h + 80); c.restore();
        }
        c.restore();
        c.fillStyle = '#d8b400'; rr(c, 10, 10, w - 20, h - 20, 4); c.fill();
        text(c, 'QUARANTINE ZONE', w * 0.5, h * 0.30, h * 0.26, '#141414');
        text(c, 'NO ENTRY - LETHAL FORCE AUTHORIZED', w * 0.5, h * 0.66, h * 0.15, '#141414');
    } },
    { name: 'EVAC', w: 384, h: 128, amt: 0.9, draw (c, w, h, r) {
        c.fillStyle = '#124a86'; rr(c, 0, 0, w, h, 8); c.fill();
        runningMan(c, w * 0.12, h * 0.52, h * 0.62, '#f2f6fa');
        arrow(c, w * 0.27, h * 0.52, w * 0.08, h * 0.42, '#f2f6fa');
        text(c, 'EVACUATION', w * 0.66, h * 0.36, h * 0.26, '#f2f6fa');
        text(c, 'POINT', w * 0.66, h * 0.68, h * 0.26, '#f2f6fa');
    } },
    { name: 'MILITARY', w: 512, h: 128, amt: 1.1, draw (c, w, h, r) {
        c.fillStyle = '#4a4f38'; rr(c, 0, 0, w, h, 6); c.fill();
        c.strokeStyle = '#d9d9c8'; c.lineWidth = 4; rr(c, 6, 6, w - 12, h - 12, 4); c.stroke();
        text(c, 'CHECKPOINT 07', w * 0.5, h * 0.34, h * 0.34, '#f0f0e2');
        text(c, 'STOP FOR INSPECTION', w * 0.5, h * 0.70, h * 0.20, '#d9d9c8');
    } },
    { name: 'BIOHAZARD', w: 128, h: 128, amt: 0.7, draw (c, w, h, r) {
        const cx = w / 2, cy = h / 2, R = w * 0.47;
        c.fillStyle = '#e9c400'; c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.fill();
        c.fillStyle = '#0d0d0d';
        for (let i = 0; i < 3; i++) {
            const a = -Math.PI / 2 + i * TAU / 3;
            c.beginPath(); c.arc(cx + Math.cos(a) * R * 0.42, cy + Math.sin(a) * R * 0.42, R * 0.36, 0, TAU); c.fill();
        }
        c.fillStyle = '#e9c400'; c.beginPath(); c.arc(cx, cy, R * 0.30, 0, TAU); c.fill();
        c.fillStyle = '#0d0d0d'; c.beginPath(); c.arc(cx, cy, R * 0.13, 0, TAU); c.fill();
    } },
    { name: 'GRAF1', w: 256, h: 128, amt: 0.6, draw (c, w, h, r) {
        sprayText(c, 'NO HOPE', w * 0.5, h * 0.38, h * 0.46, '#8e1414', r, -0.05);
        sprayText(c, 'LEFT', w * 0.5, h * 0.74, h * 0.40, '#8e1414', r, 0.04);
    } },
    { name: 'GRAF2', w: 256, h: 128, amt: 0.6, draw (c, w, h, r) {
        sprayText(c, 'THEY FLY', w * 0.5, h * 0.36, h * 0.40, '#1a1a1a', r, -0.03);
        sprayText(c, 'AT NIGHT', w * 0.5, h * 0.72, h * 0.40, '#1a1a1a', r, 0.05);
    } },
    { name: 'GRAF3', w: 256, h: 128, amt: 0.6, draw (c, w, h, r) {
        sprayText(c, "DON'T TRUST", w * 0.5, h * 0.36, h * 0.34, '#202020', r, -0.04);
        sprayText(c, 'THE SIRENS', w * 0.5, h * 0.72, h * 0.34, '#202020', r, 0.03);
    } },
    { name: 'GRAF4', w: 256, h: 128, amt: 0.6, draw (c, w, h, r) {
        sprayText(c, 'EVAC', w * 0.62, h * 0.5, h * 0.52, '#111111', r, -0.06);
        arrow(c, w * 0.22, h * 0.5, w * 0.26, h * 0.46, '#111111');
    } },
    { name: 'POSTER1', w: 192, h: 256, amt: 1.0, draw (c, w, h, r) {
        c.fillStyle = '#e8e2d2'; rr(c, 0, 0, w, h, 3); c.fill();
        text(c, 'MISSING', w * 0.5, h * 0.10, h * 0.10, '#1a1a1a');
        c.fillStyle = '#c9c2b0'; c.fillRect(w * 0.14, h * 0.17, w * 0.72, h * 0.42);
        c.fillStyle = '#3a3a3a';
        c.beginPath(); c.arc(w * 0.5, h * 0.30, w * 0.13, 0, TAU); c.fill();
        c.beginPath(); c.ellipse(w * 0.5, h * 0.52, w * 0.22, h * 0.12, 0, 0, TAU); c.fill();
        text(c, 'LAST SEEN', w * 0.5, h * 0.66, h * 0.05, '#333333');
        text(c, 'HARLAN AVE', w * 0.5, h * 0.72, h * 0.05, '#333333');
        text(c, 'REWARD', w * 0.5, h * 0.84, h * 0.06, '#8e1414');
        text(c, '500', w * 0.5, h * 0.91, h * 0.07, '#8e1414');
    } },
    { name: 'POSTER2', w: 192, h: 256, amt: 1.0, draw (c, w, h, r) {
        c.fillStyle = '#d9d2c0'; rr(c, 0, 0, w, h, 3); c.fill();
        c.fillStyle = '#8e1414'; c.fillRect(0, 0, w, h * 0.16);
        text(c, 'CURFEW', w * 0.5, h * 0.08, h * 0.09, '#f2ece0');
        text(c, 'IN EFFECT', w * 0.5, h * 0.26, h * 0.07, '#1a1a1a');
        text(c, '22:00 - 05:00', w * 0.5, h * 0.36, h * 0.08, '#1a1a1a');
        c.strokeStyle = '#1a1a1a'; c.lineWidth = 3;
        c.beginPath(); c.moveTo(w * 0.1, h * 0.46); c.lineTo(w * 0.9, h * 0.46); c.stroke();
        text(c, 'VIOLATORS', w * 0.5, h * 0.58, h * 0.06, '#1a1a1a');
        text(c, 'WILL BE', w * 0.5, h * 0.66, h * 0.06, '#1a1a1a');
        text(c, 'SHOT', w * 0.5, h * 0.76, h * 0.09, '#8e1414');
        text(c, 'BY ORDER OF', w * 0.5, h * 0.88, h * 0.045, '#444444');
        text(c, 'CIVIL DEFENCE', w * 0.5, h * 0.93, h * 0.045, '#444444');
    } },
    { name: 'POSTER3', w: 192, h: 256, amt: 0.8, draw (c, w, h, r) {
        c.fillStyle = '#dfe8e2'; rr(c, 0, 0, w, h, 3); c.fill();
        c.fillStyle = '#0f7a3c'; c.fillRect(0, 0, w, h * 0.14);
        text(c, 'VACCINATION', w * 0.5, h * 0.07, h * 0.062, '#f2f6f2');
        text(c, 'MANDATORY', w * 0.5, h * 0.24, h * 0.085, '#0f7a3c');
        c.strokeStyle = '#0f7a3c'; c.lineWidth = 4;
        c.beginPath(); c.arc(w * 0.5, h * 0.44, w * 0.20, 0, TAU); c.stroke();
        c.fillStyle = '#0f7a3c';
        c.fillRect(w * 0.46, h * 0.34, w * 0.08, h * 0.20);
        c.fillRect(w * 0.40, h * 0.40, w * 0.20, h * 0.08);
        text(c, 'CENTER 07', w * 0.5, h * 0.66, h * 0.06, '#1a1a1a');
        text(c, 'BRING ID', w * 0.5, h * 0.74, h * 0.05, '#1a1a1a');
        text(c, 'DO NOT', w * 0.5, h * 0.84, h * 0.05, '#8e1414');
        text(c, 'DELAY', w * 0.5, h * 0.90, h * 0.05, '#8e1414');
    } },
    { name: 'POSTER4', w: 192, h: 256, amt: 0.9, draw (c, w, h, r) {
        c.fillStyle = '#1a1420'; rr(c, 0, 0, w, h, 3); c.fill();
        c.fillStyle = '#c9a24a'; c.fillRect(0, 0, w, h * 0.10);
        text(c, 'LIVE', w * 0.5, h * 0.05, h * 0.07, '#1a1420');
        text(c, 'THE', w * 0.5, h * 0.24, h * 0.07, '#e8dcc0');
        text(c, 'MERIDIAN', w * 0.5, h * 0.36, h * 0.10, '#e8dcc0');
        text(c, 'FRIDAY', w * 0.5, h * 0.56, h * 0.08, '#c9a24a');
        c.strokeStyle = '#c9a24a'; c.lineWidth = 3;
        c.beginPath(); c.moveTo(w * 0.12, h * 0.66); c.lineTo(w * 0.88, h * 0.66); c.stroke();
        text(c, 'DOORS 20:00', w * 0.5, h * 0.76, h * 0.055, '#e8dcc0');
        text(c, 'NO REFUNDS', w * 0.5, h * 0.86, h * 0.045, '#8a8a8a');
    } },
    { name: 'CROSSWALK', w: 256, h: 128, amt: 1.4, draw (c, w, h, r) {
        c.fillStyle = '#e8e8e2';
        for (let i = 0; i < 6; i++) {
            const x = i * (w / 6) + 6;
            c.fillRect(x, h * 0.1, w / 6 - 12, h * 0.8);
        }
    } },
    { name: 'ARROW', w: 128, h: 128, amt: 1.4, draw (c, w, h, r) {
        c.fillStyle = '#e8e8e2';
        c.beginPath();
        c.moveTo(w * 0.5, h * 0.06);
        c.lineTo(w * 0.86, h * 0.46);
        c.lineTo(w * 0.64, h * 0.46);
        c.lineTo(w * 0.64, h * 0.94);
        c.lineTo(w * 0.36, h * 0.94);
        c.lineTo(w * 0.36, h * 0.46);
        c.lineTo(w * 0.14, h * 0.46);
        c.closePath(); c.fill();
    } },
    { name: 'STOPLINE', w: 256, h: 64, amt: 1.4, draw (c, w, h, r) {
        c.fillStyle = '#e8e8e2';
        c.fillRect(w * 0.04, h * 0.28, w * 0.92, h * 0.44);
    } },
    { name: 'HELI_H', w: 256, h: 256, amt: 1.2, draw (c, w, h, r) {
        c.strokeStyle = '#e8e8e2'; c.lineWidth = h * 0.05;
        c.beginPath(); c.arc(w * 0.5, h * 0.5, w * 0.44, 0, TAU); c.stroke();
        c.fillStyle = '#e8e8e2';
        c.fillRect(w * 0.28, h * 0.26, w * 0.10, h * 0.48);
        c.fillRect(w * 0.62, h * 0.26, w * 0.10, h * 0.48);
        c.fillRect(w * 0.28, h * 0.45, w * 0.44, h * 0.10);
    } },
    { name: 'PLATE', w: 192, h: 64, amt: 0.8, draw (c, w, h, r) {
        c.fillStyle = '#e8e8e2'; rr(c, 0, 0, w, h, 6); c.fill();
        c.strokeStyle = '#1a1a1a'; c.lineWidth = 3; rr(c, 3, 3, w - 6, h - 6, 4); c.stroke();
        text(c, 'ABC-1234', w * 0.5, h * 0.54, h * 0.46, '#1a1a1a');
    } },
    { name: 'SALE', w: 128, h: 128, amt: 0.7, draw (c, w, h, r) {
        c.fillStyle = '#a01818'; rr(c, 0, 0, w, h, 6); c.fill();
        text(c, 'SALE', w * 0.5, h * 0.32, h * 0.30, '#f7f2ee');
        text(c, '50%', w * 0.5, h * 0.68, h * 0.34, '#f7f2ee');
    } },
    { name: 'PRODUCT1', w: 128, h: 170, amt: 0.5, draw (c, w, h, r) {
        c.fillStyle = '#c8b48a'; rr(c, 0, 0, w, h, 4); c.fill();
        c.fillStyle = '#8a6a3a'; c.fillRect(0, 0, w, h * 0.22);
        text(c, 'RICE', w * 0.5, h * 0.11, h * 0.10, '#f4ecd8');
        text(c, 'LONG GRAIN', w * 0.5, h * 0.34, h * 0.07, '#3a2a14');
        c.fillStyle = '#e8dcc0';
        for (let i = 0; i < 14; i++) { c.beginPath(); c.ellipse(w * (0.2 + r() * 0.6), h * (0.45 + r() * 0.4), 5, 2, r() * 3, 0, TAU); c.fill(); }
        text(c, '1 kg', w * 0.5, h * 0.93, h * 0.06, '#3a2a14');
    } },
    { name: 'PRODUCT2', w: 128, h: 170, amt: 0.5, draw (c, w, h, r) {
        c.fillStyle = '#b8342a'; rr(c, 0, 0, w, h, 4); c.fill();
        c.fillStyle = '#e8dcc0'; c.fillRect(0, h * 0.30, w, h * 0.40);
        text(c, 'TOMATO', w * 0.5, h * 0.16, h * 0.09, '#f4ecd8');
        text(c, 'SOUP', w * 0.5, h * 0.50, h * 0.14, '#8e1414');
        text(c, 'CONDENSED', w * 0.5, h * 0.78, h * 0.06, '#f4ecd8');
    } },
    { name: 'PRODUCT3', w: 128, h: 170, amt: 0.5, draw (c, w, h, r) {
        c.fillStyle = '#d8a020'; rr(c, 0, 0, w, h, 4); c.fill();
        c.fillStyle = '#3a2a14'; c.fillRect(0, 0, w, h * 0.18);
        text(c, 'CEREAL', w * 0.5, h * 0.09, h * 0.09, '#f4ecd8');
        text(c, 'OATS', w * 0.5, h * 0.36, h * 0.16, '#3a2a14');
        text(c, '& HONEY', w * 0.5, h * 0.52, h * 0.09, '#3a2a14');
        c.fillStyle = '#f4ecd8'; c.fillRect(w * 0.2, h * 0.66, w * 0.6, h * 0.18);
        text(c, 'HIGH FIBRE', w * 0.5, h * 0.75, h * 0.06, '#3a2a14');
    } },
    { name: 'PRODUCT4', w: 128, h: 170, amt: 0.5, draw (c, w, h, r) {
        c.fillStyle = '#1a4a8a'; rr(c, 0, 0, w, h, 4); c.fill();
        c.fillStyle = '#e8e8e2'; c.fillRect(0, h * 0.24, w, h * 0.30);
        text(c, 'COLA', w * 0.5, h * 0.14, h * 0.12, '#f4ecd8');
        text(c, 'SODA', w * 0.5, h * 0.39, h * 0.14, '#1a4a8a');
        text(c, '330 ml', w * 0.5, h * 0.66, h * 0.07, '#f4ecd8');
        text(c, 'ICE COLD', w * 0.5, h * 0.80, h * 0.06, '#a9c4e8');
    } },
    { name: 'PRODUCT5', w: 128, h: 170, amt: 0.5, draw (c, w, h, r) {
        c.fillStyle = '#8a6a2a'; rr(c, 0, 0, w, h, 4); c.fill();
        c.fillStyle = '#e8dcc0'; c.fillRect(0, h * 0.26, w, h * 0.34);
        text(c, 'BEANS', w * 0.5, h * 0.14, h * 0.11, '#f4ecd8');
        text(c, 'BAKED', w * 0.5, h * 0.40, h * 0.13, '#5a3a14');
        text(c, 'IN TOMATO', w * 0.5, h * 0.52, h * 0.06, '#5a3a14');
        text(c, '400 g', w * 0.5, h * 0.76, h * 0.07, '#f4ecd8');
    } },
    { name: 'PRODUCT6', w: 128, h: 170, amt: 0.5, draw (c, w, h, r) {
        c.fillStyle = '#3a2418'; rr(c, 0, 0, w, h, 4); c.fill();
        c.fillStyle = '#c8a878'; c.fillRect(0, h * 0.28, w, h * 0.30);
        text(c, 'COFFEE', w * 0.5, h * 0.15, h * 0.10, '#e8dcc0');
        text(c, 'DARK', w * 0.5, h * 0.40, h * 0.13, '#3a2418');
        text(c, 'ROAST', w * 0.5, h * 0.52, h * 0.07, '#3a2418');
        text(c, '500 g', w * 0.5, h * 0.78, h * 0.07, '#e8dcc0');
    } },
    { name: 'PRODUCT7', w: 128, h: 170, amt: 0.5, draw (c, w, h, r) {
        c.fillStyle = '#e8e8e2'; rr(c, 0, 0, w, h, 4); c.fill();
        c.fillStyle = '#1a8a3a'; c.fillRect(0, 0, w, h * 0.24);
        text(c, 'BLEACH', w * 0.5, h * 0.12, h * 0.10, '#f4f6f4');
        text(c, 'SODIUM', w * 0.5, h * 0.40, h * 0.08, '#1a8a3a');
        text(c, 'HYPOCHLORITE', w * 0.5, h * 0.50, h * 0.06, '#1a8a3a');
        c.fillStyle = '#1a8a3a'; c.fillRect(w * 0.2, h * 0.62, w * 0.6, h * 0.20);
        text(c, '1 L', w * 0.5, h * 0.92, h * 0.07, '#333333');
    } },
    { name: 'PRODUCT8', w: 128, h: 170, amt: 0.5, draw (c, w, h, r) {
        c.fillStyle = '#e8e8f0'; rr(c, 0, 0, w, h, 4); c.fill();
        c.fillStyle = '#3a3a8a'; c.fillRect(0, 0, w, h * 0.20);
        text(c, 'PAIN RELIEF', w * 0.5, h * 0.10, h * 0.075, '#f4f4fa');
        text(c, 'IBUPROFEN', w * 0.5, h * 0.36, h * 0.085, '#3a3a8a');
        text(c, '200 mg', w * 0.5, h * 0.48, h * 0.07, '#3a3a8a');
        c.fillStyle = '#c8c8d8';
        for (let i = 0; i < 6; i++) { c.beginPath(); c.arc(w * (0.25 + (i % 3) * 0.25), h * (0.62 + Math.floor(i / 3) * 0.14), 7, 0, TAU); c.fill(); }
        text(c, '24 TABLETS', w * 0.5, h * 0.92, h * 0.055, '#555555');
    } },
    { name: 'BLOOD1', w: 256, h: 256, amt: 0.4, draw (c, w, h, r) {
        const cx = w * 0.5, cy = h * 0.5;
        for (let i = 0; i < 26; i++) {
            const a = r() * TAU, d = Math.pow(r(), 0.6) * w * 0.42;
            const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d * 0.8;
            const rad = w * (0.03 + r() * 0.10);
            const g = c.createRadialGradient(x, y, 0, x, y, rad);
            g.addColorStop(0, 'rgba(70,8,8,0.95)');
            g.addColorStop(0.7, 'rgba(52,6,6,0.85)');
            g.addColorStop(1, 'rgba(40,4,4,0)');
            c.fillStyle = g;
            c.beginPath(); c.arc(x, y, rad, 0, TAU); c.fill();
        }
    } },
    { name: 'BLOOD2', w: 256, h: 256, amt: 0.4, draw (c, w, h, r) {
        for (let i = 0; i < 220; i++) {
            const a = r() * TAU, d = Math.pow(r(), 1.6) * w * 0.48;
            const x = w * 0.5 + Math.cos(a) * d, y = h * 0.5 + Math.sin(a) * d;
            const rad = 1 + r() * w * 0.022;
            c.fillStyle = 'rgba(' + (60 + Math.floor(r() * 30)) + ',8,8,' + (0.5 + r() * 0.5).toFixed(2) + ')';
            c.beginPath(); c.arc(x, y, rad, 0, TAU); c.fill();
        }
    } },
    { name: 'BLOOD3', w: 256, h: 256, amt: 0.4, draw (c, w, h, r) {
        for (let i = 0; i < 40; i++) {
            const y = h * (0.2 + r() * 0.6);
            const x0 = w * (0.05 + r() * 0.3);
            const len = w * (0.2 + r() * 0.6);
            const th = 2 + r() * 10;
            const g = c.createLinearGradient(x0, 0, x0 + len, 0);
            g.addColorStop(0, 'rgba(58,6,6,0)');
            g.addColorStop(0.3, 'rgba(58,6,6,' + (0.4 + r() * 0.5).toFixed(2) + ')');
            g.addColorStop(1, 'rgba(40,4,4,0)');
            c.fillStyle = g;
            c.fillRect(x0, y, len, th);
        }
    } },
    { name: 'BLOOD4', w: 256, h: 256, amt: 0.4, draw (c, w, h, r) {
        const cx = w * 0.5, cy = h * 0.55;
        c.fillStyle = 'rgba(62,7,7,0.85)';
        c.beginPath(); c.ellipse(cx, cy, w * 0.16, h * 0.20, 0, 0, TAU); c.fill();
        for (let i = 0; i < 5; i++) {
            const a = -Math.PI * 0.5 + (i - 2) * 0.30;
            const fx = cx + Math.cos(a) * w * 0.20;
            const fy = cy + Math.sin(a) * h * 0.26;
            c.beginPath(); c.ellipse(fx, fy, w * 0.045, h * 0.075, a + Math.PI / 2, 0, TAU); c.fill();
        }
        for (let i = 0; i < 30; i++) {
            const x = cx + (r() - 0.5) * w * 0.5, y = cy + (r() - 0.5) * h * 0.5;
            c.fillStyle = 'rgba(50,5,5,' + (0.3 + r() * 0.5).toFixed(2) + ')';
            c.beginPath(); c.arc(x, y, 1 + r() * 4, 0, TAU); c.fill();
        }
    } },
    { name: 'LEAK1', w: 128, h: 384, amt: 0.3, draw (c, w, h, r) {
        for (let i = 0; i < 26; i++) {
            const x = w * (0.2 + r() * 0.6);
            const y0 = r() * h * 0.3;
            const len = h * (0.3 + r() * 0.7);
            const sw = 3 + r() * 16;
            const g = c.createLinearGradient(0, y0, 0, y0 + len);
            g.addColorStop(0, 'rgba(58,44,28,' + (0.25 + r() * 0.35).toFixed(2) + ')');
            g.addColorStop(1, 'rgba(58,44,28,0)');
            c.fillStyle = g;
            c.fillRect(x, y0, sw, len);
        }
        const g2 = c.createRadialGradient(w * 0.5, h * 0.06, 0, w * 0.5, h * 0.06, w * 0.5);
        g2.addColorStop(0, 'rgba(40,30,18,0.7)');
        g2.addColorStop(1, 'rgba(40,30,18,0)');
        c.fillStyle = g2; c.fillRect(0, 0, w, h * 0.3);
    } },
    { name: 'LEAK2', w: 128, h: 384, amt: 0.3, draw (c, w, h, r) {
        for (let i = 0; i < 30; i++) {
            const x = w * (0.15 + r() * 0.7);
            const y0 = r() * h * 0.4;
            const len = h * (0.2 + r() * 0.8);
            const sw = 2 + r() * 12;
            const g = c.createLinearGradient(0, y0, 0, y0 + len);
            g.addColorStop(0, 'rgba(120,62,26,' + (0.25 + r() * 0.4).toFixed(2) + ')');
            g.addColorStop(1, 'rgba(90,44,18,0)');
            c.fillStyle = g;
            c.fillRect(x, y0, sw, len);
        }
    } },
    { name: 'CRACK1', w: 256, h: 256, amt: 0.3, draw (c, w, h, r) {
        c.strokeStyle = 'rgba(20,18,16,0.9)';
        c.lineCap = 'round';
        for (let k = 0; k < 5; k++) {
            let x = w * (0.2 + r() * 0.6), y = h * (0.1 + r() * 0.2);
            c.lineWidth = 2 + r() * 3;
            c.beginPath(); c.moveTo(x, y);
            for (let i = 0; i < 14; i++) {
                x += (r() - 0.5) * w * 0.12;
                y += h * (0.03 + r() * 0.06);
                c.lineTo(x, y);
            }
            c.stroke();
        }
    } }
];

export function bakeSigns (renderer) {
    const S = 2048;
    const canvas = document.createElement('canvas');
    canvas.width = S;
    canvas.height = S;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, S, S);

    /* deterministic shelf pack, tallest first */
    const items = SIGNS.slice().sort((a, b) => b.h - a.h);
    const pad = 4;
    let x = pad, y = pad, rowH = 0;
    for (const it of items) {
        if (x + it.w + pad > S) { x = pad; y += rowH + pad; rowH = 0; }
        it.px = x; it.py = y;
        x += it.w + pad;
        if (it.h > rowH) rowH = it.h;
    }

    const rects = {};
    const aspect = {};
    for (const it of items) {
        const rng = makeRng(0x9e3779b9 ^ (it.name.length * 2654435761) ^ (it.px * 31 + it.py));
        ctx.save();
        ctx.translate(it.px, it.py);
        fitW = it.w;
        it.draw(ctx, it.w, it.h, rng);
        fitW = 0;
        ctx.restore();
        weather(ctx, it.px, it.py, it.w, it.h, rng, it.amt);
        rects[it.name] = [
            it.px / S,
            1 - (it.py + it.h) / S,
            (it.px + it.w) / S,
            1 - it.py / S
        ];
        aspect[it.name] = it.w / it.h;
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    tex.needsUpdate = true;

    return { texture: tex, rects, aspect };
}
