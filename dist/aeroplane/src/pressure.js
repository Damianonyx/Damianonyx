import * as THREE from 'three';
import { surf, surfNormal, station } from './plan.js';
import { XS, NX } from './airfoil.js';
import { LOW, HIGH } from './materials.js';

const SPANS = [3.4, 7.6, 10.2, 12.8, 15.2];
const ARROWS = 13;
const SEGMENTS = ARROWS - 1;
const RIBBON_SIDES = [-1, 1, 1, -1, 1, -1];

const PRESSURE_VERT = `
uniform vec2 uResolution;
uniform float uQScale;
attribute vec3 aOther;
attribute vec3 aRoot;
attribute vec3 aOtherRoot;
attribute float aSide;
attribute float aKind;
attribute vec3 aColor;
varying vec3 vColor;
void main() {
  vec3 p = mix(aRoot, position, uQScale);
  vec3 o = mix(aOtherRoot, aOther, uQScale);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vec4 mvOther = modelViewMatrix * vec4(o, 1.0);
  vec4 clip = projectionMatrix * mv;
  vec4 clipOther = projectionMatrix * mvOther;
  float w = max(clip.w, 0.0001);
  float wo = max(clipOther.w, 0.0001);
  vec2 sp = clip.xy / w * 0.5 * uResolution;
  vec2 so = clipOther.xy / wo * 0.5 * uResolution;
  vec2 delta = so - sp;
  float dl = length(delta);
  vec2 dir = dl > 0.00001 ? delta / dl : vec2(1.0, 0.0);
  vec2 perp = vec2(-dir.y, dir.x);
  float viewZ = max(0.001, -mv.z);
  float ortho = step(0.5, projectionMatrix[3][3]);
  float ppm = 0.5 * uResolution.y * projectionMatrix[1][1] / mix(viewZ, 1.0, ortho);
  float width = aKind < 0.5 ? 0.05 : 0.22;
  float offset = aSide * width * 0.5 * ppm;
  clip.xy += perp * offset * 2.0 / uResolution * clip.w;
  gl_Position = clip;
  vColor = aColor;
}
`;

const PRESSURE_FRAG = `
uniform float uOpacity;
varying vec3 vColor;
void main() {
  gl_FragColor = vec4(vColor, uOpacity);
}
`;

const FILL_VERT = `
uniform float uQScale;
attribute vec3 aRoot;
attribute vec3 aColor;
varying vec3 vColor;
void main() {
  vec3 p = mix(aRoot, position, uQScale);
  vColor = aColor;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const FILL_FRAG = `
