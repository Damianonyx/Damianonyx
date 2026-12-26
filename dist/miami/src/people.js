import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TRACK } from './track.js';

// ---------------------------------------------------------------------------
// Miami Velocity — crowds. ~150 GPU-animated pedestrians in 2 instanced draws.
// The walk cycle lives entirely in the vertex shader; the CPU only walks the
// sidewalk lanes and refreshes instance matrices near the player.
//
// WebGL2 guarantees only 16 vec4 attribute slots. Budget used here:
//   per-vertex  : position (1) + normal (1) + aPart (1)
//   per-instance: instanceMatrix (4) + aAnim (1) + aLook (1)
//   total = 9 slots.  No uv, no vertex colours, no per-colour attributes.
//   Colours come from one shared vec3 uniform palette indexed by aLook.
// ---------------------------------------------------------------------------

const timeUniform = { value: 0 };

// --- one shared colour palette, uploaded as a single vec3 uniform array -----
const PALETTE_SIZE = 40;
const PALETTE_DATA = new Float32Array(PALETTE_SIZE * 3);
let _palCount = 0;
function palIndex(hex) {
  const c = new THREE.Color(hex);
  const i = _palCount++;
  PALETTE_DATA[i * 3] = c.r;
  PALETTE_DATA[i * 3 + 1] = c.g;
  PALETTE_DATA[i * 3 + 2] = c.b;
  return i;
}
const SKIN = [0xffd9b3, 0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffe0bd, 0xd9a066, 0xad7a4f].map(palIndex);
const HAIR = [0x2b1d12, 0x1a1a1a, 0x4a3220, 0x6b4a2b, 0x8a6a3a, 0xd9c27a, 0xffffff, 0x3a2a1a, 0x5a3a2a].map(palIndex);
const TOP = [0xff5a5a, 0x4a90d9, 0x50c878, 0xffd166, 0x9b5de5, 0xf15bb5, 0x00bbf9, 0x00f5d4, 0xffffff, 0x222222, 0xff8c42, 0x8ac926].map(palIndex);
const BOTTOM = [0x223344, 0x333333, 0x556677, 0x884444, 0x224422, 0x442244, 0x111111, 0x667788, 0xddccbb, 0x2a4d69].map(palIndex);

