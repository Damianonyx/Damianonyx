import * as THREE from '../../vendor/three.module.js';
import { NOISE_GLSL, INTERIOR_GLSL, WET_GLSL, getSharedUniforms } from './materials.js';

/* =========================================================================
   LAST EXTRACTION — surface PBR materials for all baked models
   (characters, weapons, vehicles, props).
   One program for every character instance; per-character uniforms only.
   ========================================================================= */

const MAT = {
  SKIN: 0, ROT: 1, FLESH: 2, RIPSTOP: 3, CAMO: 4, CORDURA: 5, DENIM: 6,
  KNIT: 7, LEATHER: 8, RUBBER: 9, POLYMER: 10, GUNMETAL: 11, PAINT: 12,
  RUST: 13, GLASS: 14, HAIR: 15, BONE: 16, CONCRETE: 17, WOOD: 18,
  MEMBRANE: 19, EMISSIVE: 20, CLOTH: 21,
};

// per-material detail-normal strength
const BUMP_STRENGTH = [
  0.35, 0.50, 0.30, 0.80, 0.80, 1.00, 0.70, 0.80, 0.50, 0.40,
  0.40, 0.25, 0.30, 0.90, 0.10, 0.60, 0.30, 0.80, 0.60, 0.40,
  0.00, 0.80,
];

// Normalise a caller-supplied tint into a [r, g, b] array.
// Accepts null, a hex number (0x8a7a66), a THREE.Color, [r, g, b] or {r, g, b}.
// Hex numbers are converted with new THREE.Color(hex) (linear). The result is
// normalised so the largest channel is 1 and then mixed 45 % with white: the
// baked models already carry their own colours, so the tint may only shift the
// hue, never darken. Anything non-finite falls back to [1, 1, 1].
function toTint(t) {
  let r = 1, g = 1, b = 1;
  if (t !== null && t !== undefined) {
    if (typeof t === 'number') {
      if (Number.isFinite(t)) {
        const c = new THREE.Color(t);
        r = c.r; g = c.g; b = c.b;
      }
    } else if (typeof t === 'object') {
      if (t.isColor) {
        r = t.r; g = t.g; b = t.b;
      } else if (Array.isArray(t) || t instanceof Float32Array) {
        r = t[0]; g = t[1]; b = t[2];
      } else {
        r = t.r; g = t.g; b = t.b;
      }
    }
  }
  if (!Number.isFinite(r)) r = 1;
  if (!Number.isFinite(g)) g = 1;
  if (!Number.isFinite(b)) b = 1;
  const mx = Math.max(r, g, b);
  if (mx > 1e-6) { r /= mx; g /= mx; b /= mx; }
  r = r + (1 - r) * 0.45;
  g = g + (1 - g) * 0.45;
  b = b + (1 - b) * 0.45;
  return [r, g, b];
}

function normDetailSize(d) {
  const arr = new Float32Array(32);
  if (typeof d === 'number') { for (let i = 0; i < 32; i++) arr[i] = d; return arr; }
  if (Array.isArray(d) || d instanceof Float32Array) {
    const last = d.length ? d[d.length - 1] : 1.0;
    for (let i = 0; i < 32; i++) arr[i] = d[i] !== undefined ? d[i] : last;
    return arr;
  }
  for (let i = 0; i < 32; i++) arr[i] = 1.0;
  return arr;
}

