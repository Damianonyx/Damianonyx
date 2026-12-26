// Humanoid skeleton definition shared by the baker and the runtime.
// Bind pose = A-pose, standing on y=0, facing +Z, height 1.80. All bind rotations identity.
// Order matters: it is the bone index order written into the model file.
const H = (name, parent, pos, tail) => ({ name, parent, pos, tail });

export const HUMANOID = [
  H('hips',      -1, [0, 0.96, 0],      [0, 1.08, -0.005]),
  H('spine',      0, [0, 1.08, -0.005], [0, 1.25, -0.015]),
  H('chest',      1, [0, 1.25, -0.015], [0, 1.49, -0.02]),
  H('neck',       2, [0, 1.49, -0.02],  [0, 1.585, 0]),
  H('head',       3, [0, 1.585, 0],     [0, 1.80, 0]),
  H('jaw',        4, [0, 1.62, 0.03],   [0, 1.575, 0.095]),
  H('clavL',      2, [0.03, 1.435, -0.01], [0.185, 1.43, -0.02]),
  H('upperArmL',  6, [0.185, 1.43, -0.02], [0.371, 1.208, -0.02]),
  H('forearmL',   7, [0.371, 1.208, -0.02], [0.535, 1.013, 0]),
  H('handL',      8, [0.535, 1.013, 0], [0.593, 0.944, 0.01]),
  H('fingersL',   9, [0.593, 0.944, 0.01], [0.655, 0.87, 0.015]),
  H('clavR',      2, [-0.03, 1.435, -0.01], [-0.185, 1.43, -0.02]),
  H('upperArmR', 11, [-0.185, 1.43, -0.02], [-0.371, 1.208, -0.02]),
  H('forearmR',  12, [-0.371, 1.208, -0.02], [-0.535, 1.013, 0]),
  H('handR',     13, [-0.535, 1.013, 0], [-0.593, 0.944, 0.01]),
  H('fingersR',  14, [-0.593, 0.944, 0.01], [-0.655, 0.87, 0.015]),
  H('thighL',     0, [0.095, 0.92, 0],  [0.105, 0.50, 0.01]),
  H('shinL',     16, [0.105, 0.50, 0.01], [0.11, 0.085, -0.02]),
  H('footL',     17, [0.11, 0.085, -0.02], [0.115, 0.025, 0.105]),
  H('toeL',      18, [0.115, 0.025, 0.105], [0.12, 0.02, 0.19]),
  H('thighR',     0, [-0.095, 0.92, 0], [-0.105, 0.50, 0.01]),
  H('shinR',     20, [-0.105, 0.50, 0.01], [-0.11, 0.085, -0.02]),
  H('footR',     21, [-0.11, 0.085, -0.02], [-0.115, 0.025, 0.105]),
  H('toeR',      22, [-0.115, 0.025, 0.105], [-0.12, 0.02, 0.19]),
];

// Accept both the plain bone arrays exported by this module and an already
// normalised { bones, boneIndex } object. Parents may be indices or names.
export function normalizeSkeleton(input, boneRadius) {
  if (input === undefined || input === null) return null;
  const source = Array.isArray(input) ? input : input.bones;
  if (!Array.isArray(source)) throw new Error('skeleton must be a bone array or an object with bones');
  const bones = new Array(source.length);
  const boneIndex = Object.create(null);
  for (let i = 0; i < source.length; i++) {
    const b = source[i];
    if (!b || typeof b.name !== 'string') throw new Error(`skeleton bone ${i} has no name`);
    if (boneIndex[b.name] !== undefined) throw new Error(`duplicate skeleton bone '${b.name}'`);
    boneIndex[b.name] = i;
    const pos = b.pos ? [b.pos[0] || 0, b.pos[1] || 0, b.pos[2] || 0] : [0, 0, 0];
    const tail = b.tail ? [b.tail[0] || 0, b.tail[1] || 0, b.tail[2] || 0] : [0, 0, 0];
    bones[i] = Object.assign({}, b, { name: b.name, parent: b.parent, pos, tail });
  }
  for (let i = 0; i < bones.length; i++) {
    const b = bones[i];
    let parent = b.parent;
    if (parent === undefined || parent === null || parent === -1) {
      parent = -1;
    } else if (typeof parent === 'number') {
      if (!Number.isInteger(parent) || parent < -1 || parent >= bones.length) {
        throw new Error(`skeleton bone '${b.name}' has an invalid parent index`);
      }
    } else if (typeof parent === 'string') {
      if (boneIndex[parent] === undefined) throw new Error(`skeleton bone '${b.name}' has unknown parent '${parent}'`);
      parent = boneIndex[parent];
    } else {
      throw new Error(`skeleton bone '${b.name}' has an invalid parent`);
    }
    if (parent === i) throw new Error(`skeleton bone '${b.name}' cannot parent itself`);
    b.parent = parent;
    if (b.radius === undefined) b.radius = radiusFor(b.name, boneRadius);
  }
  const out = { bones, boneIndex };
  if (!Array.isArray(input)) {
    for (const key of Object.keys(input)) {
      if (key !== 'bones' && key !== 'boneIndex') out[key] = input[key];
    }
  }
  return out;
}

// Apply fn(name,[x,y,z]) -> [x,y,z] to every head and tail. Returns a new array.
export function scaleSkeleton(bones, fn) {
  const out = new Array(bones.length);
  for (let i = 0; i < bones.length; i++) {
    const b = bones[i];
    out[i] = Object.assign({}, b, { name: b.name, parent: b.parent, pos: fn(b.name, b.pos), tail: fn(b.name, b.tail) });
  }
  return out;
}

// Default skinning capsule radii by bone name (base names and L/R variants).
export const BONE_RADIUS = {
  hips: 0.15, spine: 0.14, chest: 0.16, neck: 0.06, head: 0.10, jaw: 0.035,
  clav: 0.06, upperArm: 0.055, forearm: 0.045, hand: 0.04, fingers: 0.03,
  thigh: 0.085, shin: 0.055, foot: 0.045, toe: 0.035,
  clavL: 0.06, upperArmL: 0.055, forearmL: 0.045, handL: 0.04, fingersL: 0.03,
  clavR: 0.06, upperArmR: 0.055, forearmR: 0.045, handR: 0.04, fingersR: 0.03,
  thighL: 0.085, shinL: 0.055, footL: 0.045, toeL: 0.035,
  thighR: 0.085, shinR: 0.055, footR: 0.045, toeR: 0.035,
};

export function radiusFor(name, overrides) {
  if (overrides && overrides[name] !== undefined) return overrides[name];
  if (BONE_RADIUS[name] !== undefined) return BONE_RADIUS[name];
  for (const k in BONE_RADIUS) if (name.startsWith(k)) return BONE_RADIUS[k];
  return 0.05;
}
