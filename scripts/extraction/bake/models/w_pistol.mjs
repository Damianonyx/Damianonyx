// ---------------------------------------------------------------------------
// w_pistol.mjs — 9 mm striker-fired pistol.
// Approximately 185 x 135 x 30 mm.  Muzzle +Z, top +Y, origin at the grip.
// The dust cover is exactly 16 mm high and the grip is raked by 18 degrees.
// ---------------------------------------------------------------------------
import * as S from '../sdf.mjs';
import {
  C, M, zcyl, xcyl, rail, screw, stipple, edgeWear, serrations, sock, makeSculpt, seam,
} from './_gun.mjs';

const PI = Math.PI;
const BORE = 0.052;
const RAKE = 18 * PI / 180;
const GRIP_TOP = 0.022;
const GRIP_BOT = -0.062;
const GRIP_SHIFT = Math.tan(RAKE) * (GRIP_TOP - GRIP_BOT);
const GRIP_CZ = 0.010;
const GRIP_BOT_CZ = GRIP_CZ - GRIP_SHIFT;
const WORN = [0.74, 0.75, 0.77];

function finish(part, seed, amount = 0.68, dustAmt = 0.28) {
  part.paint(edgeWear(part, {
    amount, dustAmt, seed, wearColor: WORN, lo: 0.075, hi: 0.32,
  }));
}