// per-material shading GLSL (uses wxMat, wxAlb, wxRough, wxMetal, wxHeight, vBind)
const SURF_MAT_GLSL = `
if (wxMat == 0) {
  // SKIN — slight wrap / subsurface, spec 0.45, rough .45-.6
  wxRough = mix(0.45, 0.6, vSurfS.y);
  wxMetal = 0.0;
} else if (wxMat == 1) {
  // ROT — dead skin: soft violet-grey / olive mottling (+-25 %, mean ~0.38
  // sRGB) plus sparse branching veins from ridged fbm in bind space
  // (~6 mm wide, ~12-20 cm spacing, 35 % darkening). No height iso-contours.
  vec3 wxRp = vBind * 3.0;
  float wxM1 = wxFbm2(wxRp.xy + wxRp.z);
  float wxM2 = wxFbm2(wxRp.xy * 3.7 + wxRp.z * 2.0 + 17.0);
  vec3 wxViolet = wxToLinear(vec3(0.40, 0.38, 0.43));
  vec3 wxOlive = wxToLinear(vec3(0.39, 0.40, 0.32));
  vec3 wxMott = mix(wxViolet, wxOlive, smoothstep(0.35, 0.65, wxM1));
  wxAlb = mix(wxAlb, wxMott * (0.75 + 0.5 * wxM2), 0.85);
  // ridged fbm: 1 - |2n-1| peaks on the noise mid-line -> thin branching lines
  vec3 wxVp = vBind * 6.0;
  float wxRn = wxFbm2(wxVp.xy + wxVp.z * 1.7);
  float wxRidge = 1.0 - abs(2.0 * wxRn - 1.0);
  float wxVeinMask = smoothstep(0.42, 0.68, wxFbm2(vBind.xy * 1.3 + vBind.z * 0.9 + 5.0));
  float wxVein = smoothstep(0.5, 0.9, pow(wxRidge, 20.0)) * wxVeinMask;
  wxAlb *= 1.0 - 0.35 * wxVein;
  wxRough = mix(wxRough, 0.35, wxVein * 0.6);
} else if (wxMat == 2) {
  // FLESH — wet raw meat
  wxRough = mix(0.18, 0.3, vSurfS.y);
  wxAlb *= vec3(1.0, 0.5, 0.45);
  wxAlb *= 0.7 + 0.6 * wxFbm2(vBind.xy * 12.0);
} else if (wxMat == 3) {
  wxRough = 0.8;
} else if (wxMat == 4) {
  // CAMO — pattern in bind space at three scales
  vec3 wxCp = vBind * 1.5;
  float wxC1 = wxFbm2(wxCp.xy * 2.0 + wxCp.z);
  float wxC2 = wxFbm2(wxCp.xy * 5.0 + wxCp.z * 2.0 + 10.0);
  float wxC3 = wxFbm2(wxCp.xy * 12.0 + wxCp.z * 3.0 + 20.0);
  // muted khaki-grey, low patch contrast, mean ~0.33 sRGB (authored sRGB,
  // converted to linear here — never feed sRGB literals straight into albedo)
  vec3 wxTan = wxToLinear(vec3(0.44, 0.42, 0.34));
  vec3 wxBrown = wxToLinear(vec3(0.36, 0.33, 0.26));
  vec3 wxGreen = wxToLinear(vec3(0.38, 0.39, 0.31));
  vec3 wxDark = wxToLinear(vec3(0.28, 0.27, 0.22));
  vec3 wxCamo = wxTan;
  if (uCamo > 1.5) {
    wxTan = wxToLinear(vec3(0.42, 0.43, 0.44)); wxBrown = wxToLinear(vec3(0.32, 0.33, 0.34));
    wxGreen = wxToLinear(vec3(0.36, 0.37, 0.38)); wxDark = wxToLinear(vec3(0.22, 0.23, 0.24));
  }
  wxCamo = mix(wxCamo, wxBrown, smoothstep(0.45, 0.55, wxC1));
  wxCamo = mix(wxCamo, wxGreen, smoothstep(0.45, 0.55, wxC2));
  wxCamo = mix(wxCamo, wxDark, smoothstep(0.5, 0.6, wxC3));
  float wxFleck = step(0.92, wxHash21(floor(wxCp.xy * 40.0)));
  wxCamo = mix(wxCamo, wxToLinear(vec3(0.62, 0.60, 0.52)), wxFleck * 0.5);
  wxAlb = wxCamo * (0.7 + 0.6 * wxDetailAlb);
  wxRough = 0.85;
} else if (wxMat == 5) {
  wxRough = 0.9;
} else if (wxMat == 6) {
  wxRough = 0.85;
} else if (wxMat == 7) {
  wxRough = 0.9;
} else if (wxMat == 8) {
  // LEATHER — keep the baked roughness (boots / belts), never below 0.55:
  // a fixed 0.5 turned every boot into orange plastic.
  wxRough = max(0.55, vSurfS.y);
} else if (wxMat == 9) {
  wxRough = 0.7;
} else if (wxMat == 10) {
  wxRough = 0.4;
} else if (wxMat == 11) {
  // GUNMETAL — worn bright edges already in vertex colour
  wxMetal = 0.9;
  wxRough = 0.35;
} else if (wxMat == 12) {
  // PAINT — clear-coat where clean, sparse clustered chips down to bare rust.
  wxRough = mix(0.5, 0.15, smoothstep(0.4, 0.7, wxHeight));
  /* Chips: 1-3 cm, never on the upper bonnet / roof / doors. The mask is the
     AND of "below 45 cm" and "strongly curved edge" (baked AO < 0.55 = the
     crevice / edge term), so a flat panel face can never chip. Threshold at
     the 99.4th percentile of the fbm keeps coverage under 0.6 %. */
  float wxChipN = wxFbm2(vBind.xz * 33.0 + vBind.y * 21.0);
  float wxChipLow = 1.0 - smoothstep(0.30, 0.45, vBind.y);
  float wxChipEdge = 1.0 - smoothstep(0.40, 0.55, vSurfS.x);
  float wxChipMask = wxChipLow * wxChipEdge;
  float wxChip = smoothstep(0.72, 0.73, wxChipN) * wxChipMask;
  /* Fade the chips away as the pixel footprint approaches a chip: past that
     they alias into a dalmatian pattern instead of reading as wear. */
  float wxChipFoot = length(vec2(length(wxPdX), length(wxPdY))) * 33.0;
  wxChip *= 1.0 - smoothstep(0.35, 1.0, wxChipFoot);
  wxAlb = mix(wxAlb, wxToLinear(vec3(0.20, 0.09, 0.045)), wxChip);
  wxMetal = mix(wxMetal, 0.15, wxChip);
  wxRough = mix(wxRough, 0.85, wxChip);
  /* Dirt runs: vertical streaks in bind space, 10 % darkening, no hue shift.
     They read as road grime without the zebra contrast of the old chips. */
  float wxRunN = wxFbm2(vec2(vBind.x * 9.0 + vBind.z * 9.0, vBind.y * 1.2));
  float wxRuns = smoothstep(0.45, 0.85, wxRunN) * (1.0 - smoothstep(0.0, 0.9, vBind.y));
  wxAlb *= 1.0 - 0.10 * wxRuns;
  /* Road dust: pale grey-brown film on upward faces and near the ground. */
  float wxDustUp = smoothstep(0.25, 0.85, vWNrmS.y);
  float wxDustLow = 1.0 - smoothstep(0.0, 0.55, vBind.y);
  float wxDust = clamp(wxDustUp * 0.55 + wxDustLow * 0.6, 0.0, 1.0);
  wxDust *= 0.6 + 0.4 * wxFbm2(vBind.xz * 2.5 + vBind.y * 1.5);
  wxAlb = mix(wxAlb, wxToLinear(vec3(0.45, 0.42, 0.37)), wxDust * 0.25);
  wxRough = clamp(wxRough + wxDust * 0.2, 0.03, 1.0);
} else if (wxMat == 13) {
  // RUST — orange/brown/black at 3 scales
  float wxR = wxFbm2(vBind.xy * 6.0 + vBind.z * 2.0);
  wxAlb = mix(wxToLinear(vec3(0.35, 0.15, 0.05)), wxToLinear(vec3(0.15, 0.08, 0.04)), wxR);
  wxAlb = mix(wxAlb, wxToLinear(vec3(0.05)), smoothstep(0.6, 0.9, wxR));
  wxRough = 0.9; wxMetal = 0.2;
} else if (wxMat == 14) {
  wxAlb = vec3(0.02);
  wxRough = 0.05; wxMetal = 0.0;
} else if (wxMat == 15) {
  // HAIR — anisotropic-looking streaks
  float wxStrand = wxFbm2(vec2(vBind.x * 40.0, vBind.y * 2.0));
  wxAlb *= 0.7 + 0.6 * wxStrand;
  wxRough = 0.6;
} else if (wxMat == 16) {
  wxAlb = mix(wxAlb, wxToLinear(vec3(0.8, 0.78, 0.7)), 0.5);
  wxRough = 0.5;
} else if (wxMat == 17) {
  wxRough = 0.9;
} else if (wxMat == 18) {
  float wxGrain = wxFbm2(vec2(vBind.x * 2.0, vBind.y * 20.0));
  wxAlb *= 0.7 + 0.6 * wxGrain;
  wxRough = 0.7;
} else if (wxMat == 19) {
  wxRough = 0.55;
} else if (wxMat == 20) {
  wxRough = 0.4;
} else if (wxMat == 21) {
  wxRough = 0.9;
}
`;

