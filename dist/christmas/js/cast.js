// Who is in the film.
import * as THREE from 'three';
import { makePerson, makeSnowman, Reindeer } from './actors.js';
import { buildSleigh, giftMesh } from './props.js';
import { Geo, X, T, rbox, ellipsoid, lumpyD } from './geo.js';
import { uber } from './materials.js';

const kid = o => ({ kind: 'kid', ...o }), adult = o => ({ kind: 'adult', ...o });
const PEOPLE = {
  santa: { kind: 'santa', coat: 0xc0141c, hat: 'santa', hatC: 0xc0141c, beard: 0xf7f7fa, hairStyle: 'bald', hair: 0xf2f2f5, mitten: 0x1f5a34, legs: 0xb01018, boot: 0x17120f, skin: 0xf0b898, iris: 0x2f6fae, seed: 3 },
  imp: { kind: 'imp', scarf: [0xc8202c, 0xf4ecdc], hat: 'elf', boot: 0xb3202a, iris: 0xe8a818, seed: 5, scale: 1.04 },
  k1: kid({ coat: 0xd8342c, scarf: [0xf4d35e, 0xffffff], hat: 'beanie', hatC: 0x2a6fb0, hatS: 0xf4ecdc, mitten: 0xf4d35e, seed: 1, hairStyle: 'pig', lashes: true }),
  k2: kid({ coat: 0x2f8f6b, scarf: [0xe85d3a, 0xf4ecdc], hat: 'hood', hatC: 0x2f8f6b, skin: 0x8a5638, hair: 0x1c120d, seed: 2, furTrim: true, mitten: 0xe85d3a }),
  k3: kid({ coat: 0x3a62b8, scarf: [0xffffff, 0xc8202c], hat: 'beanie', hatC: 0xe0a030, hair: 0xc0602a, seed: 4, mitten: 0xc8202c, scale: 1.08 }),
  k4: kid({ coat: 0xf0b030, scarf: [0x2a8a8a, 0xf4ecdc], hat: 'beanie', hatC: 0xc8202c, hatS: 0xffffff, skin: 0xb87a50, hair: 0x20130c, seed: 11, mitten: 0x2a8a8a, scale: .95 }),
  k5: kid({ coat: 0x8a4fb0, scarf: [0xf4b8c8, 0xffffff], hat: 'muffs', hatC: 0xf7f0ff, hairStyle: 'long', hair: 0xe0b060, seed: 12, mitten: 0xf4b8c8, lashes: true, furTrim: true, iris: 0x3f7fae }),
  k6: kid({ coat: 0x2a9aa8, scarf: [0xf0ece2, 0xe0588a], hat: 'beanie', hatC: 0xe0588a, hair: 0x3a2415, hairStyle: 'pig', seed: 13, mitten: 0xf0ece2, lashes: true, skin: 0xe8b48c, scale: .92 }),
  k7: kid({ coat: 0xe2702a, scarf: [0x2a5fb0, 0xf4ecdc], hat: 'beanie', hatC: 0x1f7a3a, hatS: 0xf4ecdc, hair: 0x6a4020, seed: 14, mitten: 0x2a5fb0 }),
  k8: kid({ coat: 0xe88aa8, scarf: [0xffffff, 0x7a3a9a], hat: 'hood', hatC: 0xe88aa8, hair: 0x120c0c, seed: 15, furTrim: true, mitten: 0xffffff, lashes: true, skin: 0xf0c8a0 }),
  mom: adult({ coat: 0x8c2f5a, scarf: [0xf0d8b0, 0xe8b0b8], hat: 'muffs', hatC: 0xf4ecdc, hairStyle: 'long', hair: 0x6a3a1c, hem: .34, flare: .25, seed: 6, lashes: true, furTrim: true }),
  dad: adult({ coat: 0x2c4f73, scarf: [0xc8202c, 0x20304a], hat: 'cap', hatC: 0x5a4636, hair: 0x2c1a10, seed: 7, skin: 0xd9a37a }),
  gran: adult({ coat: 0x4f7a4a, hair: 0xe8e8ee, hairStyle: 'bun', scarf: [0xe8c0c8, 0xffffff], glasses: true, hem: .36, flare: .24, seed: 8, scale: .92, lashes: true, furTrim: true }),
  gramps: adult({ coat: 0x7a3f2a, beard: 0xdcdce2, beardLen: .6, hair: 0xdcdce2, hat: 'beanie', hatC: 0x35506a, seed: 9, scarf: [0x35506a, 0xe8dcc0], scale: .96 }),
  a5: adult({ coat: 0x1f7f86, scarf: [0xf2b63a, 0xf4ecdc], hairStyle: 'bun', hair: 0x1a100c, skin: 0x7a4a30, hem: .36, flare: .25, seed: 16, lashes: true, furTrim: true, mitten: 0xf2b63a }),
  a6: adult({ coat: 0xc8902a, scarf: [0x7a2a2a, 0xf0e2c8], hair: 0x5a3018, beard: 0x5a3018, beardLen: .45, hat: 'beanie', hatC: 0x7a2a2a, seed: 17, mitten: 0x7a2a2a }),
  a7: adult({ coat: 0xb8242e, scarf: [0xffffff, 0x1f7a3a], hat: 'beanie', hatC: 0xffffff, hairStyle: 'long', hair: 0xd8a24a, hem: .32, flare: .24, seed: 18, lashes: true, iris: 0x3f8a5a, mitten: 0xffffff }),
  a8: adult({ coat: 0x4a4f63, scarf: [0x2a8a4a, 0xf0ece2], hat: 'santa', hatC: 0xc8202c, hair: 0x20140e, skin: 0xb8845c, seed: 19, mitten: 0x2a8a4a }),
};