export function build() {
  const sockets = {
    muzzle: sock(0, BORE, 0.145),
    eject:  sock(-0.015, 0.054, 0.075),
    gripR:  sock(0, -0.050, -0.015),
    gripL:  sock(0, -0.040, 0.020),
    stock:  sock(0, -0.060, -0.020),
    sight:  sock(0, 0.068, -0.010),
    mag:    sock(0, -0.064, GRIP_BOT_CZ),
  };
  const extra = {
    gripRAxis: [0, -0.951, -0.309],
    gripLAxis: [0, -0.951, 0.309],
    length: 0.185,
  };
  const sc = makeSculpt('w_pistol', sockets, extra);

  // ================================================================== slide ==
  const sld = sc.part('slide', { res: 0.0012, tris: 5000, simplifyError: 0.0009 });
  const slProfile = [
    [-0.025, 0.038], [-0.025, 0.058], [-0.019, 0.064], [0.135, 0.064],
    [0.145, 0.057], [0.145, 0.045], [0.138, 0.038],
  ];
  sld.add(S.poly(slProfile, 0.0145, 0.0010, 'x'),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.40, metal: 0.87, k: 0.0008 });

  // Ejection port and barrel, with a steel bolt surface inside the recess.
  sld.sub(S.box(0.0080, 0.0120, 0.025).at(-0.0145, 0.052, 0.075),
    { k: 0.0005, mat: M.GUNMETAL, color: C.dark, rough: 0.54, metal: 0.76 });
  sld.add(S.box(0.0030, 0.0090, 0.021).at(-0.0100, 0.052, 0.075),
    { mat: M.GUNMETAL, color: C.steel, rough: 0.28, metal: 0.96, k: 0.0004 });
  sld.add(zcyl(0.060, 0.0075).at(0, BORE, 0.085),
    { mat: M.GUNMETAL, color: C.steel, rough: 0.28, metal: 0.96, k: 0.0004 });
  sld.sub(zcyl(0.006, 0.0045).at(0, BORE, 0.145),
    { k: 0.00035, mat: M.GUNMETAL, color: C.dark, rough: 0.58, metal: 0.72 });

  // Front and rear serrations on both sides.
  serrations(sld, { at: 0.0145, into: -1, y0: 0.043, y1: 0.061, z0: -0.018, z1: 0.005, n: 6, tilt: 0.30 });
  serrations(sld, { at: -0.0145, into: 1, y0: 0.043, y1: 0.061, z0: -0.018, z1: 0.005, n: 6, tilt: -0.30 });
  serrations(sld, { at: 0.0145, into: -1, y0: 0.043, y1: 0.061, z0: 0.110, z1: 0.135, n: 5, tilt: -0.30 });
  serrations(sld, { at: -0.0145, into: 1, y0: 0.043, y1: 0.061, z0: 0.110, z1: 0.135, n: 5, tilt: 0.30 });

  // Low dotted sights; all sight geometry stays below Y=0.068.
  sld.add(S.box(0.006, 0.0015, 0.005).at(0, 0.065, 0.137),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.43, metal: 0.84, k: 0.0004 });
  sld.add(S.box(0.0025, 0.0015, 0.003).at(0, 0.0665, 0.137),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.40, metal: 0.88, k: 0.00035 });
  sld.add(S.cyl(0.0007, 0.0010).rot(PI / 2, 0, 0).at(0, 0.067, 0.140),
    { mat: M.EMISSIVE, color: C.white, emit: 0.45, rough: 0.28, metal: 0.10, k: 0.00025 });
  sld.add(S.box(0.010, 0.0020, 0.005).at(0, 0.065, -0.015),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.43, metal: 0.84, k: 0.0004 });
  sld.sub(S.box(0.003, 0.003, 0.006).at(0, 0.067, -0.015),
    { k: 0.0003, mat: M.GUNMETAL, color: C.dark, rough: 0.58, metal: 0.72 });
  sld.add(S.cyl(0.0007, 0.0010).rot(PI / 2, 0, 0).at(-0.003, 0.067, -0.012),
    { mat: M.EMISSIVE, color: C.white, emit: 0.45, rough: 0.28, metal: 0.10, k: 0.00025 });
  sld.add(S.cyl(0.0007, 0.0010).rot(PI / 2, 0, 0).at(0.003, 0.067, -0.012),
    { mat: M.EMISSIVE, color: C.white, emit: 0.45, rough: 0.28, metal: 0.10, k: 0.00025 });

  // Slide stop, takedown lever and panel seams.
  sld.add(S.box(0.0020, 0.0035, 0.012).at(0.0150, 0.047, 0.025),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.43, metal: 0.84, k: 0.0004 });
  sld.add(S.box(0.0020, 0.0035, 0.010).at(0.0150, 0.047, 0.055),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.43, metal: 0.84, k: 0.0004 });
  sld.add(S.box(0.0020, 0.0035, 0.010).at(-0.0150, 0.047, 0.025),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.43, metal: 0.84, k: 0.0004 });
  seam(sld, 0.0145, 0.041, -0.020, 0.0145, 0.041, 0.140, { width: 0.0008, depth: 0.0006 });
  seam(sld, -0.0145, 0.041, -0.020, -0.0145, 0.041, 0.140, { width: 0.0008, depth: 0.0006 });
  finish(sld, 201, 0.76, 0.20);

  // ================================================================== frame ==
  const fr = sc.part('frame', { res: 0.0014, tris: 4000, simplifyError: 0.0010 });
  // Dust cover: Y 0.038 -> 0.022, exactly 16 mm high.
  const dustProfile = [
    [0.015, 0.038], [0.145, 0.038], [0.145, 0.022], [0.030, 0.022], [0.015, 0.028],
  ];
  fr.add(S.poly(dustProfile, 0.0140, 0.0010, 'x'),
    { mat: M.POLYMER, color: C.anod3, rough: 0.58, metal: 0.10, k: 0.0009 });
  // Rear frame is a shaped trigger housing, not a tall box below the slide.
  const rearProfile = [
    [-0.025, 0.038], [0.025, 0.038], [0.030, 0.022], [0.020, 0.004],
    [0.005, -0.002], [-0.015, 0.000], [-0.028, 0.012], [-0.030, 0.026],
  ];
  fr.add(S.poly(rearProfile, 0.0140, 0.0012, 'x'),
    { mat: M.POLYMER, color: C.anod3, rough: 0.58, metal: 0.10, k: 0.0009 });
  // Beaver tail kicks back over the grip and blends into the rear frame.
  const tailProfile = [
    [-0.038, 0.026], [-0.034, 0.038], [-0.015, 0.038], [-0.008, 0.030],
    [-0.015, 0.020], [-0.030, 0.018],
  ];
  fr.add(S.poly(tailProfile, 0.0135, 0.0012, 'x'),
    { mat: M.POLYMER, color: C.anod3, rough: 0.60, metal: 0.08, k: 0.0009 });

  // Open trigger guard, with the path expressed as [0,y,z].
  fr.add(S.strap([
    [0, 0.022, 0.020], [0, 0.002, 0.022], [0, -0.012, 0.038],
    [0, -0.014, 0.070], [0, -0.002, 0.092], [0, 0.022, 0.095],
  ], 0.0020, 0.0013, [1, 0, 0]),
    { mat: M.POLYMER, color: C.anod3, rough: 0.60, metal: 0.10, k: 0.0007 });
  fr.add(S.tube([[0, 0.022, 0.055], [0, 0.006, 0.050], [0, -0.006, 0.055]],
    [0.0019, 0.0017, 0.0014], 0.00045),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.40, metal: 0.88, k: 0.0004 });
  fr.add(S.box(0.0015, 0.005, 0.0010).at(0, 0.004, 0.052),
    { mat: M.GUNMETAL, color: C.anod3, rough: 0.48, metal: 0.72, k: 0.00035 });

  // Accessory rail under the dust cover.
  rail(fr, { z0: 0.098, z1: 0.140, y: 0.022, x: 0, w: 0.018, h: 0.006,
             dir: -1, pitch: 0.010, slotW: 0.0040, slotD: 0.0032 });
  screw(fr, 0.0140, 0.030, 0.005, [1, 0, 0], 0.0020);
  screw(fr, -0.0140, 0.030, 0.005, [-1, 0, 0], 0.0020);
  screw(fr, 0.0140, 0.030, 0.025, [1, 0, 0], 0.0018);
  screw(fr, -0.0140, 0.030, 0.025, [-1, 0, 0], 0.0018);
  finish(fr, 211, 0.46, 0.36);

  // =================================================================== grip ==
  const grp = sc.part('grip', { res: 0.0015, tris: 2400, simplifyError: 0.0012 });
  const topRear = GRIP_CZ - 0.020, topFront = GRIP_CZ + 0.020;
  const botRear = GRIP_BOT_CZ - 0.020, botFront = GRIP_BOT_CZ + 0.020;
  const gripProfile = [
    [topRear, GRIP_TOP], [topFront, GRIP_TOP], [topFront + 0.002, 0.008],
    [botFront + 0.002, -0.040], [botFront, GRIP_BOT], [botRear, GRIP_BOT],
    [botRear - 0.002, -0.044], [topRear - 0.002, 0.006],
  ];
  grp.add(S.poly(gripProfile, 0.0145, 0.0018, 'x'),
    { mat: M.POLYMER, color: C.anod3, rough: 0.60, metal: 0.10, k: 0.0010 });
  // Palm swell is subtle and remains inside the 30 mm width budget.
  grp.add(S.ellipsoid(0.0147, 0.030, 0.017).at(0, -0.020, GRIP_CZ - GRIP_SHIFT * 0.45),
    { mat: M.POLYMER, color: C.anod3, rough: 0.62, metal: 0.08, k: 0.0008 });
  // Finger grooves follow the raked front strap instead of floating ahead of it.
  for (let i = 0; i < 3; i++) {
    const y = -0.006 - i * 0.020;
    const t = (GRIP_TOP - y) / (GRIP_TOP - GRIP_BOT);
    const frontZ = GRIP_CZ + 0.020 - GRIP_SHIFT * t;
    grp.sub(xcyl(0.018, 0.0032).at(0, y, frontZ + 0.001), { k: 0.0007 });
  }
  stipple(grp, { amp: 0.00045, scale: 720 });
  screw(grp, 0, GRIP_BOT - 0.001, GRIP_BOT_CZ, [0, -1, 0], 0.0026);
  finish(grp, 221, 0.40, 0.42);

  // =================================================================== light ==
  const lt = sc.part('light', { res: 0.0015, tris: 1400, simplifyError: 0.0012 });
  lt.add(S.box(0.010, 0.004, 0.020).at(0, 0.017, 0.115),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.43, metal: 0.82, k: 0.0006 });
  lt.add(zcyl(0.010, 0.0070).at(0, 0.010, 0.120),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.40, metal: 0.90, k: 0.0006 });
  lt.add(zcyl(0.0010, 0.0060).at(0, 0.010, 0.132),
    { mat: M.GLASS, color: C.glass, rough: 0.045, metal: 0.0, k: 0.0002 });
  lt.add(S.box(0.003, 0.004, 0.006).at(0.008, 0.012, 0.108),
    { mat: M.POLYMER, color: C.anod3, rough: 0.58, metal: 0.20, k: 0.0004 });
  finish(lt, 231, 0.56, 0.25);

  // Magazine base/floorplate, rotated with the grip rather than left horizontal.
  const mg = sc.part('mag', { res: 0.0018, tris: 900, simplifyError: 0.0013 });
  mg.add(S.box(0.0145, 0.0020, 0.017).rot(RAKE, 0, 0).at(0, GRIP_BOT + 0.002, GRIP_BOT_CZ),
    { mat: M.POLYMER, color: C.anod3, rough: 0.60, metal: 0.10, k: 0.0007 });
  mg.add(S.box(0.0100, 0.0012, 0.012).rot(RAKE, 0, 0).at(0, GRIP_BOT + 0.003, GRIP_BOT_CZ),
    { mat: M.POLYMER, color: C.anod2, rough: 0.54, metal: 0.20, k: 0.0005 });
  mg.sub(S.box(0.0150, 0.0008, 0.0012).rot(RAKE, 0, 0).at(0, GRIP_BOT + 0.001, GRIP_BOT_CZ + 0.008),
    { k: 0.00025, mat: M.POLYMER, color: C.black, rough: 0.72, metal: 0 });
  finish(mg, 241, 0.36, 0.42);

  return sc;
}

export default build;