// GLSL shared by the standard material and the custom depth material.
const PEOPLE_PARS = /* glsl */ `
attribute vec4 aPart;   // (part index, region index, pivotY, pivotZ)
attribute vec4 aAnim;   // (phase, speed, pose, variant)
uniform float uTime;

mat3 pRotX(float a){ float c = cos(a), s = sin(a); return mat3(1.0,0.0,0.0, 0.0,c,s, 0.0,-s,c); }
mat3 pRotZ(float a){ float c = cos(a), s = sin(a); return mat3(c,s,0.0, -s,c,0.0, 0.0,0.0,1.0); }

// pivot.x is derived from the part index: every limb is rigidly offset from
// the spine by a fixed hip/shoulder distance, so it need not be stored.
float pPivotX(float part){
  if (part < 0.5) return 0.0;
  if (part < 1.5) return 0.10;
  if (part < 2.5) return -0.10;
  if (part < 3.5) return 0.22;
  if (part < 4.5) return -0.22;
  if (part < 5.5) return 0.10;
  return -0.10;
}

void pAngles(out float tL, out float tR, out float sL, out float sR, out float aL, out float aR, out float ln, out float bob, out float zL, out float zR){
  tL = 0.0; tR = 0.0; sL = 0.0; sR = 0.0; aL = 0.0; aR = 0.0; ln = 0.0; bob = 0.0; zL = 0.0; zR = 0.0;
  float pose = aAnim.z;
  if (pose < 0.5) {
    float w = 1.0 + aAnim.y * 4.0;
    float p = aAnim.x + uTime * w;
    float sw = sin(p);
    tL = -sw * 0.55;
    tR = sw * 0.55;
    sL = max(0.0, sw) * 0.9;
    sR = max(0.0, -sw) * 0.9;
    aL = sw * 0.45;
    aR = -sw * 0.45;
    ln = 0.05 + aAnim.y * 0.015;
    bob = abs(sin(p)) * 0.03;
  } else if (pose < 1.5) {
    float p = aAnim.x + uTime * 1.2;
    ln = 0.02 + sin(p) * 0.01;
    bob = sin(p * 2.0) * 0.005;
    aL = sin(p) * 0.03;
    aR = -sin(p) * 0.03;
  } else if (pose < 2.5) {
    float p = aAnim.x + uTime * 6.0;
    aL = -2.6 + sin(p) * 0.2;
    aR = -2.6 + sin(p + 1.5) * 0.2;
    zL = 0.35;
    zR = -0.35;
    ln = -0.05;
    bob = abs(sin(p)) * 0.02;
  } else {
    tL = -1.2; tR = -1.0;
    sL = 1.2; sR = 1.0;
    aL = -0.3; aR = -0.2;
    ln = 0.1;
  }
  // variant breaks left/right symmetry very slightly so crowds never look cloned
  float asym = (aAnim.w - 0.5) * 0.05;
  aL += asym;
  aR -= asym;
}

mat3 pNormalMat(){
  float tL, tR, sL, sR, aL, aR, ln, bob, zL, zR;
  pAngles(tL, tR, sL, sR, aL, aR, ln, bob, zL, zR);
  float pt = aPart.x;
  if (pt < 0.5) return pRotX(ln);
  if (pt < 1.5) return pRotX(tL);
  if (pt < 2.5) return pRotX(tR);
  if (pt < 3.5) return pRotX(aL) * pRotZ(zL);
  if (pt < 4.5) return pRotX(aR) * pRotZ(zR);
  if (pt < 5.5) return pRotX(tL + sL);
  return pRotX(tR + sR);
}

vec3 pTransform(vec3 pos){
  float tL, tR, sL, sR, aL, aR, ln, bob, zL, zR;
  pAngles(tL, tR, sL, sR, aL, aR, ln, bob, zL, zR);
  float pt = aPart.x;
  vec3 pivot = vec3(pPivotX(pt), aPart.z, aPart.w);
  vec3 p = pos;
  if (pt < 0.5) {
    p = pRotX(ln) * (p - pivot) + pivot;
  } else if (pt < 1.5) {
    p = pRotX(tL) * (p - pivot) + pivot;
  } else if (pt < 2.5) {
    p = pRotX(tR) * (p - pivot) + pivot;
  } else if (pt < 3.5) {
    p = (pRotX(aL) * pRotZ(zL)) * (p - pivot) + pivot;
  } else if (pt < 4.5) {
    p = (pRotX(aR) * pRotZ(zR)) * (p - pivot) + pivot;
  } else if (pt < 5.5) {
    vec3 knee = pivot;
    p = pRotX(sL) * (p - knee) + knee;
    vec3 hip = pivot + vec3(0.0, 0.45, 0.0);
    p = pRotX(tL) * (p - hip) + hip;
  } else {
    vec3 knee = pivot;
    p = pRotX(sR) * (p - knee) + knee;
    vec3 hip = pivot + vec3(0.0, 0.45, 0.0);
    p = pRotX(tR) * (p - hip) + hip;
  }
  p.y += bob;
  return p;
}
`;

// Colour-only GLSL: palette lookup, no per-vertex colour attributes.
const PEOPLE_COLOR_PARS = /* glsl */ `
attribute vec4 aLook;   // (skinIndex, hairIndex, topIndex, bottomIndex)
uniform vec3 uPalette[${PALETTE_SIZE}];

vec3 pColor(){
  float r = aPart.y;
  if (r < 0.5) return uPalette[int(aLook.x + 0.5)];
  if (r < 1.5) return uPalette[int(aLook.y + 0.5)];
  float shade = 0.92 + 0.16 * aAnim.w;
  if (r < 2.5) return uPalette[int(aLook.z + 0.5)] * shade;
  return uPalette[int(aLook.w + 0.5)] * shade;
}
`;