export class SurfaceMaterials {
  constructor(gfx, detailArray, DETAIL_SIZE, detailCount, detailRes) {
    this.gfx = gfx;
    this.S = getSharedUniforms(gfx);
    /* detailArray may be a bare texture or the { texture, sizes, count }
       bundle bakeDetail() returns. */
    if (detailArray && !detailArray.isTexture && detailArray.texture) {
      const bundle = detailArray;
      if (DETAIL_SIZE === undefined || DETAIL_SIZE === null) DETAIL_SIZE = bundle.sizes || bundle.size;
      if (detailCount === undefined) detailCount = bundle.count || bundle.layers;
      detailArray = bundle.texture || bundle.albedo || null;
    }
    this.detailArray = detailArray || null;
    this.detailSize = normDetailSize(DETAIL_SIZE);
    /* number of character-material layers in the array (22 for bakeDetail) */
    const n = (typeof detailCount === 'number' && detailCount > 0)
      ? Math.min(32, Math.floor(detailCount))
      : (this.detailSize.length || 22);
    this.detailCount = n;
    /* pixel resolution of the baked array: uDetailRes, used for the LOD and
       the sub-pixel bump fade. */
    this.detailRes = (typeof detailRes === 'number' && detailRes > 0) ? detailRes : 512;
    this._cache = new Map();
    this._all = [];
    this._count = 0;
    this._bump = new Float32Array(32);
    for (let i = 0; i < 32; i++) this._bump[i] = BUMP_STRENGTH[i] !== undefined ? BUMP_STRENGTH[i] : 0.5;
  }

