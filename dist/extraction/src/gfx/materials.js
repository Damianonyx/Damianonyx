import * as THREE from '../../vendor/three.module.js';
import { Rng } from '../core/rng.js';

/* =========================================================================
   LAST EXTRACTION — world PBR materials
   Static city, windows, glass, signs, foliage, cables, chain-link, lamps.
   All materials are MeshStandardMaterial patched with onBeforeCompile so
   three keeps lights / shadows / env / fog / tone-mapping (NoToneMapping,
   HDR half-float targets, final post pass does the tone map).
   ========================================================================= */

// ---------------------------------------------------------------- GLSL ---
export const NOISE_GLSL = `
float wxHash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float wxHash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float wxHash31(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float wxNoise2(vec2 p){
  vec2 i = floor(p); vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = wxHash21(i);
  float b = wxHash21(i + vec2(1.0, 0.0));
  float c = wxHash21(i + vec2(0.0, 1.0));
  float d = wxHash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float wxFbm2(vec2 p){
  float s = 0.0; float a = 0.5;
  for (int i = 0; i < 3; i++){ s += a * wxNoise2(p); p = p * 2.03 + 17.17; a *= 0.5; }
  return s;
}
vec3 wxToLinear(vec3 c){
  return mix(pow(c * 0.9478672986 + vec3(0.0521327014), vec3(2.4)), c * 0.0773993808, vec3(lessThanEqual(c, vec3(0.04045))));
}
`;

// Interior boxes: uBoxA = (cx,cy,cz,hx)  uBoxB = (hy,hz,openX,openZ)
// openX/openZ = 1 when that axis has an opening (door / glass). Indirect light
// is multiplied by 0.35 deep inside, rising to 0.62 within 1.2 m of an opening.
export const INTERIOR_GLSL = `
uniform vec4 uBoxA[16];
uniform vec4 uBoxB[16];
uniform int uBoxCount;

float interiorAmount(vec3 wp){
  float best = 0.0;
  for (int i = 0; i < 16; i++){
    if (i >= uBoxCount) break;
    vec3 c = uBoxA[i].xyz;
    vec3 h = vec3(uBoxA[i].w, uBoxB[i].x, uBoxB[i].y);
    vec3 d = h - abs(wp - c);
    float inside = min(min(d.x, d.y), d.z);
    if (inside <= 0.0) continue;
    best = max(best, min(inside, 1.0));
  }
  return best;
}

float interiorMul(vec3 wp){
  float mul = 1.0;
  for (int i = 0; i < 16; i++){
    if (i >= uBoxCount) break;
    vec3 c = uBoxA[i].xyz;
    vec3 h = vec3(uBoxA[i].w, uBoxB[i].x, uBoxB[i].y);
    vec3 d = h - abs(wp - c);
    float inside = min(min(d.x, d.y), d.z);
    if (inside <= 0.0) continue;
    float od = 1e4;
    if (uBoxB[i].z > 0.5) od = min(od, d.x);
    if (uBoxB[i].w > 0.5) od = min(od, d.z);
    float k = smoothstep(0.0, 1.2, od);
    float m = mix(0.62, 0.35, k);
    float edge = smoothstep(0.0, 0.3, inside);
    mul = min(mul, mix(1.0, m, edge));
  }
  return mul;
}

bool insideInterior(vec3 wp){
  for (int i = 0; i < 16; i++){
    if (i >= uBoxCount) break;
    vec3 c = uBoxA[i].xyz;
    vec3 h = vec3(uBoxA[i].w, uBoxB[i].x, uBoxB[i].y);
    vec3 d = h - abs(wp - c);
    if (min(min(d.x, d.y), d.z) > 0.0) return true;
  }
  return false;
}
`;

// Wetness. Requires NOISE_GLSL + INTERIOR_GLSL first.
// returns vec3(wet, puddle, skyExposure)
export const WET_GLSL = `
uniform float uWet;
uniform float uTime;

vec3 wetInfo(vec3 wp, vec3 wn){
  float inside = interiorAmount(wp);
  float up = smoothstep(0.25, 0.75, wn.y);
  float wall = 1.0 - abs(wn.y);
  float sky = (1.0 - inside) * clamp(up * 0.9 + wall * 0.35, 0.0, 1.0);
  float pud = smoothstep(0.52, 0.72, wxFbm2(wp.xz * 0.33 + 11.0)) * up
            * (1.0 - smoothstep(0.0, 0.3, wp.y)) * (1.0 - inside);
  return vec3(clamp(uWet * sky, 0.0, 1.0), clamp(pud * uWet, 0.0, 1.0), sky);
}
`;

// ------------------------------------------------------------- helpers ---
export function getSharedUniforms(gfx) {
  const S = (gfx && gfx.shared) || (gfx && (gfx.shared = {})) || {};
  const def = (k, v) => { if (!S[k]) S[k] = { value: v }; return S[k]; };
  def('uTime', 0);
  def('uWet', 1);
  def('uBoxCount', 0);
  if (!S.uBoxA) S.uBoxA = { value: Array.from({ length: 16 }, () => new THREE.Vector4()) };
  if (!S.uBoxB) S.uBoxB = { value: Array.from({ length: 16 }, () => new THREE.Vector4()) };
  def('uSunView', new THREE.Vector3(0, 1, 0));
  def('uSunColor', new THREE.Vector3(1, 0.8, 0.6));
  def('uFlash', 0);
  def('uLampLevel', 0);
  def('uWindowLevel', 0);
  def('uSkyReflect', new THREE.Vector3(0.5, 0.6, 0.7));
  return S;
}