uniform float uOpacity;
varying vec3 vColor;
void main() {
  gl_FragColor = vec4(vColor, 0.13 * uOpacity);
}
`;

export function buildPressure(skins) {
  const group = new THREE.Group();
  group.visible = false;

  const resolution = new THREE.Vector2(1, 1);
  const cpData = new Float32Array(48 * 2);
  const cpTexture = new THREE.DataTexture(cpData, 48, 2, THREE.RedFormat, THREE.FloatType);
  cpTexture.minFilter = THREE.NearestFilter;
  cpTexture.magFilter = THREE.NearestFilter;
  cpTexture.wrapS = THREE.ClampToEdgeWrapping;
  cpTexture.wrapT = THREE.ClampToEdgeWrapping;
  cpTexture.generateMipmaps = false;
  cpTexture.needsUpdate = true;

  const skinMaterials = [];
  const skinList = Array.isArray(skins) ? skins : [skins];
  for (let i = 0; i < skinList.length; i++) {
    const material = skinList[i] && skinList[i].material;
    if (material && material.uniforms) skinMaterials.push(material);
  }
  for (let i = 0; i < skinMaterials.length; i++) {
    const uniforms = skinMaterials[i].uniforms;
    if (uniforms.uCp) uniforms.uCp.value = cpTexture;
  }

  const fractions = new Float32Array(ARROWS);
  for (let i = 0; i < ARROWS; i++) {
    fractions[i] = 0.49 - 0.47 * Math.cos(Math.PI * i / (ARROWS - 1));
  }

  const sideDataList = [];
  for (let si = 0; si < SPANS.length; si++) {
    for (let wing = 0; wing < 2; wing++) {
      const z = SPANS[si] * (wing === 0 ? -1 : 1);
      const st = {};
      station(z, st);
      const sqrtChord = Math.sqrt(st.chord);
      for (let sideIndex = 0; sideIndex < 2; sideIndex++) {
        const side = sideIndex === 0 ? 1 : -1;
        const items = [];
        for (let i = 0; i < ARROWS; i++) {
          const c = fractions[i];
          const base = new Float32Array(3);
          const normal = new Float32Array(3);
          surf(z, c, side, base);
          surfNormal(z, c, side, normal);
          let i0 = 0;
          while (i0 < NX - 2 && XS[i0 + 1] < c) i0++;
          const i1 = i0 + 1;
          const t = (c - XS[i0]) / (XS[i1] - XS[i0]);
          items.push({ base, normal, i0, i1, t, sqrtChord });
        }
        sideDataList.push({
          side,
          items,
          env: new Float32Array(ARROWS * 3),
          cols: new Float32Array(ARROWS * 3)
        });
      }
    }
  }

  const sideCount = sideDataList.length;
  const lineVertices = sideCount * (ARROWS * 9 + SEGMENTS * 6);
  const fillVertices = sideCount * SEGMENTS * 6;

  const linePos = new Float32Array(lineVertices * 3);
  const lineOther = new Float32Array(lineVertices * 3);
  const lineRoot = new Float32Array(lineVertices * 3);
  const lineOtherRoot = new Float32Array(lineVertices * 3);
  const lineColor = new Float32Array(lineVertices * 3);
  const lineSide = new Float32Array(lineVertices);
  const lineKind = new Float32Array(lineVertices);

  const fillPos = new Float32Array(fillVertices * 3);
  const fillRoot = new Float32Array(fillVertices * 3);
  const fillColor = new Float32Array(fillVertices * 3);

  const linePosAttr = new THREE.BufferAttribute(linePos, 3);
  const lineOtherAttr = new THREE.BufferAttribute(lineOther, 3);
  const lineRootAttr = new THREE.BufferAttribute(lineRoot, 3);
  const lineOtherRootAttr = new THREE.BufferAttribute(lineOtherRoot, 3);
  const lineColorAttr = new THREE.BufferAttribute(lineColor, 3);
  linePosAttr.setUsage(THREE.DynamicDrawUsage);
  lineOtherAttr.setUsage(THREE.DynamicDrawUsage);
  lineRootAttr.setUsage(THREE.DynamicDrawUsage);
  lineOtherRootAttr.setUsage(THREE.DynamicDrawUsage);
  lineColorAttr.setUsage(THREE.DynamicDrawUsage);

  const fillPosAttr = new THREE.BufferAttribute(fillPos, 3);
  const fillRootAttr = new THREE.BufferAttribute(fillRoot, 3);
  const fillColorAttr = new THREE.BufferAttribute(fillColor, 3);
  fillPosAttr.setUsage(THREE.DynamicDrawUsage);
  fillRootAttr.setUsage(THREE.DynamicDrawUsage);
  fillColorAttr.setUsage(THREE.DynamicDrawUsage);

  const lineGeometry = new THREE.BufferGeometry();
  lineGeometry.setAttribute('position', linePosAttr);
  lineGeometry.setAttribute('aOther', lineOtherAttr);
  lineGeometry.setAttribute('aRoot', lineRootAttr);
  lineGeometry.setAttribute('aOtherRoot', lineOtherRootAttr);
  lineGeometry.setAttribute('aColor', lineColorAttr);
  lineGeometry.setAttribute('aSide', new THREE.BufferAttribute(lineSide, 1));
  lineGeometry.setAttribute('aKind', new THREE.BufferAttribute(lineKind, 1));

  const fillGeometry = new THREE.BufferGeometry();
  fillGeometry.setAttribute('position', fillPosAttr);
  fillGeometry.setAttribute('aRoot', fillRootAttr);
  fillGeometry.setAttribute('aColor', fillColorAttr);

  function putLine(i, px, py, pz, ox, oy, oz, rx, ry, rz, orx, ory, orz, side, kind, r, g, b) {
    const k = i * 3;
    linePos[k] = px;
    linePos[k + 1] = py;
    linePos[k + 2] = pz;
    lineOther[k] = ox;
    lineOther[k + 1] = oy;
    lineOther[k + 2] = oz;
    lineRoot[k] = rx;
    lineRoot[k + 1] = ry;
    lineRoot[k + 2] = rz;
    lineOtherRoot[k] = orx;
    lineOtherRoot[k + 1] = ory;
    lineOtherRoot[k + 2] = orz;
    lineColor[k] = r;
    lineColor[k + 1] = g;
    lineColor[k + 2] = b;
    lineSide[i] = side;
    lineKind[i] = kind;
  }

  function writeRibbon(lv, ax, ay, az, bx, by, bz, arx, ary, arz, brx, bry, brz, r0, g0, b0, r1, g1, b1) {
    let i = lv;
    putLine(i++, ax, ay, az, bx, by, bz, arx, ary, arz, brx, bry, brz, -1, 0, r0, g0, b0);
    putLine(i++, ax, ay, az, bx, by, bz, arx, ary, arz, brx, bry, brz, 1, 0, r0, g0, b0);
    putLine(i++, bx, by, bz, ax, ay, az, brx, bry, brz, arx, ary, arz, 1, 0, r1, g1, b1);
    putLine(i++, ax, ay, az, bx, by, bz, arx, ary, arz, brx, bry, brz, -1, 0, r0, g0, b0);
    putLine(i++, bx, by, bz, ax, ay, az, brx, bry, brz, arx, ary, arz, 1, 0, r1, g1, b1);
    putLine(i++, bx, by, bz, ax, ay, az, brx, bry, brz, arx, ary, arz, -1, 0, r1, g1, b1);
    return i;
  }

  function putFill(i, px, py, pz, rx, ry, rz, r, g, b) {
    const k = i * 3;
    fillPos[k] = px;
    fillPos[k + 1] = py;
    fillPos[k + 2] = pz;
    fillRoot[k] = rx;
    fillRoot[k + 1] = ry;
    fillRoot[k + 2] = rz;
    fillColor[k] = r;
    fillColor[k + 1] = g;
    fillColor[k + 2] = b;
  }

  let iv = 0;
  for (let s = 0; s < sideCount; s++) {
    for (let i = 0; i < ARROWS; i++) {
      for (let j = 0; j < 6; j++) {
        lineSide[iv] = RIBBON_SIDES[j];
        lineKind[iv] = 0;
        iv++;
      }
      lineSide[iv] = -1;
      lineKind[iv] = 1;
      iv++;
      lineSide[iv] = 1;
      lineKind[iv] = 1;
      iv++;
      lineSide[iv] = 0;
      lineKind[iv] = 2;
      iv++;
    }
    for (let i = 0; i < SEGMENTS; i++) {
      for (let j = 0; j < 6; j++) {
        lineSide[iv] = RIBBON_SIDES[j];
        lineKind[iv] = 0;
        iv++;
      }
    }
  }

  const lineMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uResolution: { value: resolution },
      uOpacity: { value: 0 },
      uQScale: { value: 0 }
    },
    vertexShader: PRESSURE_VERT,
    fragmentShader: PRESSURE_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide
  });

  const fillMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0 },
      uQScale: { value: 0 }
    },
    vertexShader: FILL_VERT,
    fragmentShader: FILL_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1
  });

  const fillMesh = new THREE.Mesh(fillGeometry, fillMaterial);
  fillMesh.frustumCulled = false;
  fillMesh.renderOrder = 4;
  const lineMesh = new THREE.Mesh(lineGeometry, lineMaterial);
  lineMesh.frustumCulled = false;
  lineMesh.renderOrder = 5;
  group.add(fillMesh, lineMesh);

  const low = new THREE.Color(LOW);
  const high = new THREE.Color(HIGH);
  const lowRGB = new Float32Array([low.r, low.g, low.b]);
  const highRGB = new Float32Array([high.r, high.g, high.b]);

  let fade = 0;
  let lastVersion = -1;
  let lastFade = -1;
  let lastTextureVersion = -1;

  function setView(w, h, ratio) {
    resolution.set(w * ratio, h * ratio);
  }

  function update(S) {
    const rdt = Math.max(0, S.rdt);
    const target = S.show.pressure ? 1 : 0;
    fade += (target - fade) * (1 - Math.exp(-rdt / 0.35));
    if (Math.abs(target - fade) < 0.001) fade = target;

    const qScale = Math.max(0, Math.min(1, S.qbar / 3000));
    const flow = S.flow;
    const version = flow.version;

    lineMaterial.uniforms.uOpacity.value = fade;
    lineMaterial.uniforms.uQScale.value = qScale;
    fillMaterial.uniforms.uOpacity.value = fade;
    fillMaterial.uniforms.uQScale.value = qScale;
    group.visible = fade > 0.001;

    for (let i = 0; i < skinMaterials.length; i++) {
      const uniforms = skinMaterials[i].uniforms;
      if (uniforms.uPressure) uniforms.uPressure.value = fade * qScale;
    }

    if (version !== lastTextureVersion) {
      for (let i = 0; i < 48; i++) {
        cpData[i] = flow.cpU[i];
        cpData[48 + i] = flow.cpL[i];
      }
      cpTexture.needsUpdate = true;
      lastTextureVersion = version;
    }

    if (version !== lastVersion || fade !== lastFade) {
      let lv = 0;
      let fv = 0;

      for (let s = 0; s < sideCount; s++) {
        const sd = sideDataList[s];
        const items = sd.items;
        const cpArray = sd.side > 0 ? flow.cpU : flow.cpL;

        for (let i = 0; i < ARROWS; i++) {
          const it = items[i];
          const base = it.base;
          const normal = it.normal;
          const bx = base[0];
          const by = base[1];
          const bz = base[2];
          const nx = normal[0];
          const ny = normal[1];
          const nz = normal[2];
          const cp = cpArray[it.i0] + (cpArray[it.i1] - cpArray[it.i0]) * it.t;
          const col = cp < 0 ? lowRGB : highRGB;
          const i3 = i * 3;
          const len = Math.min(3.2, Math.abs(cp) * 0.55 * it.sqrtChord);
          const headLen = len < 0.22 ? len : 0.22;

          let tailX = bx, tailY = by, tailZ = bz;
          let tipX = bx, tipY = by, tipZ = bz;
          let headX = bx, headY = by, headZ = bz;
          let outerX = bx, outerY = by, outerZ = bz;

          if (cp < 0) {
            tipX = bx + nx * len;
            tipY = by + ny * len;
            tipZ = bz + nz * len;
            headX = tipX - nx * headLen;
            headY = tipY - ny * headLen;
            headZ = tipZ - nz * headLen;
            outerX = tipX;
            outerY = tipY;
            outerZ = tipZ;
          } else {
            tailX = bx + nx * len;
            tailY = by + ny * len;
            tailZ = bz + nz * len;
            headX = bx + nx * headLen;
            headY = by + ny * headLen;
            headZ = bz + nz * headLen;
            outerX = tailX;
            outerY = tailY;
            outerZ = tailZ;
          }

          sd.env[i3] = outerX;
          sd.env[i3 + 1] = outerY;
          sd.env[i3 + 2] = outerZ;
          sd.cols[i3] = col[0];
          sd.cols[i3 + 1] = col[1];
          sd.cols[i3 + 2] = col[2];

          lv = writeRibbon(
            lv,
            tailX, tailY, tailZ, headX, headY, headZ,
            bx, by, bz, bx, by, bz,
            col[0], col[1], col[2], col[0], col[1], col[2]
          );

          putLine(lv++, headX, headY, headZ, tipX, tipY, tipZ, bx, by, bz, bx, by, bz, -1, 1, col[0], col[1], col[2]);
          putLine(lv++, headX, headY, headZ, tipX, tipY, tipZ, bx, by, bz, bx, by, bz, 1, 1, col[0], col[1], col[2]);
          putLine(lv++, tipX, tipY, tipZ, headX, headY, headZ, bx, by, bz, bx, by, bz, 0, 2, col[0], col[1], col[2]);
        }

        for (let i = 0; i < SEGMENTS; i++) {
          const a = items[i].base;
          const b = items[i + 1].base;
          const i3 = i * 3;
          const j3 = (i + 1) * 3;
          lv = writeRibbon(
            lv,
            sd.env[i3], sd.env[i3 + 1], sd.env[i3 + 2],
            sd.env[j3], sd.env[j3 + 1], sd.env[j3 + 2],
            a[0], a[1], a[2], b[0], b[1], b[2],
            sd.cols[i3], sd.cols[i3 + 1], sd.cols[i3 + 2],
            sd.cols[j3], sd.cols[j3 + 1], sd.cols[j3 + 2]
          );
        }

        for (let i = 0; i < SEGMENTS; i++) {
          const a = items[i].base;
          const b = items[i + 1].base;
          const i3 = i * 3;
          const j3 = (i + 1) * 3;
          const ar = sd.cols[i3];
          const ag = sd.cols[i3 + 1];
          const ab = sd.cols[i3 + 2];
          const br = sd.cols[j3];
          const bg = sd.cols[j3 + 1];
          const bb = sd.cols[j3 + 2];
          const e0x = sd.env[i3];
          const e0y = sd.env[i3 + 1];
          const e0z = sd.env[i3 + 2];
          const e1x = sd.env[j3];
          const e1y = sd.env[j3 + 1];
          const e1z = sd.env[j3 + 2];

          let v = fv;
          putFill(v++, a[0], a[1], a[2], a[0], a[1], a[2], ar, ag, ab);
          putFill(v++, e0x, e0y, e0z, a[0], a[1], a[2], ar, ag, ab);
          putFill(v++, e1x, e1y, e1z, b[0], b[1], b[2], br, bg, bb);
          putFill(v++, a[0], a[1], a[2], a[0], a[1], a[2], ar, ag, ab);
          putFill(v++, e1x, e1y, e1z, b[0], b[1], b[2], br, bg, bb);
          putFill(v++, b[0], b[1], b[2], b[0], b[1], b[2], br, bg, bb);
          fv = v;
        }
      }

      linePosAttr.needsUpdate = true;
      lineOtherAttr.needsUpdate = true;
      lineRootAttr.needsUpdate = true;
      lineOtherRootAttr.needsUpdate = true;
      lineColorAttr.needsUpdate = true;
      fillPosAttr.needsUpdate = true;
      fillRootAttr.needsUpdate = true;
      fillColorAttr.needsUpdate = true;
      lastVersion = version;
      lastFade = fade;
    }
  }

  return { group, update, setView };
}