  _track(m) { this._all.push(m); return m; }

  // Shared sky colour (linear) used for the character rim term. Resolved
  // lazily so we work with whatever the scene/environment exposes.
  _skyColor() {
    const g = this.gfx;
    if (!g) return null;
    if (g.skyColor && g.skyColor.isColor) return g.skyColor;
    const scene = g.scene || g.world || null;
    if (scene && scene.background && scene.background.isColor) return scene.background;
    return null;
  }

  // ------------------------------------------------------- base ---------
  _makeBase(opts) {
    const S = this.S;
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.8, metalness: 0.0,
      vertexColors: true, side: THREE.FrontSide, envMapIntensity: 1.0,
    });
    mat.name = 'sx-base';
    const isCharacter = !!opts.character;
    if (isCharacter) mat.name = 'sx-character';

    const uniforms = {
      uDetail: { value: this.detailArray },
      uDetailSize: { value: this.detailSize },
      uDetailRes: { value: this.detailRes },
      uDetailCount: { value: this.detailCount },
      uBumpStrength: { value: this._bump },
      uBump: { value: 1.0 },
      uTime: S.uTime,
      uWet: S.uWet,
      uBoxA: S.uBoxA,
      uBoxB: S.uBoxB,
      uBoxCount: S.uBoxCount,
      uSunView: S.uSunView,
      uTint: { value: new THREE.Vector3(1, 1, 1) },
      uGlow: { value: 1 },
      uDirt: { value: 0 },
      uDissolve: { value: 0 },
      uWounds: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) },
      uWoundN: { value: 0 },
      uBloodSeed: { value: 0 },
      uCamo: { value: opts.camo === 'urban' ? 2 : (opts.camo === 'multicam' ? 1 : 0) },
      uRimSky: { value: new THREE.Color(0.22, 0.22, 0.22) },
    };
    if (isCharacter) {
      const sky = this._skyColor();
      if (sky) {
        // neutral rim at 0.6 of the sky's strength: a blue sky must not cast
        // a royal-blue rim onto characters standing in neutral-cool shade
        const l = 0.2126 * sky.r + 0.7152 * sky.g + 0.0722 * sky.b;
        uniforms.uRimSky.value.setRGB(l * 0.6, l * 0.6, l * 0.6);
      }
    }
    if (opts.tint) {
      const t = toTint(opts.tint);
      uniforms.uTint.value.set(t[0], t[1], t[2]);
    }
    mat.uniforms = uniforms;

    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `
          #include <common>
          attribute vec4 aSurf;
          attribute float aMat;
          varying vec3 vBind;
          varying vec3 vBindN;
          varying vec4 vColS;
          varying vec4 vSurfS;
          flat varying float vMatS;
          flat varying vec3 vB2V0;
          flat varying vec3 vB2V1;
          flat varying vec3 vB2V2;
          varying vec3 vWPosS;
          varying vec3 vWNrmS;
        `)
        .replace('#include <begin_vertex>', `
          #include <begin_vertex>
          vBind = position;
          vBindN = normal;
          vSurfS = aSurf;
          vMatS = aMat;
          #ifdef USE_COLOR
            vColS = vec4(color, 1.0);
          #else
            vColS = vec4(1.0);
          #endif
        `)
        .replace('#include <worldpos_vertex>', `
          #include <worldpos_vertex>
          vec4 wxW4 = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            wxW4 = instanceMatrix * wxW4;
          #endif
          wxW4 = modelMatrix * wxW4;
          vWPosS = wxW4.xyz;
          vec3 wxWN = objectNormal;
          #ifdef USE_INSTANCING
            wxWN = mat3(instanceMatrix) * wxWN;
          #endif
          vWNrmS = normalize(mat3(modelMatrix) * wxWN);

          mat3 wxLin = mat3(modelViewMatrix);
          #ifdef USE_INSTANCING
            wxLin = wxLin * mat3(instanceMatrix);
          #endif
          #ifdef USE_SKINNING
            mat4 wxSkin = boneMatX * skinWeight.x + boneMatY * skinWeight.y
                        + boneMatZ * skinWeight.z + boneMatW * skinWeight.w;
            wxLin = wxLin * mat3(bindMatrixInverse) * mat3(wxSkin) * mat3(bindMatrix);
          #endif
          vB2V0 = wxLin[0];
          vB2V1 = wxLin[1];
          vB2V2 = wxLin[2];
        `);

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `
          #include <common>
          ${NOISE_GLSL}
          ${INTERIOR_GLSL}
          ${WET_GLSL}
          uniform sampler2DArray uDetail;
          uniform float uDetailSize[32];
          uniform float uDetailRes;
          uniform int uDetailCount;
          uniform float uBumpStrength[32];
          uniform float uBump;
          uniform vec3 uTint;
          uniform float uGlow;
          uniform float uDirt;
          uniform float uDissolve;
          uniform vec4 uWounds[8];
          uniform int uWoundN;
          uniform float uBloodSeed;
          uniform vec3 uSunView;
          uniform float uCamo;
          uniform vec3 uRimSky;
          varying vec3 vBind;
          varying vec3 vBindN;
          varying vec4 vColS;
          varying vec4 vSurfS;
          flat varying float vMatS;
          flat varying vec3 vB2V0;
          flat varying vec3 vB2V1;
          flat varying vec3 vB2V2;
          varying vec3 vWPosS;
          varying vec3 vWNrmS;

          vec3 wxB2V(vec3 v){
            return v.x * vB2V0 + v.y * vB2V1 + v.z * vB2V2;
          }
        `)
        .replace('#include <map_fragment>', `
          int wxMat = clamp(int(vMatS + 0.5), 0, uDetailCount - 1);
          float wxLf = float(wxMat);
          float wxDs = max(uDetailSize[wxMat], 0.001);
          vec3 wxP = vBind / wxDs;
          vec3 wxN = normalize(vBindN);

          // derivatives OUTSIDE the branches so the LOD / mips are well defined
          vec3 wxPdX = dFdx(wxP);
          vec3 wxPdY = dFdy(wxP);

          // triplanar weights from |bindN|^4
          vec3 wxW = pow(abs(wxN), vec3(4.0));
          wxW /= (wxW.x + wxW.y + wxW.z + 1e-5);

          // GLSL ES 3.00 has no textureGrad for sampler2DArray: derive the LOD by hand.
          float wxLodS = log2(max(max(length(wxPdX), length(wxPdY)) * uDetailRes, 1.0));
          vec4 wxD = vec4(0.0);
          float wxWsum = 0.0;
          if (wxW.x >= 0.05) { wxD += textureLod(uDetail, vec3(wxP.zy, wxLf), wxLodS) * wxW.x; wxWsum += wxW.x; }
          if (wxW.y >= 0.05) { wxD += textureLod(uDetail, vec3(wxP.xz, wxLf), wxLodS) * wxW.y; wxWsum += wxW.y; }
          if (wxW.z >= 0.05) { wxD += textureLod(uDetail, vec3(wxP.xy, wxLf), wxLodS) * wxW.z; wxWsum += wxW.z; }
          wxD /= max(wxWsum, 1e-4);

          // footprint in detail texels; fade sub-pixel bump, keep mips
          float wxFoot = length(vec2(length(wxPdX), length(wxPdY))) * uDetailRes;
          float wxBumpFade = 1.0 - smoothstep(0.75, 2.5, wxFoot);

          vec3 wxDetailAlb = wxD.rgb;
          float wxHeight = wxD.a;
          /* Distance fade: as the detail footprint approaches a texel the
             albedo relaxes towards its mean (0.5) exactly like the bump, so
             far characters do not shimmer with skin pores / brick speckle. */
          vec3 wxDetailAlbF = mix(vec3(0.5), wxDetailAlb, wxBumpFade);

          // dissolve (corpse cleanup)
          if (uDissolve > 0.0) {
            float wxDn = wxFbm2(vBind.xy * 10.0 + vBind.z * 5.0);
            if (wxDn < uDissolve) discard;
          }

          /* 45 % influence: the baked vertex colours carry the look, the
             detail array only adds grain — never a brick pattern. */
          vec3 wxAlb = wxToLinear(vColS.rgb) * mix(vec3(1.0), 0.5 + wxDetailAlbF, 0.45);
          float wxRough = vSurfS.y;
          float wxMetal = vSurfS.z;
          float wxEmis = vSurfS.w;
          // soften the baked AO so shade never goes fully black (also repairs
          // models baked with the old, harsher AO curve)
          float wxAO = mix(0.35, 1.0, vSurfS.x);

          ${SURF_MAT_GLSL}

          // tint + dirt
          wxAlb *= uTint;
          float wxDirtN = wxFbm2(vBind.xy * 4.0 + vBind.z * 2.0);
          wxAlb *= 1.0 - uDirt * 0.5 * smoothstep(0.4, 0.8, wxDirtN);

          // rain wetness on up-facing parts
          float wxUp = smoothstep(0.2, 0.7, vWNrmS.y);
          float wxWet = uWet * wxUp;
          wxAlb *= mix(1.0, 0.6, wxWet);
          wxRough = mix(wxRough, 0.15, wxWet);

          // wounds: bind-space position + radius, noise-warped edge
          for (int i = 0; i < 8; i++) {
            if (i >= uWoundN) break;
            vec4 wxWnd = uWounds[i];
            float wxWarp = wxFbm2(vBind.xy * 20.0 + vBind.z * 5.0 + float(i)) * 0.3;
            float wxEdge = wxWnd.w * (0.7 + 0.6 * wxWarp);
            float wxD = length(vBind - wxWnd.xyz);
            float wxInner = 1.0 - smoothstep(wxEdge * 0.5, wxEdge, wxD);
            float wxRing = smoothstep(wxEdge * 0.8, wxEdge, wxD) * (1.0 - smoothstep(wxEdge, wxEdge * 1.6, wxD));
            float wxBelow = smoothstep(0.0, 0.2, wxWnd.y - vBind.y);
            wxAlb = mix(wxAlb, wxToLinear(vec3(0.25, 0.03, 0.03)), wxInner);
            wxRough = mix(wxRough, 0.15, wxInner);
            wxAlb = mix(wxAlb, wxToLinear(vec3(0.15, 0.02, 0.02)), wxRing * 0.7 * (0.5 + 0.5 * wxBelow));
          }

          // dried blood patches from bloodSeed
          if (uBloodSeed > 0.0) {
            float wxBs = uBloodSeed;
            float wxP1 = smoothstep(0.25, 0.05, length(vBind - vec3(0.0, 1.3, 0.12))) * step(0.5, wxHash11(wxBs * 3.1));
            wxAlb = mix(wxAlb, wxToLinear(vec3(0.2, 0.03, 0.03)), wxP1 * 0.6);
            float wxP2 = smoothstep(0.08, 0.02, length(vBind - vec3(0.0, 1.62, 0.1))) * step(0.5, wxHash11(wxBs * 5.7));
            wxAlb = mix(wxAlb, wxToLinear(vec3(0.25, 0.02, 0.02)), wxP2 * 0.8);
            float wxD3 = min(length(vBind - vec3(0.55, 1.0, 0.0)), length(vBind - vec3(-0.55, 1.0, 0.0)));
            float wxP3 = smoothstep(0.15, 0.05, wxD3) * step(0.5, wxHash11(wxBs * 7.3));
            wxAlb = mix(wxAlb, wxToLinear(vec3(0.2, 0.03, 0.03)), wxP3 * 0.6);
          }

          diffuseColor.rgb = wxAlb;
          diffuseColor.a = 1.0;
        `)
        .replace('#include <color_fragment>', '')
        .replace('#include <roughnessmap_fragment>', `
          float roughnessFactor = clamp(wxRough + (1.0 - wxBumpFade) * 0.15, 0.03, 1.0);
        `)
        .replace('#include <metalnessmap_fragment>', `
          float metalnessFactor = clamp(wxMetal, 0.0, 1.0);
        `)
        .replace('#include <normal_fragment_begin>', `
          float faceDirection = gl_FrontFacing ? 1.0 : -1.0;
          vec3 wxGeomN = wxB2V(normalize(vBindN));
          float wxGL = length(wxGeomN);
          wxGeomN = wxGL > 1e-6 ? wxGeomN / wxGL : vec3(0.0, 0.0, 1.0);
          vec3 normal = normalize(wxGeomN) * faceDirection;
          vec3 nonPerturbedNormal = normal;
        `)
        .replace('#include <normal_fragment_maps>', `
          // height gradient in bind space -> perturbation -> bind-to-view
          vec3 wxDp1 = dFdx(vBind);
          vec3 wxDp2 = dFdy(vBind);
          float wxDh1 = dFdx(wxHeight);
          float wxDh2 = dFdy(wxHeight);
          vec3 wxT = wxDp1 - wxN * dot(wxN, wxDp1);
          float wxTl = length(wxT);
          wxT = wxTl > 1e-8 ? wxT / wxTl : vec3(1.0, 0.0, 0.0);
          vec3 wxB = cross(wxN, wxT);
          float wxDtx = dot(wxDp1, wxT), wxDty = dot(wxDp1, wxB);
          float wxDtx2 = dot(wxDp2, wxT), wxDty2 = dot(wxDp2, wxB);
          float wxDet = wxDtx * wxDty2 - wxDtx2 * wxDty;
          float wxInv = abs(wxDet) > 1e-8 ? 1.0 / wxDet : 0.0;
          float wxGx = (wxDh1 * wxDty2 - wxDh2 * wxDty) * wxInv;
          float wxGy = (wxDtx * wxDh2 - wxDtx2 * wxDh1) * wxInv;
          float wxStr = uBumpStrength[wxMat] * uBump * wxBumpFade;
          vec3 wxGrad = (wxT * wxGx + wxB * wxGy) * wxStr;
          float wxGl = length(wxGrad);
          wxGrad *= min(1.0, 1.5 / max(wxGl, 1e-5));
          vec3 wxPert = normalize(wxN - wxGrad);
          vec3 wxViewN = wxB2V(wxPert);
          float wxVL = length(wxViewN);
          nonPerturbedNormal = normal;
          normal = (wxVL > 1e-6 ? wxViewN / wxVL : normal) * faceDirection;
          // geometric specular AA (Tokuyoshi / Kaplanyan)
          vec3 wxNdX = dFdx(normal);
          vec3 wxNdY = dFdy(normal);
          float wxVar = dot(wxNdX, wxNdX) + dot(wxNdY, wxNdY);
          float wxR2 = roughnessFactor * roughnessFactor + min(2.0 * wxVar, 0.18);
          roughnessFactor = clamp(sqrt(wxR2), 0.03, 1.0);
        `)
        .replace('#include <emissivemap_fragment>', `
          if (wxMat == 20) {
            totalEmissiveRadiance = diffuseColor.rgb * wxEmis * 8.0 * uGlow;
          }
          if (wxMat == 19) {
            // MEMBRANE — back-light transmission tinted deep red-orange
            vec3 wxVv = normalize(vViewPosition);
            float wxBack = pow(max(dot(-wxVv, normalize(uSunView)), 0.0), 2.0);
            totalEmissiveRadiance += vec3(0.6, 0.15, 0.05) * wxBack * 0.8;
          }
          if (uDissolve > 0.0) {
            float wxDn = wxFbm2(vBind.xy * 10.0 + vBind.z * 5.0);
            float wxEdge = 1.0 - smoothstep(uDissolve, uDissolve + 0.08, wxDn);
            totalEmissiveRadiance += vec3(1.0, 0.3, 0.1) * wxEdge * 2.0;
          }
        `)
        .replace('#include <aomap_fragment>', `
          reflectedLight.indirectDiffuse *= wxAO;
          reflectedLight.indirectSpecular *= wxAO;
          reflectedLight.directDiffuse *= mix(1.0, wxAO, 0.2);
          reflectedLight.directSpecular *= mix(1.0, wxAO, 0.2);
        `)
        .replace('#include <lights_fragment_end>', `
          #include <lights_fragment_end>
          /* Soft-clamp the summed direct specular: a near point light (muzzle
             flash, boss light) otherwise blows out to an unbounded orange blob
             on the wet ground. 1/(1+S/0.35) rolls the peak off smoothly. */
          {
            float wxS = max(max(reflectedLight.directSpecular.r, reflectedLight.directSpecular.g), reflectedLight.directSpecular.b);
            reflectedLight.directSpecular *= 1.0 / (1.0 + wxS / 0.35);
          }
          if (wxMat == 0) {
            // SKIN — warm subsurface term
            reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.12, 0.04, 0.02) * (1.0 - wxAO);
          }
          float wxIMul = interiorMul(vWPosS);
          /* Interior ambient lift: the supermarket aisle and the generator bay
             must read as lit interiors, not caves. 2.4x the interior ambient
             with a cool grey-green tint. The boost is weighted by the interior
             mask (1 - interiorMul) so exterior keyframes keep their ambient. */
          float wxIMask = 1.0 - clamp(wxIMul, 0.0, 1.0);
          float wxIBoost = mix(1.0, 2.4, wxIMask);
          vec3 wxITint = mix(vec3(1.0), vec3(0.86, 1.0, 0.90), wxIMask);
          reflectedLight.indirectDiffuse *= wxIMul * wxIBoost * wxITint;
          reflectedLight.indirectSpecular *= wxIMul * wxIBoost;
          /* Shade-side ambient trim: the env probe and hemi already carry the
             25 % cut, but the indirect diffuse on a fully shaded facade still
             sums both, so pull the diffuse term down a further notch to hold
             the 5:1 sun:shade ratio the keyframes ask for. */
          reflectedLight.indirectDiffuse *= 0.80;
          #if defined(SURF_CHARACTER)
            // readable silhouette in the shade: a faint sky-coloured rim,
            // scaled by the same interior factor as the rest of the ambient
            vec3 wxVd = normalize(vViewPosition);
            float wxFres = 1.0 - clamp(dot(normal, wxVd), 0.0, 1.0);
            reflectedLight.indirectDiffuse += diffuseColor.rgb * uRimSky * (0.25 * wxFres * wxFres) * wxIMul;
          #endif
        `);
    };
    mat.customProgramCacheKey = () => 'sx-base-v3_' + (isCharacter ? 'c' : 'n');
    if (isCharacter) {
      // one program per character instance: only per-character uniforms differ
      mat.onBeforeCompile = ((prev) => (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#define STANDARD',
          '#define STANDARD\n#define SURF_CHARACTER'
        );
        prev(shader);
      })(mat.onBeforeCompile);
    }
    return this._track(mat);
  }

  // ------------------------------------------------------- public -------
  get({ skinned = false, camo = null, tint = null } = {}) {
    const t = toTint(tint);
    const key = `${skinned ? 's' : 'n'}_${camo || 'none'}_${t.join(',')}`;
    let m = this._cache.get(key);
    if (!m) {
      m = this._makeBase({ skinned, camo, tint: t });
      this._cache.set(key, m);
    }
    return m;
  }

  character({ skinned = true, tint = null, bloodSeed = 0 } = {}) {
    // every character gets its own material instance (per-character uniforms),
    // but they all share one compiled program via the SURF_CHARACTER define
    const m = this._makeBase({ skinned, camo: null, tint: null, character: true });
    this._count++;
    m.name = 'sx-character-' + this._count;
    const t = toTint(tint);
    m.uniforms.uTint.value.set(t[0], t[1], t[2]);
    m.uniforms.uBloodSeed.value = bloodSeed;
    return m;
  }

  dispose() {
    for (const m of this._all) m.dispose();
    this._all.length = 0;
    this._cache.clear();
  }
}