function patchPeopleMaterial(mat, withColor) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    let prefix = (withColor ? 'varying vec3 vPeopleColor;\n' : '') + PEOPLE_PARS;
    if (withColor) {
      shader.uniforms.uPalette = { value: PALETTE_DATA };
      prefix += PEOPLE_COLOR_PARS;
    }
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\n' + prefix);
    if (withColor) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <beginnormal_vertex>',
        'vec3 objectNormal = pNormalMat() * vec3(normal);'
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        'vec3 transformed = pTransform(position);\n\tvPeopleColor = pColor();'
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vPeopleColor;'
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n\tdiffuseColor.rgb *= vPeopleColor;'
      );
    } else {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        'vec3 transformed = pTransform(position);'
      );
    }
  };
  mat.customProgramCacheKey = () => (withColor ? 'miami-people-std' : 'miami-people-depth');
}

// ---------------------------------------------------------------------------
// geometry helpers
// ---------------------------------------------------------------------------

function frustumBox(w0, d0, w1, d1, y0, y1, cx = 0, cz = 0) {
  const h = y1 - y0;
  const g = new THREE.BoxGeometry(w0, h, d0);
  const pos = g.attributes.position;
  const sx = w1 / w0;
  const sz = d1 / d0;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) > 0) {
      pos.setX(i, pos.getX(i) * sx);
      pos.setZ(i, pos.getZ(i) * sz);
    }
  }
  g.translate(cx, (y0 + y1) * 0.5, cz);
  g.computeVertexNormals();
  return g;
}

// Drop everything except position/normal so mergeGeometries sees one attribute
// set; the crowd material has no map and no vertex colours.
function stripUV(g) {
  if (g.attributes.uv) g.deleteAttribute('uv');
  if (g.attributes.uv1) g.deleteAttribute('uv1');
  if (g.attributes.color) g.deleteAttribute('color');
  return g;
}

// aPart = (part, region, pivotY, pivotZ). pivotX is derived in the shader.
function tag(g, part, pivot, region) {
  const n = g.attributes.position.count;
  const aPart = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    aPart[i * 4] = part;
    aPart[i * 4 + 1] = region;
    aPart[i * 4 + 2] = pivot.y;
    aPart[i * 4 + 3] = pivot.z;
  }
  g.setAttribute('aPart', new THREE.BufferAttribute(aPart, 4));
  return g;
}

// One merged, skinned-by-shader human. part: 0 body, 1 L thigh, 2 R thigh,
// 3 L arm, 4 R arm, 5 L shin, 6 R shin. region: 0 skin, 1 hair, 2 top, 3 bottom.
function buildPersonGeometry(isWoman) {
  const geos = [];
  const bodyPivot = new THREE.Vector3(0, 0.95, 0);
  const add = (g, part, pivot, region) => {
    stripUV(g);
    tag(g, part, pivot, region);
    geos.push(g);
  };

  // pelvis + tapered torso
  add(new THREE.BoxGeometry(0.30, 0.10, 0.20).translate(0, 0.93, 0), 0, bodyPivot, 3);
  add(frustumBox(0.30, 0.20, 0.38, 0.24, 0.98, 1.45, 0, 0), 0, bodyPivot, 2);
  if (isWoman) {
    add(frustumBox(0.42, 0.30, 0.30, 0.20, 0.78, 0.98, 0, 0), 0, bodyPivot, 3); // skirt
  }

  // neck + head + hair
  add(new THREE.CylinderGeometry(0.05, 0.055, 0.09, 6, 1, true).translate(0, 1.495, 0), 0, bodyPivot, 0);
  add(new THREE.SphereGeometry(0.115, 10, 8).translate(0, 1.63, 0), 0, bodyPivot, 0);
  add(new THREE.SphereGeometry(0.12, 10, 5, 0, Math.PI * 2, 0, Math.PI * 0.55).translate(0, 1.645, 0), 0, bodyPivot, 1);
  if (isWoman) {
    add(new THREE.BoxGeometry(0.20, 0.50, 0.06).translate(0, 1.35, -0.10), 0, bodyPivot, 1); // long hair
  } else {
    add(new THREE.CylinderGeometry(0.115, 0.12, 0.06, 8).translate(0, 1.72, 0), 0, bodyPivot, 1); // cap crown
    add(new THREE.BoxGeometry(0.20, 0.02, 0.14).translate(0, 1.70, 0.12), 0, bodyPivot, 1); // cap brim
  }

  // arms (single segment + hand)
  for (const side of [1, -1]) {
    const x = side * 0.22;
    const part = side > 0 ? 3 : 4;
    const pivot = new THREE.Vector3(x, 1.40, 0);
    add(frustumBox(0.08, 0.08, 0.10, 0.10, 0.82, 1.40, x, 0), part, pivot, 0);
    add(new THREE.BoxGeometry(0.09, 0.10, 0.09).translate(x, 0.78, 0), part, pivot, 0);
  }

  // legs: thigh (shorts) + shin (skin) + shoe
  for (const side of [1, -1]) {
    const x = side * 0.10;
    const thighPart = side > 0 ? 1 : 2;
    const shinPart = side > 0 ? 5 : 6;
    const hipPivot = new THREE.Vector3(x, 0.95, 0);
    const kneePivot = new THREE.Vector3(x, 0.50, 0);
    add(frustumBox(0.13, 0.15, 0.16, 0.18, 0.50, 0.95, x, 0), thighPart, hipPivot, 3);
    add(frustumBox(0.09, 0.11, 0.13, 0.15, 0.08, 0.50, x, 0), shinPart, kneePivot, 0);
    add(new THREE.BoxGeometry(0.11, 0.08, 0.24).translate(x, 0.04, 0.05), shinPart, kneePivot, 1);
  }

  return mergeGeometries(geos, false);
}