function normTextures(t) {
  t = t || {};
  const albedo = t.albedo || t.albedoArray || t.color || t.diffuse || null;
  const detail = t.detail || t.detailArray || t.normal || null;
  let sizes = t.sizes || t.size || t.tileSize || t.tile || null;
  let count = t.count || t.layers || (sizes ? sizes.length : 0);
  if (!sizes) sizes = [1.0];
  const arr = new Float32Array(32);
  const last = sizes[sizes.length - 1] || 1.0;
  for (let i = 0; i < 32; i++) arr[i] = sizes[i] !== undefined ? sizes[i] : last;
  return { albedo, detail, sizes: arr, count: Math.max(1, Math.min(32, count | 0)) };
}

function normSigns(s) {
  if (!s) return null;
  if (s.isTexture) return { atlas: s };
  return { atlas: s.atlas || s.map || s.texture || s.diffuse || null };
}

const KIND_INDEX = { office: 1, apartment: 2, shop: 3, hospital: 4, default: 0 };

// ------------------------------------------------------------- class -----
export class WorldMaterials {
  constructor(gfx, textures, signs) {
    this.gfx = gfx;
    this.S = getSharedUniforms(gfx);
    this.tex = normTextures(textures);
    this.signs = normSigns(signs);
    this._cache = new Map();
    this._all = [];

    this.world = this._makeWorld();
    this.glass = this._makeGlass();
    this.sign = this._makeSign(false, 0x000000);
    this.signGlow = (color) => this._makeSign(true, color === undefined ? 0xffffff : color);
    this.tarmark = this._makeTarmark();
    this.foliage = this._makeFoliage();
    this.cable = this._makeCable();
    this.chain = this._makeChain();
    this.lampGlow = (color, strength) => this._makeLampGlow(color === undefined ? 0xffaa55 : color, strength === undefined ? 3 : strength);
    this.window = (kind) => this._makeWindow(kind);
  }

  _track(m) { this._all.push(m); return m; }

