// ---------------------------------------------------------------------------
// w_grenade.mjs — M67-like fragmentation grenade.
// Pineapple body with fuse, spoon lever, safety ring and pin. Olive drab with
// yellow stencil markings. ~0.095 m tall.
// ---------------------------------------------------------------------------
import * as S from '../sdf.mjs';
import {
  C, M, zcyl, xcyl, ycyl, screw, edgeWear, sock, makeSculpt,
} from './_gun.mjs';

const PI = Math.PI;

export function build() {
  const sockets = {
    muzzle: sock(0, 0.062, 0),
    eject:  sock(0.020, 0.030, 0),
    gripR:  sock(0, 0.000, 0.030),
    gripL:  sock(0, -0.020, 0.020),
    stock:  sock(0, -0.032, 0),
    sight:  sock(0, 0.070, -0.030),
    mag:    sock(0, -0.032, 0),
  };
  const extra = {
    gripRAxis: [0, 0, 1],
    gripLAxis: [0, 0, 1],
    length: 0.095,
  };
  const sc = makeSculpt('w_grenade', sockets, extra);

  // ================================================================== body ==
  const body = sc.part('body', { res: 0.0013, tris: 2600, simplifyError: 0.0010 });
  body.add(S.ellipsoid(0.030, 0.032, 0.030),
    { mat: M.GUNMETAL, color: C.olive, rough: 0.62, metal: 0.35, k: 0.0010 });

  // pineapple segmentation: 6 meridians + 5 parallels, cut as shallow grooves
  for (let i = 0; i < 6; i++) {
    const a = i * PI / 6;
    body.groove(S.box(0.0011, 0.040, 0.040).rot(0, a, 0),
      { width: 0.0022, depth: 0.0016, k: 0.0004, mat: M.GUNMETAL,
        color: C.olive2, rough: 0.72, metal: 0.30 });
  }
  for (let i = 0; i < 5; i++) {
    const y = -0.024 + i * 0.012;
    body.groove(S.box(0.040, 0.0011, 0.040).at(0, y, 0),
      { width: 0.0022, depth: 0.0016, k: 0.0004, mat: M.GUNMETAL,
        color: C.olive2, rough: 0.72, metal: 0.30 });
  }
  // filler plug on the bottom
  body.add(S.cyl(0.004, 0.008).at(0, -0.031, 0),
    { mat: M.GUNMETAL, color: C.olive2, rough: 0.55, metal: 0.55, k: 0.0006 });
  screw(body, 0, -0.034, 0, [0, -1, 0], 0.0030);

  // yellow stencil: two bands + a data block, painted per vertex
  body.paint((x, y, z, d, out) => {
    if (out === undefined && d !== null && typeof d === 'object') { out = d; d = undefined; }
    if (!out) return;
    const band = (y > 0.006 && y < 0.011) || (y > -0.016 && y < -0.012);
    const block = (z > 0.024 && x > -0.010 && x < 0.010 && y > 0.014 && y < 0.022);
    if (band || block) {
      out.r = C.yellow[0]; out.g = C.yellow[1]; out.b = C.yellow[2];
      out.mat = M.PAINT; out.rough = 0.62; out.metal = 0.0;
    }
  });
  body.paint(edgeWear(body, { amount: 0.40, dustAmt: 0.35, seed: 301 }));

  // ================================================================== fuse ==
  const fuse = sc.part('fuse', { res: 0.0012, tris: 900, simplifyError: 0.0010 });
  fuse.add(S.cyl(0.010, 0.010).at(0, 0.040, 0),
    { mat: M.GUNMETAL, color: C.olive2, rough: 0.50, metal: 0.60, k: 0.0008 });
  fuse.add(S.cyl(0.006, 0.013).at(0, 0.050, 0),
    { mat: M.GUNMETAL, color: C.olive, rough: 0.48, metal: 0.65, k: 0.0008 });
  fuse.add(S.cyl(0.004, 0.008).at(0, 0.058, 0),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.42, metal: 0.85, k: 0.0006 });
  // safety pin + ring
  fuse.add(xcyl(0.010, 0.0018).at(0, 0.058, -0.004),
    { mat: M.GUNMETAL, color: C.steel, rough: 0.35, metal: 0.92, k: 0.0004 });
  fuse.add(S.torus(0.012, 0.0016).rot(0, 0, PI / 2).at(0, 0.062, -0.010),
    { mat: M.GUNMETAL, color: C.steel, rough: 0.35, metal: 0.92, k: 0.0004 });
  fuse.paint(edgeWear(fuse, { amount: 0.45, dustAmt: 0.25, seed: 311 }));

  // ================================================================= spoon ==
  const spoon = sc.part('spoon', { res: 0.0015, tris: 500, simplifyError: 0.0012 });
  const spoonPts = [
    [0, 0.060, -0.004],
    [0, 0.056, 0.006],
    [0, 0.044, 0.016],
    [0, 0.028, 0.026],
    [0, 0.010, 0.031],
    [0, -0.006, 0.030],
  ];
  spoon.add(S.strap(spoonPts, 0.004, 0.0012, [1, 0, 0]),
    { mat: M.GUNMETAL, color: C.olive2, rough: 0.45, metal: 0.70, k: 0.0006 });
  spoon.add(S.box(0.006, 0.004, 0.006).at(0, 0.058, -0.002),
    { mat: M.GUNMETAL, color: C.olive, rough: 0.48, metal: 0.65, k: 0.0006 });
  spoon.paint(edgeWear(spoon, { amount: 0.40, dustAmt: 0.30, seed: 321 }));

  return sc;
}

export default build;
