// src/stage3d.js — HDR studio environment and shared, light-free PBR materials.
import * as THREE from 'three';
import { C } from './kit.js';

let sharedEnv = null;

/** Hex/sRGB input to a THREE.Color in the renderer's linear working space. */
export function col(hex) {
  if (hex && hex.isColor) return hex.clone();
  const c = new THREE.Color();
  if (typeof hex === 'number') c.setHex(hex);
  else c.set(hex == null ? C.ink : hex);
  // ColorManagement performs the sRGB -> linear conversion when enabled.
  if (!THREE.ColorManagement.enabled) c.convertSRGBToLinear();
  return c;
}

function resolveEnv(value) {
  if (!value) return sharedEnv;
  if (value.isTexture) return value;
  if (value.texture && value.texture.isTexture) return value.texture;
  if (value.env) return resolveEnv(value.env);
  return sharedEnv;
}

/**
 * Build a small HDR studio for PMREM. Everything is emissive basic geometry:
 * no lights, shadows, transmission or physical-material features are needed.
 */
export function makeEnv(renderer) {
  const studio = new THREE.Scene();
  studio.background = col(C.night);

  // A purple room with a vertical gradient, seen from the inside.
  const roomGeo = new THREE.SphereGeometry(45, 32, 20);
  const rp = roomGeo.attributes.position;
  const roomColors = new Float32Array(rp.count * 3);
  const low = col(C.night);
  const high = col(C.purple);
  const tmp = new THREE.Color();
  for (let i = 0; i < rp.count; i++) {
    const k = THREE.MathUtils.clamp((rp.getY(i) / 45 + 1) * 0.5, 0, 1);
    tmp.copy(low).lerp(high, Math.pow(k, 1.35));
    roomColors[i * 3] = tmp.r;
    roomColors[i * 3 + 1] = tmp.g;
    roomColors[i * 3 + 2] = tmp.b;
  }
  roomGeo.setAttribute('color', new THREE.BufferAttribute(roomColors, 3));
  const room = new THREE.Mesh(roomGeo, new THREE.MeshBasicMaterial({
    color: col(C.chrome), vertexColors: true, side: THREE.BackSide
  }));
  studio.add(room);

  const panel = (w, h, position, hex, intensity) => {
    const material = new THREE.MeshBasicMaterial({
      color: col(hex).multiplyScalar(intensity),
      side: THREE.DoubleSide,
      toneMapped: false
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
    mesh.position.set(position[0], position[1], position[2]);
    mesh.lookAt(0, 0, 0);
    studio.add(mesh);
    return mesh;
  };

  // Large softboxes: overhead ivory, left chrome, right violet, silver behind the camera.
  panel(24, 4.2, [0, 12, 0], C.ivory, 6.0);
  panel(5.0, 18, [-13, 2, 0], C.chrome, 4.2);
  panel(1.0, 15, [-10, 1, 3], C.blue, 3.2);
  panel(6, 16, [13, 1, -2], C.violet, 2.4);
  panel(3.4, 16, [12, 2, 5], C.silver, 3.4);
  panel(14, 1.1, [0, 7, -11], C.lilac, 2.4);
  panel(17, 6.5, [0, 6.5, 17], C.silver, 1.7);
  panel(20, 1.2, [0, 0.9, 18], C.ivory, 3.2);

  // Narrow HDR strips make the long, liquid-chrome line reflections.
  for (let i = 0; i < 5; i++) {
    const a = i * Math.PI * 2 / 5 + 0.22;
    panel(0.42, 12,
      [Math.cos(a) * 16, 1.5, Math.sin(a) * 16],
      i % 2 ? C.chrome : C.ivory,
      10 + (i % 3) * 1.2);
  }

  // A crisp bright horizon and a darker lower edge are important for chrome.
  const horizon = new THREE.Mesh(
    new THREE.CylinderGeometry(26, 26, 0.16, 64, 1, true),
    new THREE.MeshBasicMaterial({
      color: col(C.ice).multiplyScalar(1.8),
      side: THREE.BackSide,
      toneMapped: false
    })
  );
  studio.add(horizon);
  const lowerHorizon = new THREE.Mesh(
    new THREE.CylinderGeometry(25.8, 25.8, 1.1, 64, 1, true),
    new THREE.MeshBasicMaterial({
      color: col(C.night).multiplyScalar(0.45), side: THREE.BackSide
    })
  );
  lowerHorizon.position.y = -0.62;
  studio.add(lowerHorizon);

  // Low blue floor glow, with a smaller ice core for a soft reflection.
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(17, 48),
    new THREE.MeshBasicMaterial({
      color: col(C.violet).multiplyScalar(0.7),
      side: THREE.DoubleSide,
      toneMapped: false
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -9;
  studio.add(floor);
  const floorCore = new THREE.Mesh(
    new THREE.CircleGeometry(6, 40),
    new THREE.MeshBasicMaterial({
      color: col(C.blue).multiplyScalar(1.1),
      side: THREE.DoubleSide,
      toneMapped: false
    })
  );
  floorCore.rotation.x = -Math.PI / 2;
  floorCore.position.y = -8.96;
  studio.add(floorCore);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(studio, 0.015, 0.1, 100);
  sharedEnv = target.texture;

  studio.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      const materials = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of materials) m.dispose();
    }
  });
  pmrem.dispose();
  return { env: sharedEnv };
}

/** Mirror-like metal; optional env override is useful during construction. */
export function chrome({ tint = C.chrome, rough = 0.07, env, envMapIntensity = 1.35, ...extra } = {}) {
  return new THREE.MeshStandardMaterial({
    ...extra,
    color: col(tint),
    metalness: 1,
    roughness: rough,
    envMap: resolveEnv(env),
    envMapIntensity
  });
}

/** Glossy lacquer or painted metal. */
export function gloss({ color = C.purple, rough = 0.25, metal = 0, env, envMapIntensity = 1.1, ...extra } = {}) {
  return new THREE.MeshStandardMaterial({
    ...extra,
    color: col(color),
    metalness: metal,
    roughness: rough,
    envMap: resolveEnv(env),
    envMapIntensity
  });
}

/** Softer painted/brushed surfaces for ivory guards and wooden parts. */
export function satin({ color = C.silver, rough = 0.42, metal = 0.12, env, envMapIntensity = 0.9, ...extra } = {}) {
  return new THREE.MeshStandardMaterial({
    ...extra,
    color: col(color),
    metalness: metal,
    roughness: rough,
    envMap: resolveEnv(env),
    envMapIntensity
  });
}