  // ---------------------------------------------------------- world -----
  _makeWorld() {
    const S = this.S, T = this.tex;
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.85, metalness: 0.0,
      vertexColors: true, side: THREE.FrontSide, shadowSide: THREE.DoubleSide,
      envMapIntensity: 1.0,
    });
    mat.name = 'wx-world';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uAlbedo = { value: T.albedo };
      shader.uniforms.uDetail = { value: T.detail };
      shader.uniforms.uSizes = { value: T.sizes };
      shader.uniforms.uLayerCount = { value: T.count };
      shader.uniforms.uBump = { value: 1.0 };
      shader.uniforms.uDetailRes = { value: 512.0 };
      shader.uniforms.uTime = S.uTime;
      shader.uniforms.uWet = S.uWet;
      shader.uniforms.uBoxA = S.uBoxA;
      shader.uniforms.uBoxB = S.uBoxB;
      shader.uniforms.uBoxCount = S.uBoxCount;

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `
          #include <common>
          attribute float aLayer;
          varying vec3 vWPos;
          varying vec3 vWNrm;
          varying vec2 vUvW;
          flat varying float vLayer;
          varying vec4 vColW;
        `)
        .replace('#include <begin_vertex>', `
          #include <begin_vertex>
          vUvW = uv;
          vLayer = aLayer;
          #ifdef USE_COLOR_ALPHA
            vColW = color;
          #elif defined( USE_COLOR )
            vColW = vec4(color, 1.0);
          #else
            vColW = vec4(1.0);
          #endif
        `)
        .replace('#include <worldpos_vertex>', `
          #include <worldpos_vertex>
          vec4 wxW4 = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            wxW4 = instanceMatrix * wxW4;
          #endif
          wxW4 = modelMatrix * wxW4;
          vWPos = wxW4.xyz;
          vec3 wxWN = objectNormal;
          #ifdef USE_INSTANCING
            wxWN = mat3(instanceMatrix) * wxWN;
          #endif
          vWNrm = normalize(mat3(modelMatrix) * wxWN);
        `);

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `
          #include <common>
          ${NOISE_GLSL}
          ${INTERIOR_GLSL}
          ${WET_GLSL}
          uniform sampler2DArray uAlbedo;
          uniform sampler2DArray uDetail;
          uniform float uSizes[32];
          uniform int uLayerCount;
          uniform float uBump;
          uniform float uDetailRes;
          varying vec3 vWPos;
          varying vec3 vWNrm;
          varying vec2 vUvW;
          flat varying float vLayer;
          varying vec4 vColW;
        `)
        .replace('#include <map_fragment>', `
          int wxLayer = clamp(int(vLayer + 0.5), 0, uLayerCount - 1);
          float wxLf = float(wxLayer);
          float wxTile = max(uSizes[wxLayer], 0.001);
          vec2 wxMuv = vUvW / wxTile;

          // derivatives outside any branch so the LOD / mips are well defined
          vec2 wxMuvDx = dFdx(wxMuv);
          vec2 wxMuvDy = dFdy(wxMuv);
          vec4 wxA0 = texture(uAlbedo, vec3(wxMuv, wxLf));
          vec3 wxAlb = wxToLinear(wxA0.rgb);
          /* baked albedos average 0.03..0.15 linear, far too dark for a sunlit
             street: lift before the vertex tint, clamped so nothing blows out */
          wxAlb = min(wxAlb * 1.7, vec3(0.85));
          // GLSL ES 3.00 has no textureGrad for sampler2DArray: derive the LOD by hand.
          float wxLodW = log2(max(max(length(wxMuvDx), length(wxMuvDy)) * uDetailRes, 1.0));
          vec4 wxD0 = textureLod(uDetail, vec3(wxMuv, wxLf), wxLodW);
          float wxHeight = wxD0.r;
          float wxRoughMod = wxD0.g;
          float wxDetailAO = wxD0.b;
          float wxDetailAlb = wxD0.a;

          // pixel footprint in detail texels; fade sub-pixel bump to stop sparkle
          float wxFoot = length(vec2(length(wxMuvDx), length(wxMuvDy))) * uDetailRes;
          float wxBumpFade = 1.0 - smoothstep(0.75, 2.5, wxFoot);

          // low-frequency tone breakup: rotated uv at 0.27x
          vec2 wxRot = vec2(0.8910, 0.4540);
          vec2 wxLuv = vec2(wxMuv.x * wxRot.x - wxMuv.y * wxRot.y,
                            wxMuv.x * wxRot.y + wxMuv.y * wxRot.x) * 0.27;
          vec3 wxLow = texture(uAlbedo, vec3(wxLuv, wxLf)).rgb;
          float wxLowL = dot(wxLow, vec3(0.299, 0.587, 0.114));
          wxAlb *= mix(1.0, 0.55 + 0.9 * wxLowL, 0.6);

          // macro world-space tint
          float wxMacro = wxFbm2(vWPos.xz * 0.07 + vWPos.y * 0.05);
          wxAlb *= mix(vec3(0.82, 0.86, 0.92), vec3(1.06, 1.0, 0.94), wxMacro);

          // vertex tint (sRGB) + grime
          vec3 wxTint = wxToLinear(vColW.rgb);
          float wxGrimeV = clamp(1.0 - vColW.a, 0.0, 1.0);
          wxAlb *= wxTint;
          wxAlb *= 0.6 + 0.8 * wxDetailAlb;

          vec3 wxN = normalize(vWNrm);
          float wxUp = wxN.y;
          float wxWall = 1.0 - abs(wxUp);

          // grime rising from the ground
          float wxGround = (1.0 - smoothstep(0.0, 0.8, vWPos.y)) * (0.55 + 0.45 * wxFbm2(vWPos.xz * 1.7));
          wxAlb *= 1.0 - 0.45 * wxGround;

          // dark below horizontal edges
          float wxUnder = 1.0 - smoothstep(-0.6, 0.1, wxUp);
          wxAlb *= 1.0 - 0.35 * wxUnder * (0.5 + 0.5 * wxFbm2(vWPos.xz * 2.3 + vWPos.y));

          // vertical rain streaks on walls
          float wxStreak = smoothstep(0.45, 0.85, wxFbm2(vec2((vWPos.x + vWPos.z) * 1.9, vWPos.y * 0.11))) * wxWall;
          wxAlb *= 1.0 - 0.35 * wxStreak;

          // moss on up-facing ledges
          float wxMoss = smoothstep(0.55, 0.95, wxUp) * smoothstep(0.4, 0.8, wxFbm2(vWPos.xz * 0.9 + 3.0));
          wxAlb = mix(wxAlb, wxAlb * vec3(0.55, 0.72, 0.42), wxMoss * 0.7);

          // soot
          float wxSoot = smoothstep(0.55, 0.9, wxFbm2(vWPos.xz * 0.5 + vWPos.y * 0.3 + 7.0)) * (1.0 - wxUp) * 0.5;
          wxAlb *= 1.0 - wxSoot;

          // vertex grime
          wxAlb *= 1.0 - 0.5 * wxGrimeV;

          // wetness
          vec3 wxWi = wetInfo(vWPos, wxN);
          float wxWet = wxWi.x;
          float wxPud = wxWi.y;
          wxAlb *= mix(1.0, mix(0.75, 0.45, wxWet), wxWet);

          // puddle: flat normal + ripple
          if (wxPud > 0.001) {
            vec2 wxRp = vWPos.xz;
            float wxT = uTime;
            vec2 wxG = vec2(
              cos(wxRp.x * 9.0 + wxT * 2.1) * 4.5 + cos((wxRp.x + wxRp.y) * 6.0 + wxT * 1.3) * 3.0,
              cos(wxRp.y * 11.0 - wxT * 1.7) * 5.5 + cos((wxRp.x + wxRp.y) * 6.0 + wxT * 1.3) * 3.0
            );
            vec3 wxRip = normalize(vec3(-wxG.x * 0.012, 1.0, -wxG.y * 0.012));
            wxN = normalize(mix(wxN, wxRip, wxPud));
          }

          diffuseColor.rgb = wxAlb;
          diffuseColor.a = 1.0;
        `)
        .replace('#include <color_fragment>', '')
        .replace('#include <roughnessmap_fragment>', `
          float roughnessFactor = clamp(0.85 + (wxRoughMod - 0.5) * 0.5, 0.05, 1.0);
          roughnessFactor = clamp(roughnessFactor + (1.0 - wxBumpFade) * 0.18, 0.05, 1.0);
          roughnessFactor = mix(roughnessFactor, 0.12, wxWet);
          roughnessFactor = mix(roughnessFactor, 0.03, wxPud);
        `)
        .replace('#include <metalnessmap_fragment>', `
          float metalnessFactor = 0.0;
        `)
        .replace('#include <normal_fragment_begin>', `
          float faceDirection = gl_FrontFacing ? 1.0 : -1.0;
          vec3 normal = normalize((viewMatrix * vec4(wxN, 0.0)).xyz) * faceDirection;
          vec3 nonPerturbedNormal = normal;
        `)
        .replace('#include <normal_fragment_maps>', `
          vec3 wxDp1 = dFdx(vWPos);
          vec3 wxDp2 = dFdy(vWPos);
          vec2 wxDu1 = dFdx(wxMuv);
          vec2 wxDu2 = dFdy(wxMuv);
          float wxDet = wxDu1.x * wxDu2.y - wxDu2.x * wxDu1.y;
          float wxSgn = wxDet < 0.0 ? -1.0 : 1.0;
          vec3 wxT = wxDp1 * wxDu2.y - wxDp2 * wxDu1.y;
          vec3 wxB = wxDp2 * wxDu1.x - wxDp1 * wxDu2.x;
          float wxTl = length(wxT); float wxBl = length(wxB);
          wxT = wxTl > 1e-8 ? wxT / wxTl : vec3(1.0, 0.0, 0.0);
          wxB = wxBl > 1e-8 ? wxB / wxBl : vec3(0.0, 0.0, 1.0);
          wxT = normalize(wxT - wxN * dot(wxN, wxT));
          wxB = normalize(wxB - wxN * dot(wxN, wxB) - wxT * dot(wxT, wxB));
          float wxHx = dFdx(wxHeight) * wxSgn;
          float wxHy = dFdy(wxHeight) * wxSgn;
          vec3 wxGrad = wxT * wxHx + wxB * wxHy;
          float wxGl = length(wxGrad);
          wxGrad *= min(1.0, 1.5 / max(wxGl, 1e-5));
          vec3 wxPert = normalize(wxN - wxGrad * uBump * 2.0 * wxBumpFade);
          normal = normalize((viewMatrix * vec4(wxPert, 0.0)).xyz) * faceDirection;
          nonPerturbedNormal = normalize((viewMatrix * vec4(wxN, 0.0)).xyz) * faceDirection;
          // geometric specular AA (Tokuyoshi / Kaplanyan)
          vec3 wxNdX = dFdx(normal);
          vec3 wxNdY = dFdy(normal);
          float wxVar = dot(wxNdX, wxNdX) + dot(wxNdY, wxNdY);
          float wxR2 = roughnessFactor * roughnessFactor + min(2.0 * wxVar, 0.18);
          roughnessFactor = clamp(sqrt(wxR2), 0.03, 1.0);
        `)
        .replace('#include <aomap_fragment>', `
          float wxAO = clamp(wxDetailAO, 0.0, 1.0);
          reflectedLight.indirectDiffuse *= wxAO;
          reflectedLight.indirectSpecular *= wxAO;
          reflectedLight.directDiffuse *= mix(1.0, wxAO, 0.25);
          reflectedLight.directSpecular *= mix(1.0, wxAO, 0.25);
        `)
        .replace('#include <lights_fragment_end>', `
          #include <lights_fragment_end>
          float wxIMul = interiorMul(vWPos);
          reflectedLight.indirectDiffuse *= wxIMul;
          reflectedLight.indirectSpecular *= wxIMul;
        `);
    };
    mat.customProgramCacheKey = () => 'wx-world-v2';
    return this._track(mat);
  }

  // --------------------------------------------------------- window -----
  _makeWindow(kind) {
    const S = this.S;
    const ki = KIND_INDEX[kind] !== undefined ? KIND_INDEX[kind] : 0;
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.08, metalness: 0.0,
      side: THREE.FrontSide, shadowSide: THREE.DoubleSide, envMapIntensity: 1.4,
    });
    mat.name = 'wx-window-' + kind;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = S.uTime;
      shader.uniforms.uKind = { value: ki };
      shader.uniforms.uWindowLevel = S.uWindowLevel;
      shader.uniforms.uSkyReflect = S.uSkyReflect;

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `
          #include <common>
          attribute float aSeed;
          varying vec3 vWPos;
          varying vec3 vWNrm;
          varying vec2 vUvW;
          varying float vSeed;
        `)
        .replace('#include <begin_vertex>', `
          #include <begin_vertex>
          vUvW = uv;
          vSeed = aSeed;
        `)
        .replace('#include <worldpos_vertex>', `
          #include <worldpos_vertex>
          vec4 wxW4 = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            wxW4 = instanceMatrix * wxW4;
          #endif
          wxW4 = modelMatrix * wxW4;
          vWPos = wxW4.xyz;
          vec3 wxWN = objectNormal;
          #ifdef USE_INSTANCING
            wxWN = mat3(instanceMatrix) * wxWN;
          #endif
          vWNrm = normalize(mat3(modelMatrix) * wxWN);
        `);

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `
          #include <common>
          ${NOISE_GLSL}
          uniform float uTime;
          uniform float uKind;
          uniform float uWindowLevel;
          uniform vec3 uSkyReflect;
          varying vec3 vWPos;
          varying vec3 vWNrm;
          varying vec2 vUvW;
          varying float vSeed;

          float wxVoronoiEdge(vec2 x){
            vec2 n = floor(x); vec2 f = fract(x);
            float md = 8.0; float md2 = 8.0;
            for (int j = -1; j <= 1; j++){
              for (int i = -1; i <= 1; i++){
                vec2 g = vec2(float(i), float(j));
                vec2 o = vec2(wxHash21(n + g), wxHash21(n + g + 17.0));
                vec2 r = g + o - f;
                float d = dot(r, r);
                if (d < md){ md2 = md; md = d; } else if (d < md2){ md2 = d; }
              }
            }
            return sqrt(md2) - sqrt(md);
          }

          vec3 wxRoomShade(vec3 hit, int face, float seed, float lit, float flick){
            float roomId = floor(seed * 14.0);
            vec3 wallCol = mix(vec3(0.14, 0.13, 0.12), vec3(0.22, 0.19, 0.15), wxHash11(roomId * 2.3 + 1.0));
            if (uKind > 0.5 && uKind < 1.5) wallCol = mix(wallCol, vec3(0.16, 0.18, 0.17), 0.4);
            else if (uKind > 1.5 && uKind < 2.5) wallCol = mix(wallCol, vec3(0.20, 0.17, 0.13), 0.4);
            else if (uKind > 2.5 && uKind < 3.5) wallCol = mix(wallCol, vec3(0.18, 0.20, 0.18), 0.4);
            else if (uKind > 3.5) wallCol = mix(wallCol, vec3(0.16, 0.20, 0.18), 0.5);

            vec3 lightPos = vec3(0.0, 1.2, -2.0);
            float d = length(hit - lightPos);
            float atten = 1.0 / (1.0 + 0.5 * d * d);
            vec3 warm = vec3(1.0, 0.72, 0.42);
            vec3 col = wallCol * vec3(0.05, 0.06, 0.08) * (1.0 - 0.5 * lit);
            col += wallCol * warm * atten * 5.0 * lit * flick;

            if (face == 0) {
              vec2 bp = hit.xy;
              float paint = step(abs(bp.x - (wxHash11(roomId * 3.1) - 0.5) * 1.6), 0.35) * step(abs(bp.y - 0.1), 0.25);
              col *= 1.0 - 0.5 * paint;
              float win = step(abs(bp.x - 0.9), 0.2) * step(abs(bp.y - 0.2), 0.35);
              col += vec3(0.25, 0.35, 0.55) * win * 0.4 * (1.0 - lit);
            } else if (face == 3) {
              float rug = step(abs(hit.x), 0.7) * step(abs(hit.z + 1.8), 0.7);
              col *= 1.0 - 0.45 * rug;
              float board = step(0.5, fract(hit.x * 4.0)) * 0.1;
              col *= 1.0 - board;
            } else if (face == 1 || face == 2) {
              float curtain = 1.0 - smoothstep(0.0, 0.6, abs(hit.z + 0.25));
              col *= 1.0 - 0.45 * curtain;
              float pic = step(abs(hit.y - 0.2), 0.2) * step(abs(hit.z + 2.0), 0.3);
              col *= 1.0 - 0.4 * pic;
            } else if (face == 4) {
              float fix = 1.0 - smoothstep(0.0, 0.25, length(hit.xz - lightPos.xz));
              col += warm * fix * 3.0 * lit * flick;
            }
            return col;
          }
        `)
        .replace('#include <map_fragment>', `
          vec3 wxN = normalize(vWNrm);
          vec3 wxDp1 = dFdx(vWPos);
          vec3 wxDp2 = dFdy(vWPos);
          vec2 wxDu1 = dFdx(vUvW);
          vec2 wxDu2 = dFdy(vUvW);
          vec3 wxT = wxDp1 * wxDu2.y - wxDp2 * wxDu1.y;
          float wxTl = length(wxT);
          wxT = wxTl > 1e-8 ? wxT / wxTl : vec3(1.0, 0.0, 0.0);
          wxT = normalize(wxT - wxN * dot(wxN, wxT));
          vec3 wxB = normalize(cross(wxN, wxT));

          vec3 wxRay = normalize(vWPos - cameraPosition);
          vec3 wxP = vec3(vUvW.x, vUvW.y, 0.0);
          vec3 wxRd = vec3(dot(wxRay, wxT), dot(wxRay, wxB), dot(wxRay, wxN));
          if (wxRd.z > -0.02) wxRd.z = -0.02;
          wxRd = normalize(wxRd);

          vec3 wxBmin = vec3(-2.0, -1.5, -4.0);
          vec3 wxBmax = vec3(2.0, 1.5, 0.0);
          vec3 wxInv = 1.0 / wxRd;
          vec3 wxT0 = (wxBmin - wxP) * wxInv;
          vec3 wxT1 = (wxBmax - wxP) * wxInv;
          vec3 wxTmin = min(wxT0, wxT1);
          vec3 wxTmax = max(wxT0, wxT1);
          float wxTf = min(min(wxTmax.x, wxTmax.y), wxTmax.z);
          vec3 wxHit = wxP + wxRd * wxTf;
          int wxFace = 0;
          float wxBest = wxTmax.z;
          if (wxTmax.x < wxBest) { wxBest = wxTmax.x; wxFace = (wxRd.x > 0.0) ? 2 : 1; }
          if (wxTmax.y < wxBest) { wxBest = wxTmax.y; wxFace = (wxRd.y > 0.0) ? 4 : 3; }

          float wxSeed = vSeed;
          float wxRoomId = floor(wxSeed * 14.0);
          float wxLit = (wxRoomId < 0.5) ? uWindowLevel : 0.0;
          float wxFlick = 1.0;
          if (wxLit > 0.5) {
            float wxPh = wxSeed * 100.0;
            wxFlick = 0.8 + 0.2 * sin(uTime * 11.0 + wxPh) * sin(uTime * 6.7 + wxPh * 2.0);
            float wxDrop = wxHash11(floor(uTime * 3.0) + wxPh);
            wxFlick *= step(0.15, wxDrop);
          }

          vec3 wxRoom = wxRoomShade(wxHit, wxFace, wxSeed, wxLit, wxFlick);

          // dirty glass
          float wxDirt = wxFbm2(vUvW * 2.5 + wxSeed * 30.0);
          float wxStreak = smoothstep(0.55, 0.9, wxFbm2(vec2(vUvW.x * 6.0, vUvW.y * 0.4) + wxSeed * 50.0));
          float wxDirtAmt = clamp(wxDirt * 0.5 + wxStreak * 0.6, 0.0, 1.0);

          // cracks
          float wxCrack = 0.0;
          float wxCracked = step(0.7, wxHash11(wxRoomId * 5.3 + 2.0));
          if (wxCracked > 0.5) {
            float wxEdge = wxVoronoiEdge(vUvW * 1.5 + wxSeed * 20.0);
            wxCrack = 1.0 - smoothstep(0.0, 0.05, wxEdge);
          }

          // broken-out hole
          float wxBroken = step(0.85, wxHash11(wxRoomId * 7.7 + 3.0));
          float wxHole = 0.0;
          if (wxBroken > 0.5) {
            wxHole = smoothstep(0.55, 0.65, wxFbm2(vUvW * 3.0 + wxSeed * 40.0));
          }

          vec3 wxCol = wxRoom;
          wxCol *= 1.0 - 0.55 * wxDirtAmt;
          wxCol += wxCrack * 0.25;
          wxCol = mix(wxCol, wxRoom * 0.6, wxHole);
          wxCol *= vec3(0.9, 0.95, 1.0);
          float wxFresW = pow(1.0 - abs(dot(normalize(vWNrm), normalize(cameraPosition - vWPos))), 3.0);
          wxCol += uSkyReflect * wxFresW * (1.0 - wxLit) * 0.85;

          diffuseColor.rgb = wxCol;
          diffuseColor.a = 1.0;
        `)
        .replace('#include <color_fragment>', '')
        .replace('#include <roughnessmap_fragment>', `float roughnessFactor = 0.08;`)
        .replace('#include <metalnessmap_fragment>', `float metalnessFactor = 0.0;`)
        .replace('#include <normal_fragment_begin>', `
          float faceDirection = gl_FrontFacing ? 1.0 : -1.0;
          vec3 normal = normalize((viewMatrix * vec4(vWNrm, 0.0)).xyz) * faceDirection;
          vec3 nonPerturbedNormal = normal;
        `)
        .replace('#include <lights_fragment_end>', `
          #include <lights_fragment_end>
          reflectedLight.indirectDiffuse *= 0.15;
        `);
    };
    mat.customProgramCacheKey = () => 'wx-window-v1';
    return this._track(mat);
  }

  // ---------------------------------------------------------- glass -----
  _makeGlass() {
    const S = this.S;
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.08, metalness: 0.0,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      envMapIntensity: 1.5,
    });
    mat.name = 'wx-glass';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = S.uTime;
      shader.uniforms.uWet = S.uWet;
      shader.uniforms.uBoxA = S.uBoxA;
      shader.uniforms.uBoxB = S.uBoxB;
      shader.uniforms.uBoxCount = S.uBoxCount;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `
          #include <common>
          varying vec3 vWPos;
          varying vec3 vWNrm;
        `)
        .replace('#include <worldpos_vertex>', `
          #include <worldpos_vertex>
          vec4 wxW4 = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            wxW4 = instanceMatrix * wxW4;
          #endif
          wxW4 = modelMatrix * wxW4;
          vWPos = wxW4.xyz;
          vec3 wxWN = objectNormal;
          #ifdef USE_INSTANCING
            wxWN = mat3(instanceMatrix) * wxWN;
          #endif
          vWNrm = normalize(mat3(modelMatrix) * wxWN);
        `);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `
          #include <common>
          ${NOISE_GLSL}
          ${INTERIOR_GLSL}
          ${WET_GLSL}
          varying vec3 vWPos;
          varying vec3 vWNrm;
        `)
        .replace('#include <map_fragment>', `
          vec3 wxN = normalize(vWNrm);
          vec3 wxV = normalize(cameraPosition - vWPos);
          float wxFres = pow(1.0 - abs(dot(wxN, wxV)), 5.0);
          float wxDirt = wxFbm2(vWPos.xz * 3.0 + vWPos.y * 2.0);
          float wxA = mix(0.12, 0.7, wxFres);
          wxA = clamp(wxA + wxDirt * 0.15, 0.0, 0.9);
          diffuseColor.a = wxA;
          diffuseColor.rgb = vec3(0.85, 0.9, 0.95) * (1.0 - wxDirt * 0.3);
        `)
        .replace('#include <color_fragment>', '')
        .replace('#include <roughnessmap_fragment>', `float roughnessFactor = 0.08;`)
        .replace('#include <metalnessmap_fragment>', `float metalnessFactor = 0.0;`)
        .replace('#include <normal_fragment_begin>', `
          float faceDirection = gl_FrontFacing ? 1.0 : -1.0;
          vec3 normal = normalize((viewMatrix * vec4(vWNrm, 0.0)).xyz) * faceDirection;
          vec3 nonPerturbedNormal = normal;
        `);
    };
    mat.customProgramCacheKey = () => 'wx-glass-v1';
    return this._track(mat);
  }

  // ---------------------------------------------------------- sign ------
  _makeSign(glow, color) {
    const atlas = this.signs ? this.signs.atlas : null;
    const mat = new THREE.MeshStandardMaterial({
      map: atlas, transparent: true, alphaTest: 0.02,
      roughness: 0.6, metalness: 0.0,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      side: THREE.DoubleSide, depthWrite: true,
    });
    mat.name = glow ? 'wx-signGlow' : 'wx-sign';
    if (glow) {
      mat.emissive = new THREE.Color(color);
      mat.emissiveMap = atlas;
      mat.emissiveIntensity = 2.0;
      const S = this.S;
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uLampLevel = S.uLampLevel;
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform float uLampLevel;')
          .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          totalEmissiveRadiance *= (0.08 + 0.92 * uLampLevel);
        `);
      };
    }
    mat.customProgramCacheKey = () => (glow ? 'wx-signGlow-v1' : 'wx-sign-v1');
    return this._track(mat);
  }

  _makeTarmark() {
    const S = this.S;
    const atlas = this.signs ? this.signs.atlas : null;
    const mat = new THREE.MeshStandardMaterial({
      map: atlas, transparent: true, alphaTest: 0.02,
      roughness: 0.6, metalness: 0.0,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      side: THREE.DoubleSide, depthWrite: true,
    });
    mat.name = 'wx-tarmark';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWet = S.uWet;
      shader.uniforms.uTime = S.uTime;
      shader.uniforms.uBoxA = S.uBoxA;
      shader.uniforms.uBoxB = S.uBoxB;
      shader.uniforms.uBoxCount = S.uBoxCount;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;\n`)
        .replace('#include <worldpos_vertex>', `
          #include <worldpos_vertex>
          vec4 wxW4 = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            wxW4 = instanceMatrix * wxW4;
          #endif
          wxW4 = modelMatrix * wxW4;
          vWPos = wxW4.xyz;
          vec3 wxWN = objectNormal;
          #ifdef USE_INSTANCING
            wxWN = mat3(instanceMatrix) * wxWN;
          #endif
          vWNrm = normalize(mat3(modelMatrix) * wxWN);
        `);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `
          #include <common>
          ${NOISE_GLSL}
          ${INTERIOR_GLSL}
          ${WET_GLSL}
          varying vec3 vWPos;
          varying vec3 vWNrm;
        `)
        .replace('#include <map_fragment>', `
          vec4 wxT = texture2D(map, vMapUv);
          diffuseColor *= wxT;
          vec3 wxN = normalize(vWNrm);
          vec3 wxWi = wetInfo(vWPos, wxN);
          float wxWet = wxWi.x;
          diffuseColor.rgb *= mix(1.0, 0.55, wxWet);
        `)
        .replace('#include <roughnessmap_fragment>', `
          float roughnessFactor = mix(0.6, 0.1, wxWet);
        `);
    };
    mat.customProgramCacheKey = () => 'wx-tarmark-v1';
    return this._track(mat);
  }

  // ------------------------------------------------------- foliage ------
  _makeFoliage() {
    const S = this.S;
    const tex = this._bakeFoliage();
    const mat = new THREE.MeshStandardMaterial({
      map: tex, alphaTest: 0.4, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide,
      roughness: 0.85, metalness: 0.0, transparent: false,
    });
    mat.name = 'wx-foliage';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = S.uTime;
      shader.uniforms.uSunView = S.uSunView;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `
          #include <common>
          uniform float uTime;
          varying vec3 vWPos;
          varying vec3 vWNrm;
          varying vec2 vUvF;
        `)
        .replace('#include <begin_vertex>', `
          #include <begin_vertex>
          vUvF = uv;
          float wxH = uv.y;
          float wxSway = sin(uTime * 1.7 + position.y * 2.0 + position.x * 0.5) * 0.06
                       + sin(uTime * 3.1 + position.z * 1.3) * 0.03;
          transformed.x += wxSway * wxH;
          transformed.z += wxSway * 0.6 * wxH;
        `)
        .replace('#include <worldpos_vertex>', `
          #include <worldpos_vertex>
          vec4 wxW4 = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            wxW4 = instanceMatrix * wxW4;
          #endif
          wxW4 = modelMatrix * wxW4;
          vWPos = wxW4.xyz;
          vec3 wxWN = objectNormal;
          #ifdef USE_INSTANCING
            wxWN = mat3(instanceMatrix) * wxWN;
          #endif
          vWNrm = normalize(mat3(modelMatrix) * wxWN);
        `);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `
          #include <common>
          uniform vec3 uSunView;
          varying vec3 vWPos;
          varying vec3 vWNrm;
          varying vec2 vUvF;
        `)
        .replace('#include <map_fragment>', `
          vec4 wxT = texture2D(map, vUvF);
          diffuseColor *= wxT;
          vec3 wxVv = normalize(vViewPosition);
          float wxBack = pow(max(dot(-wxVv, normalize(uSunView)), 0.0), 2.0);
          diffuseColor.rgb += diffuseColor.rgb * wxBack * 0.35;
        `)
        .replace('#include <roughnessmap_fragment>', `float roughnessFactor = 0.85;`)
        .replace('#include <metalnessmap_fragment>', `float metalnessFactor = 0.0;`);
    };
    mat.customProgramCacheKey = () => 'wx-foliage-v1';
    return this._track(mat);
  }

  _bakeFoliage() {
    const S = 512;
    const canvas = document.createElement('canvas');
    canvas.width = S; canvas.height = S;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, S, S);
    const rng = new Rng(0xC0FFEE);
    const tw = S / 3;

    // tile 0 — grass blades
    for (let i = 0; i < 240; i++) {
      const x = rng.range(0, tw);
      const h = rng.range(0.3, 1.0) * S;
      const w = rng.range(1, 3);
      const c = rng.range(0.2, 0.5);
      const g = ctx.createLinearGradient(0, S, 0, S - h);
      g.addColorStop(0, `rgb(${20 + c * 40 | 0},${40 + c * 60 | 0},${15 + c * 20 | 0})`);
      g.addColorStop(1, `rgb(${60 + c * 80 | 0},${90 + c * 80 | 0},${30 + c * 40 | 0})`);
      ctx.strokeStyle = g;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(x, S);
      ctx.quadraticCurveTo(x + rng.range(-20, 20), S - h * 0.6, x + rng.range(-30, 30), S - h);
      ctx.stroke();
    }

    // tile 1 — dead leaves
    for (let i = 0; i < 70; i++) {
      const x = tw + rng.range(0, tw);
      const y = rng.range(0, S);
      const r = rng.range(6, 16);
      const c = rng.range(0, 1);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rng.range(0, Math.PI * 2));
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
      g.addColorStop(0, `rgb(${140 + c * 60 | 0},${80 + c * 40 | 0},${20 + c * 20 | 0})`);
      g.addColorStop(1, `rgb(${70 + c * 30 | 0},${40 + c * 20 | 0},${10 + c * 10 | 0})`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, 0, r, r * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // tile 2 — ivy leaves
    for (let i = 0; i < 60; i++) {
      const x = tw * 2 + rng.range(0, tw);
      const y = rng.range(0, S);
      const r = rng.range(8, 20);
      const c = rng.range(0, 1);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rng.range(0, Math.PI * 2));
      ctx.fillStyle = `rgb(${20 + c * 30 | 0},${60 + c * 50 | 0},${20 + c * 20 | 0})`;
      ctx.beginPath();
      ctx.moveTo(0, r * 0.6);
      ctx.bezierCurveTo(-r, -r * 0.2, -r * 0.5, -r, 0, -r * 0.3);
      ctx.bezierCurveTo(r * 0.5, -r, r, -r * 0.2, 0, r * 0.6);
      ctx.fill();
      ctx.restore();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }

  // ---------------------------------------------------------- cable -----
  _makeCable() {
    const mat = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.9, metalness: 0.0 });
    mat.name = 'wx-cable';
    mat.customProgramCacheKey = () => 'wx-cable-v1';
    return this._track(mat);
  }

  // --------------------------------------------------------- chain ------
  _makeChain() {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x8a8f94, roughness: 0.5, metalness: 0.8,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    mat.name = 'wx-chain';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uChainScale = { value: 1.0 };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nvarying vec2 vUvC;\n`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvUvC = uv;\n`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `
          #include <common>
          uniform float uChainScale;
          varying vec2 vUvC;
        `)
        .replace('#include <map_fragment>', `
          vec2 wxP = vUvC * uChainScale;
          float wxA = wxP.x + wxP.y;
          float wxB = wxP.x - wxP.y;
          float wxLa = abs(fract(wxA) - 0.5);
          float wxLb = abs(fract(wxB) - 0.5);
          float wxWire = max(wxLa, wxLb);
          float wxAlpha = smoothstep(0.40, 0.48, wxWire);
          float wxFw = fwidth(wxWire);
          float wxFade = smoothstep(0.25, 0.6, wxFw);
          wxAlpha = mix(wxAlpha, 0.5, wxFade);
          diffuseColor.a = wxAlpha;
          diffuseColor.rgb = vec3(0.55, 0.58, 0.62);
        `)
        .replace('#include <color_fragment>', '')
        .replace('#include <roughnessmap_fragment>', `float roughnessFactor = 0.45;`)
        .replace('#include <metalnessmap_fragment>', `float metalnessFactor = 0.85;`);
    };
    mat.customProgramCacheKey = () => 'wx-chain-v1';
    return this._track(mat);
  }

  // ------------------------------------------------------ lampGlow ------
  _makeLampGlow(color, strength) {
    const S = this.S;
    const mat = new THREE.MeshStandardMaterial({
      color: 0x000000, emissive: new THREE.Color(color), emissiveIntensity: strength,
      roughness: 0.5, metalness: 0.0,
    });
    mat.name = 'wx-lampGlow';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uLampLevel = S.uLampLevel;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uLampLevel;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          totalEmissiveRadiance *= (0.08 + 0.92 * uLampLevel);
        `);
    };
    mat.customProgramCacheKey = () => 'wx-lampGlow-v1';
    return this._track(mat);
  }

  dispose() {
    for (const m of this._all) m.dispose();
    this._all.length = 0;
  }
}
