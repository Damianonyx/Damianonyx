import * as THREE from '../../vendor/three.module.js';
import { MeshoptDecoder } from '../../vendor/meshopt_decoder.mjs';

export async function parseModel(arrayBuffer) {
  await MeshoptDecoder.ready;
  if (!(arrayBuffer instanceof ArrayBuffer)) {
    throw new TypeError('parseModel: expected ArrayBuffer');
  }
  if (arrayBuffer.byteLength < 8) {
    throw new Error('parseModel: file too small');
  }
  const view = new DataView(arrayBuffer);
  const magic = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3)
  );
  if (magic !== 'LXM1') {
    throw new Error('parseModel: invalid magic ' + magic);
  }
  const jsonLen = view.getUint32(4, true);
  const binStart = 8 + jsonLen;
  if (binStart > arrayBuffer.byteLength) {
    throw new Error('parseModel: truncated header');
  }
  const jsonBytes = new Uint8Array(arrayBuffer, 8, jsonLen);
  let jsonText;
  try {
    jsonText = new TextDecoder('utf-8').decode(jsonBytes);
  } catch (e) {
    throw new Error('parseModel: invalid UTF-8 JSON');
  }
  let json;
  try {
    json = JSON.parse(jsonText);
  } catch (e) {
    throw new Error('parseModel: invalid JSON: ' + e.message);
  }
  const name = json.name || 'unknown';
  const skinned = !!json.skinned;
  const stride = json.stride | 0;
  const vertexCount = json.vertexCount | 0;
  if (!json.vertices || !json.lods) {
    throw new Error(`parseModel(${name}): missing vertices/lods`);
  }
  if (!json.bbox || !json.bbox.min || !json.bbox.max) {
    throw new Error(`parseModel(${name}): missing bbox`);
  }
  const min = json.bbox.min;
  const max = json.bbox.max;
  const vOff = json.vertices.off | 0;
  const vLen = json.vertices.len | 0;
  if (vOff < 0 || vLen < 0 || binStart + vOff + vLen > arrayBuffer.byteLength) {
    throw new Error(`parseModel(${name}): vertex data out of bounds`);
  }
  const vSource = new Uint8Array(arrayBuffer, binStart + vOff, vLen);
  const vTarget = new Uint8Array(vertexCount * stride);
  MeshoptDecoder.decodeVertexBuffer(vTarget, vertexCount, stride, vSource);
  const pos = new Float32Array(vertexCount * 3);
  const nrm = new Float32Array(vertexCount * 3);
  const col = new Uint8Array(vertexCount * 3);
  const surf = new Uint8Array(vertexCount * 4);
  const mat = new Uint8Array(vertexCount);
  let skinIndex = null;
  let skinWeight = null;
  if (skinned) {
    skinIndex = new Uint16Array(vertexCount * 4);
    skinWeight = new Uint8Array(vertexCount * 4);
  }
  const dv = new DataView(vTarget.buffer, vTarget.byteOffset, vTarget.byteLength);
  const dx = max[0] - min[0];
  const dy = max[1] - min[1];
  const dz = max[2] - min[2];
  for (let i = 0; i < vertexCount; i++) {
    const b = i * stride;
    const px = dv.getUint16(b + 0, true);
    const py = dv.getUint16(b + 2, true);
    const pz = dv.getUint16(b + 4, true);
    pos[i * 3] = min[0] + (px / 65535) * dx;
    pos[i * 3 + 1] = min[1] + (py / 65535) * dy;
    pos[i * 3 + 2] = min[2] + (pz / 65535) * dz;
    mat[i] = dv.getUint8(b + 6);
    const emissive = dv.getUint8(b + 7);
    nrm[i * 3] = dv.getInt8(b + 8) / 127;
    nrm[i * 3 + 1] = dv.getInt8(b + 9) / 127;
    nrm[i * 3 + 2] = dv.getInt8(b + 10) / 127;
    const ao = dv.getUint8(b + 11);
    col[i * 3] = dv.getUint8(b + 12);
    col[i * 3 + 1] = dv.getUint8(b + 13);
    col[i * 3 + 2] = dv.getUint8(b + 14);
    const packed = dv.getUint8(b + 15);
    const rough = ((packed >> 3) & 31) / 31;
    const metal = (packed & 7) / 7;
    surf[i * 4] = ao;
    surf[i * 4 + 1] = Math.round(rough * 255);
    surf[i * 4 + 2] = Math.round(metal * 255);
    surf[i * 4 + 3] = emissive;
    if (skinned) {
      skinIndex[i * 4] = dv.getUint8(b + 16);
      skinIndex[i * 4 + 1] = dv.getUint8(b + 17);
      skinIndex[i * 4 + 2] = dv.getUint8(b + 18);
      skinIndex[i * 4 + 3] = dv.getUint8(b + 19);
      skinWeight[i * 4] = dv.getUint8(b + 20);
      skinWeight[i * 4 + 1] = dv.getUint8(b + 21);
      skinWeight[i * 4 + 2] = dv.getUint8(b + 22);
      skinWeight[i * 4 + 3] = dv.getUint8(b + 23);
    }
  }
  const posAttr = new THREE.BufferAttribute(pos, 3);
  const nrmAttr = new THREE.BufferAttribute(nrm, 3);
  const colAttr = new THREE.BufferAttribute(col, 3, true);
  const surfAttr = new THREE.BufferAttribute(surf, 4, true);
  const matAttr = new THREE.BufferAttribute(mat, 1, false);
  let skinIndexAttr = null;
  let skinWeightAttr = null;
  if (skinned) {
    skinIndexAttr = new THREE.BufferAttribute(skinIndex, 4, false);
    skinWeightAttr = new THREE.BufferAttribute(skinWeight, 4, true);
  }
  const bbMin = new THREE.Vector3(min[0], min[1], min[2]);
  const bbMax = new THREE.Vector3(max[0], max[1], max[2]);
  const center = new THREE.Vector3().addVectors(bbMin, bbMax).multiplyScalar(0.5);
  let radius = center.distanceTo(bbMax);
  if (skinned) radius *= 1.4;
  const sphere = new THREE.Sphere(center, radius);
  const box = new THREE.Box3(bbMin, bbMax);
  const lods = [];
  for (let li = 0; li < json.lods.length; li++) {
    const lod = json.lods[li];
    const iOff = lod.off | 0;
    const iLen = lod.len | 0;
    const indexCount = lod.indexCount | 0;
    if (iOff < 0 || iLen < 0 || binStart + iOff + iLen > arrayBuffer.byteLength) {
      throw new Error(`parseModel(${name}): lod ${li} out of bounds`);
    }
    const iSource = new Uint8Array(arrayBuffer, binStart + iOff, iLen);
    const iTarget = new Uint8Array(indexCount * 4);
    MeshoptDecoder.decodeIndexBuffer(iTarget, indexCount, 4, iSource);
    const idx32 = new Uint32Array(iTarget.buffer, iTarget.byteOffset, indexCount);
    let index;
    if (vertexCount < 65536) {
      index = new Uint16Array(indexCount);
      for (let i = 0; i < indexCount; i++) index[i] = idx32[i];
    } else {
      index = idx32;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', posAttr);
    geo.setAttribute('normal', nrmAttr);
    geo.setAttribute('color', colAttr);
    geo.setAttribute('aSurf', surfAttr);
    geo.setAttribute('aMat', matAttr);
    if (skinned) {
      geo.setAttribute('skinIndex', skinIndexAttr);
      geo.setAttribute('skinWeight', skinWeightAttr);
    }
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.boundingBox = box;
    geo.boundingSphere = sphere;
    lods.push(geo);
  }
  const bones = json.bones || [];
  const boneIndex = {};
  for (let i = 0; i < bones.length; i++) boneIndex[bones[i].name] = i;
  const sockets = json.sockets || {};
  return {
    name,
    skinned,
    bones,
    boneIndex,
    sockets,
    bbox: { min: min.slice(), max: max.slice() },
    lods,
    extra: json.extra
  };
}

export async function loadModels(names, onProgress) {
  await MeshoptDecoder.ready;
  const result = new Map();
  const total = names.length;
  let completed = 0;
  const queue = names.slice();
  const workers = [];
  const maxParallel = 6;
  const worker = async () => {
    while (queue.length) {
      const name = queue.shift();
      const url = new URL('../../models/' + name + '.bin', import.meta.url);
      let res;
      try {
        res = await fetch(url);
      } catch (e) {
        throw new Error(`Failed to fetch model ${name}: ${e.message}`);
      }
      if (!res.ok) {
        throw new Error(`Failed to load model ${name}: HTTP ${res.status} ${res.statusText}`);
      }
      let buf;
      try {
        buf = await res.arrayBuffer();
      } catch (e) {
        throw new Error(`Failed to read model ${name}: ${e.message}`);
      }
      let model;
      try {
        model = await parseModel(buf);
      } catch (e) {
        throw new Error(`Failed to parse model ${name}: ${e.message}`);
      }
      result.set(name, model);
      completed++;
      if (onProgress) onProgress(completed / total, name);
    }
  };
  for (let i = 0; i < Math.min(maxParallel, total); i++) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return result;
}