// ---------------------------------------------------------------------------
// module temporaries (never allocate in the update loop)
// ---------------------------------------------------------------------------

const _pt = { x: 0, z: 0, h: 0 };
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _euler = new THREE.Euler();
const _up = new THREE.Vector3(0, 1, 0);

const NEAR2 = 160 * 160;

export function buildPeople(ctx) {
  const { scene, rng } = ctx;

  const peopleMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.0, vertexColors: false });
  patchPeopleMaterial(peopleMat, true);
  const peopleDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  patchPeopleMaterial(peopleDepth, false);

  const variants = [[], []]; // 0 = woman, 1 = man
  const addPerson = (p) => {
    p.idx = variants[p.variant].length;
    variants[p.variant].push(p);
  };
  const pick = (arr) => arr[rng.int(0, arr.length - 1)];
  const colors = () => ({
    skin: pick(SKIN),
    hair: pick(HAIR),
    top: pick(TOP),
    bottom: pick(BOTTOM),
  });

  // --- sidewalk walkers: two lanes each side, back and forth ---------------
  const lanes = [
    { d: 12.6 }, { d: 14.6 }, { d: -12.6 }, { d: -14.6 },
  ];
  const perLane = 25;
  for (const lane of lanes) {
    for (let i = 0; i < perLane; i++) {
      const sMin = TRACK.wrap((i / perLane) * TRACK.length + rng.range(-8, 8));
      const seg = rng.range(50, 110);
      const p = {
        variant: rng.chance(0.45) ? 0 : 1,
        pose: 0,
        isWalker: true,
        s: sMin + rng.range(0, seg),
        sMin,
        sMax: sMin + seg,
        d: lane.d + rng.range(-0.4, 0.4),
        dir: rng.chance(0.5) ? 1 : -1,
        speed: rng.range(1.0, 1.6),
        phase: rng.range(0, Math.PI * 2),
        scale: rng.range(1.6, 1.9) / 1.745,
        y: 0,
        ...colors(),
      };
      addPerson(p);
    }
  }

  // --- barrier cheer squad (|d| = 11.2), facing the road -------------------
  const cheerCount = 18;
  for (let i = 0; i < cheerCount; i++) {
    const s = TRACK.wrap((i / cheerCount) * TRACK.length + rng.range(-20, 20));
    const side = i % 2 === 0 ? 1 : -1;
    const d = side * 11.2;
    TRACK.point(s, d, _pt);
    const tx = Math.sin(_pt.h);
    const tz = Math.cos(_pt.h);
    const fx = side > 0 ? tz : -tz;
    const fz = side > 0 ? -tx : tx;
    const p = {
      variant: rng.chance(0.5) ? 0 : 1,
      pose: 2,
      isWalker: false,
      x: _pt.x,
      z: _pt.z,
      y: 0,
      h: Math.atan2(fx, fz),
      rx: 0,
      phase: rng.range(0, Math.PI * 2),
      speed: 0,
      scale: rng.range(1.6, 1.9) / 1.745,
      ...colors(),
    };
    addPerson(p);
  }

  // --- beach sunbathers / swimmers ----------------------------------------
  const beachCount = 32;
  for (let i = 0; i < beachCount; i++) {
    const z = rng.range(-300, 500);
    let x = rng.range(-52, -24);
    if (TRACK.coast(x, z) < 0.5) x = -24;
    const p = {
      variant: rng.chance(0.5) ? 0 : 1,
      pose: 3,
      isWalker: false,
      x,
      z,
      y: TRACK.groundY(x, z) + 0.12,
      h: rng.range(0, Math.PI * 2),
      rx: -Math.PI / 2 + rng.range(-0.15, 0.15),
      phase: rng.range(0, Math.PI * 2),
      speed: 0,
      scale: rng.range(1.6, 1.9) / 1.745,
      ...colors(),
    };
    addPerson(p);
  }

  // --- build the two InstancedMeshes --------------------------------------
  const meshes = [];
  for (let v = 0; v < 2; v++) {
    const list = variants[v];
    const count = list.length;
    const geo = buildPersonGeometry(v === 0);

    const anim = new Float32Array(count * 4);
    const look = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const p = list[i];
      anim[i * 4] = p.phase;
      anim[i * 4 + 1] = p.speed;
      anim[i * 4 + 2] = p.pose;
      anim[i * 4 + 3] = p.variant;
      look[i * 4] = p.skin;
      look[i * 4 + 1] = p.hair;
      look[i * 4 + 2] = p.top;
      look[i * 4 + 3] = p.bottom;
    }
    geo.setAttribute('aAnim', new THREE.InstancedBufferAttribute(anim, 4));
    geo.setAttribute('aLook', new THREE.InstancedBufferAttribute(look, 4));

    const mesh = new THREE.InstancedMesh(geo, peopleMat, count);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.customDepthMaterial = peopleDepth;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
    meshes.push(mesh);
  }

  const writeMatrix = (p, out) => {
    if (p.isWalker) {
      TRACK.point(p.s, p.d, _pt);
      const h = _pt.h + (p.dir > 0 ? 0 : Math.PI);
      _pos.set(_pt.x, p.y, _pt.z);
      _quat.setFromAxisAngle(_up, h);
    } else {
      _pos.set(p.x, p.y, p.z);
      _euler.set(p.rx, p.h, 0, 'YXZ');
      _quat.setFromEuler(_euler);
    }
    _scale.set(p.scale, p.scale, p.scale);
    out.compose(_pos, _quat, _scale);
  };

  // initial placement for everybody
  for (let v = 0; v < 2; v++) {
    const mesh = meshes[v];
    const list = variants[v];
    for (let i = 0; i < list.length; i++) {
      writeMatrix(list[i], _mat);
      mesh.setMatrixAt(i, _mat);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  return {
    update(dt, time, focus) {
      timeUniform.value = time;
      for (let v = 0; v < 2; v++) {
        const mesh = meshes[v];
        const list = variants[v];
        let changed = false;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          if (!p.isWalker) continue;

          p.s += p.dir * p.speed * dt;
          if (p.s > p.sMax) { p.s = p.sMax; p.dir = -1; }
          else if (p.s < p.sMin) { p.s = p.sMin; p.dir = 1; }

          TRACK.point(p.s, p.d, _pt);
          const dx = _pt.x - focus.x;
          const dz = _pt.z - focus.z;
          if (dx * dx + dz * dz < NEAR2) {
            const h = _pt.h + (p.dir > 0 ? 0 : Math.PI);
            _pos.set(_pt.x, p.y, _pt.z);
            _quat.setFromAxisAngle(_up, h);
            _scale.set(p.scale, p.scale, p.scale);
            _mat.compose(_pos, _quat, _scale);
            mesh.setMatrixAt(i, _mat);
            changed = true;
          }
        }
        if (changed) mesh.instanceMatrix.needsUpdate = true;
      }
    },
  };
}