export function buildCast(scene) {
  const c = { all: [], people: Object.keys(PEOPLE).filter(k => k !== 'santa' && k !== 'imp') };
  for (const k in PEOPLE) { c[k] = makePerson(PEOPLE[k]); c.all.push(c[k]); scene.add(c[k].mesh); }
  c.snow = makeSnowman({ scale: .88 }); c.all.push(c.snow); scene.add(c.snow.mesh);
  c.deer = Array.from({ length: 6 }, (_, i) => { const d = new Reindeer(i + 1); d.mesh.scale.setScalar(.92); scene.add(d.mesh); return d; });
  c.sleigh = buildSleigh(); scene.add(c.sleigh);
  // props that move
  c.gifts = [[.40, .32, .36, 0], [.36, .30, .36, 1], [.38, .24, .34, 2], [.29, .19, .27, 3, .62], [.21, .15, .20, 7], [.92, .62, .86, 0, .42], [.38, .32, .36, 4], [.36, .30, .34, 6], [.74, .52, .70, 8]].map(g => { const m = giftMesh(...g); m.userData.s = g; scene.add(m); return m; });
  const pm = uber({ env: .35 }), K = new Geo(), b = rbox(.62, .44, .5, .02, 1); K.add(b, { at: X(0, .22, 0), c: 0x9a6a3c, t: T.WOOD, r: .9 }); for (const y of [.08, .22, .36]) K.add(rbox(.66, .10, .54, .015, 1), { at: X(0, y, 0), c: 0xb07c48, t: T.WOOD, r: .9 }); K.add(rbox(.64, .02, .52, .01, 1), { at: X(0, .445, 0), c: 0xeef3ff, t: T.SNOW });
  c.crate = new THREE.Mesh(K.build(), pm); c.crate.castShadow = c.crate.receiveShadow = true; scene.add(c.crate);
  const S = new Geo(); S.add(ellipsoid(1, 1, 1, 22, 16, lumpyD(3, .07)), { c: 0xf3f7ff, t: T.SNOW, r: .85 }); const sg = S.build(); c.balls = Array.from({ length: 12 }, () => { const m = new THREE.Mesh(sg, pm); m.castShadow = true; scene.add(m); return m; });
  // reins: thin cylinders stretched between points
  c.reins = new THREE.InstancedMesh(new THREE.CylinderGeometry(.012, .012, 1, 5, 1), new THREE.MeshStandardMaterial({ color: 0x7a3a18, roughness: .6 }), 60); c.reins.frustumCulled = false; scene.add(c.reins);
  return c;
}
