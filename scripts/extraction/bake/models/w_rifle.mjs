// ---------------------------------------------------------------------------
// w_rifle.mjs — modern short-barrelled 5.56 carbine.
// Metres, Y up, muzzle +Z.  The origin is the pistol grip; the completed
// weapon is approximately 0.81 m long with the collapsible stock installed.
// ---------------------------------------------------------------------------
import * as S from '../sdf.mjs';
import {
  C, M, zcyl, xcyl, rail, screw, stipple, edgeWear, curvedMag, mlok,
  slingLoop, sock, makeSculpt, seam,
} from './_gun.mjs';

const PI = Math.PI;
const BORE = 0.040;
const WORN = [0.72, 0.74, 0.76];

// The palette in _gun.mjs is authored in sRGB.  The baker writes these
// straight through, so they have to be converted to LINEAR here or the
// furniture comes out two stops too bright.  Only the magazine keeps any tan:
// everything else is near-black.
const S2L = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
// NB: the sRGB->linear helper is `LC`, not `C` -- `C` is the _gun.mjs palette.
const LC = (r, g, b) => [S2L(r), S2L(g), S2L(b)];
const POLY_BLK = LC(0.13, 0.13, 0.14);   // near-black polymer furniture
const POLY_BLK2 = LC(0.105, 0.105, 0.115);
const POLY_BLK3 = LC(0.080, 0.080, 0.088);
const MAG_TAN = LC(0.30, 0.27, 0.22);    // the magazine only, slightly tan
const MAG_TAN2 = LC(0.255, 0.230, 0.185);
const MAG_TAN3 = LC(0.200, 0.180, 0.145);
const RUBBER_DK = LC(0.055, 0.055, 0.058);
const SLING_DK = LC(0.115, 0.105, 0.090);

// Keep the wear pass explicit at every part boundary.  In particular, bare
// metal is brighter than the anodised substrate and becomes smoother at the
// same time as the crevice dust becomes rougher.
function finish(part, seed, amount = 0.65, dustAmt = 0.30) {
  part.paint(edgeWear(part, {
    amount, dustAmt, seed, wearColor: WORN, lo: 0.08, hi: 0.34,
  }));
}

export function build() {
  const sockets = {
    muzzle: sock(0, BORE, 0.655),
    eject:  sock(-0.021, 0.046, 0.100),
    gripR:  sock(0, -0.062, -0.014),
    gripL:  sock(0, -0.034, 0.292),
    stock:  sock(0, 0.030, -0.148),
    sight:  sock(0, 0.111, 0.065),
    mag:    sock(0, -0.056, 0.086),
    peq:    sock(0, 0.104, 0.285),
  };
  const extra = {
    gripRAxis: [0, -0.955, -0.296],
    gripLAxis: [0, -0.970, 0.243],
    length: 0.810,
    // linear-space furniture colours, for the material/LOD pass
    polyBlack: POLY_BLK, magTan: MAG_TAN,
  };
  const sc = makeSculpt('w_rifle', sockets, extra);

  // ============================================================== receiver ==
  const rec = sc.part('receiver', { res: 0.0015, tris: 12000, simplifyError: 0.0011 });

  // Upper receiver: a chamfered side profile rather than a rounded box.
  const upProfile = [
    [0.000, 0.020], [0.000, 0.058], [0.004, 0.066], [0.012, 0.070],
    [0.150, 0.070], [0.170, 0.062], [0.190, 0.050], [0.190, 0.026],
    [0.176, 0.018], [0.060, 0.018],
  ];
  rec.add(S.poly(upProfile, 0.019, 0.0009, 'x'),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.42, metal: 0.84, k: 0.0008 });

  const loProfile = [
    [0.000, 0.018], [0.160, 0.018], [0.160, -0.004], [0.146, -0.016],
    [0.062, -0.016], [0.044, -0.022], [0.000, -0.016],
  ];
  rec.add(S.poly(loProfile, 0.0185, 0.0010, 'x'),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.45, metal: 0.82, k: 0.0008 });

  // Magazine well and its sharp lower lip.
  const mwProfile = [[0.056, -0.012], [0.120, -0.012], [0.124, -0.050], [0.052, -0.050]];
  rec.add(S.poly(mwProfile, 0.0165, 0.0012, 'x'),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.47, metal: 0.80, k: 0.0008 });

  // Lower receiver side plates and a narrow raised perimeter catch highlights
  // without hiding the ejection port or the selector.
  for (let s = -1; s <= 1; s += 2) {
    rec.add(S.box(0.0008, 0.009, 0.072).at(s * 0.0191, 0.003, 0.091),
      { mat: M.GUNMETAL, color: C.anod2, rough: 0.48, metal: 0.80, k: 0.0004 });
  }

  // Trigger guard.  strap points are XYZ, the path lies in YZ, and up=X is
  // the across-thickness axis.  halfWidth is the side-profile ribbon width.
  rec.add(S.strap([
    [0, -0.018, 0.036], [0, -0.040, 0.034], [0, -0.050, 0.048],
    [0, -0.050, 0.078], [0, -0.038, 0.092], [0, -0.018, 0.094],
  ], 0.0022, 0.0014, [1, 0, 0]),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.48, metal: 0.82, k: 0.0006 });
  rec.add(S.tube([[0, -0.020, 0.062], [0, -0.032, 0.057], [0, -0.041, 0.061]],
    [0.0022, 0.0020, 0.0017], 0.0005),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.40, metal: 0.87, k: 0.0004 });

  // Ejection port, bolt and case deflector.
  rec.sub(S.box(0.0055, 0.0145, 0.026).at(-0.019, 0.044, 0.100),
    { k: 0.0006, mat: M.GUNMETAL, color: C.dark, rough: 0.54, metal: 0.76 });
  rec.add(S.box(0.0032, 0.0115, 0.0225).at(-0.0138, 0.044, 0.100),
    { mat: M.GUNMETAL, color: C.steel, rough: 0.28, metal: 0.96, k: 0.0004 });
  rec.add(S.box(0.004, 0.008, 0.010).rot(0, 0.3, 0).at(-0.020, 0.040, 0.062),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.43, metal: 0.84, k: 0.0005 });

  // Charging handle, forward assist and their recesses.
  rec.add(S.box(0.017, 0.0035, 0.005).at(0, 0.058, -0.001),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.40, metal: 0.87, k: 0.0005 });
  rec.add(S.box(0.020, 0.0022, 0.0035).at(0, 0.060, -0.004),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.40, metal: 0.87, k: 0.0005 });
  rec.add(xcyl(0.0045, 0.0042).at(-0.0215, 0.050, 0.024),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.38, metal: 0.90, k: 0.0005 });
  rec.add(xcyl(0.0030, 0.0052).at(-0.0245, 0.050, 0.024),
    { mat: M.GUNMETAL, color: C.anod3, rough: 0.53, metal: 0.72, k: 0.0005 });

  // Takedown pins, hammer pin and selector lever.
  screw(rec, -0.0185, 0.000, 0.030, [-1, 0, 0], 0.0028);
  screw(rec, -0.0185, 0.000, 0.078, [-1, 0, 0], 0.0024);
  screw(rec, 0.0185, 0.000, 0.030, [1, 0, 0], 0.0028);
  screw(rec, 0.0185, 0.000, 0.078, [1, 0, 0], 0.0024);
  rec.add(S.box(0.0022, 0.0030, 0.0065).at(0.0195, 0.002, 0.028),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.43, metal: 0.84, k: 0.0004 });
  rec.add(xcyl(0.0012, 0.0018).at(0.0210, 0.002, 0.028),
    { mat: M.EMISSIVE, color: C.red, emit: 0.5, rough: 0.38, metal: 0.20, k: 0.0003 });

  seam(rec, 0.0190, 0.010, 0.004, 0.0190, 0.010, 0.150, { width: 0.0010, depth: 0.0007 });
  seam(rec, -0.0190, 0.010, 0.004, -0.0190, 0.010, 0.150, { width: 0.0010, depth: 0.0007 });
  seam(rec, 0.0190, -0.010, 0.018, 0.0190, -0.010, 0.145, { width: 0.0008, depth: 0.0006 });

  // Full-length Picatinny rail with real cross slots.
  rail(rec, { z0: 0.008, z1: 0.430, y: 0.070, x: 0, w: 0.021, h: 0.011,
              pitch: 0.010, slotW: 0.0042, slotD: 0.0045 });

  // Free-float handguard, with a chamfered octagonal section and M-LOK rows.
  const hgProfile = [
    [-0.026, 0.010], [-0.026, 0.052], [-0.020, 0.070], [0.020, 0.070],
    [0.026, 0.052], [0.026, 0.010], [0.018, 0.002], [-0.018, 0.002],
  ];
  rec.add(S.poly(hgProfile, 0.120, 0.0014, 'z').at(0, 0, 0.310),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.44, metal: 0.82, k: 0.0009 });
  mlok(rec, { axis: 'y', at: 0.002, into: 1, z0: 0.215, z1: 0.405,
              pitch: 0.038, len: 0.030, wid: 0.0085, depth: 0.0045 });
  mlok(rec, { axis: 'x', at: 0.026, into: -1, y: 0.030, z0: 0.215, z1: 0.405,
              pitch: 0.038, len: 0.030, wid: 0.0085, depth: 0.0045 });
  mlok(rec, { axis: 'x', at: -0.026, into: 1, y: 0.030, z0: 0.215, z1: 0.405,
              pitch: 0.038, len: 0.030, wid: 0.0085, depth: 0.0045 });
  rec.sub(S.box(0.008, 0.014, 0.004).at(0, 0.030, 0.430),
    { k: 0.0005, mat: M.GUNMETAL, color: C.dark, rough: 0.58, metal: 0.72 });

  // Barrel, gas block and a ported birdcage/muzzle brake.
  rec.add(zcyl(0.210, 0.0092).at(0, BORE, 0.400),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.36, metal: 0.92, k: 0.0007 });
  rec.add(zcyl(0.022, 0.0135).at(0, BORE, 0.200),
    { mat: M.GUNMETAL, color: C.anod3, rough: 0.43, metal: 0.87, k: 0.0007 });
  rec.add(S.box(0.0105, 0.0105, 0.011).at(0, BORE, 0.437),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.40, metal: 0.90, k: 0.0007 });
  rec.add(zcyl(0.0055, 0.0125).at(0, BORE, 0.437),
    { mat: M.GUNMETAL, color: C.anod3, rough: 0.48, metal: 0.82, k: 0.0007 });
  const brakeProfile = [
    [0.0040, 0.000], [0.0105, 0.000], [0.0120, 0.004], [0.0120, 0.036],
    [0.0105, 0.044], [0.0040, 0.044],
  ];
  rec.add(S.lathe(brakeProfile, 0.0005).rot(PI / 2, 0, 0).at(0, BORE, 0.605),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.38, metal: 0.90, k: 0.0006 });
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 3; i++) {
      const a = i * S.TAU / 3 + row * 0.35;
      rec.sub(S.box(0.0028, 0.0065, 0.008).rot(0, 0, a)
        .at(Math.cos(a) * 0.0115, BORE + Math.sin(a) * 0.0115, 0.620 + row * 0.018),
        { k: 0.0004, mat: M.GUNMETAL, color: C.dark, rough: 0.58, metal: 0.72 });
    }
  }
  rec.sub(zcyl(0.010, 0.0040).at(0, BORE, 0.650),
    { k: 0.0004, mat: M.GUNMETAL, color: C.dark, rough: 0.60, metal: 0.70 });

  // Buffer tube and castle nut remain visible between receiver and stock.
  rec.add(zcyl(0.085, 0.0165).at(0, 0.034, -0.075),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.40, metal: 0.90, k: 0.0007 });
  rec.add(zcyl(0.006, 0.020).at(0, 0.034, -0.004),
    { mat: M.GUNMETAL, color: C.anod3, rough: 0.48, metal: 0.82, k: 0.0007 });
  slingLoop(rec, 0.028, 0.030, 0.400, [1, 0, 0], 0.005);
  finish(rec, 11, 0.72, 0.28);

  // ================================================================= stock ==
  const stk = sc.part('stock', { res: 0.0018, tris: 3200, simplifyError: 0.0014 });
  const stkProfile = [
    [-0.170, 0.045], [-0.170, -0.030], [-0.150, -0.038], [-0.095, -0.032],
    [-0.060, -0.018], [-0.055, 0.030], [-0.075, 0.052], [-0.145, 0.055],
  ];
  stk.add(S.poly(stkProfile, 0.019, 0.0016, 'x'),
    { mat: M.POLYMER, color: POLY_BLK, rough: 0.60, metal: 0, k: 0.0012 });
  stk.add(zcyl(0.072, 0.0165).at(0, 0.034, -0.092),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.40, metal: 0.90, k: 0.0007 });

  // Two through-windows make this a collapsible carbine stock, not a block.
  stk.sub(S.box(0.030, 0.013, 0.032, 0.003).at(0, 0.005, -0.115),
    { k: 0.0007, mat: M.POLYMER, color: POLY_BLK3, rough: 0.70, metal: 0 });
  stk.sub(S.box(0.030, 0.008, 0.022, 0.002).at(0, -0.020, -0.090),
    { k: 0.0006, mat: M.POLYMER, color: POLY_BLK3, rough: 0.70, metal: 0 });

  // Diagonal side struts bridge the windows and remain after the through-cuts.
  for (let s = -1; s <= 1; s += 2) {
    stk.add(S.tube([
      [s * 0.014, -0.025, -0.155], [s * 0.014, -0.010, -0.110], [s * 0.014, 0.020, -0.070],
    ], [0.0030, 0.0026, 0.0024], 0.0005),
      { mat: M.POLYMER, color: POLY_BLK2, rough: 0.64, metal: 0, k: 0.0006 });
  }

  // Separate cheek weld with a shallow top channel.
  const cheekProfile = [
    [-0.160, 0.052], [-0.160, 0.064], [-0.145, 0.071], [-0.085, 0.069],
    [-0.065, 0.058], [-0.075, 0.050], [-0.140, 0.052],
  ];
  stk.add(S.poly(cheekProfile, 0.016, 0.0014, 'x'),
    { mat: M.POLYMER, color: POLY_BLK2, rough: 0.63, metal: 0, k: 0.0010 });
  stk.sub(S.box(0.010, 0.0020, 0.070).at(0, 0.071, -0.118),
    { k: 0.0005, mat: M.POLYMER, color: POLY_BLK3, rough: 0.72, metal: 0 });

  // Rubber butt pad, adjustment lever and rear sling eye.
  stk.add(S.box(0.020, 0.040, 0.006).at(0, 0.005, -0.176),
    { mat: M.RUBBER, color: RUBBER_DK, rough: 0.85, metal: 0, k: 0.0008 });
  for (let i = 0; i < 5; i++) {
    stk.sub(S.box(0.021, 0.0016, 0.0065).at(0, -0.015 + i * 0.012, -0.176),
      { k: 0.00035, mat: M.RUBBER, color: C.black, rough: 0.90, metal: 0 });
  }
  stk.add(S.box(0.008, 0.004, 0.018).at(0, -0.030, -0.075),
    { mat: M.POLYMER, color: POLY_BLK3, rough: 0.66, metal: 0, k: 0.0007 });
  stk.add(zcyl(0.006, 0.020).at(0, 0.034, -0.055),
    { mat: M.GUNMETAL, color: C.anod3, rough: 0.46, metal: 0.84, k: 0.0006 });
  slingLoop(stk, 0, -0.022, -0.158, [0, 0, -1], 0.005);
  screw(stk, 0.019, 0.010, -0.100, [1, 0, 0], 0.0026);
  finish(stk, 21, 0.42, 0.38);

  // ================================================================= grip ==
  const grp = sc.part('grip', { res: 0.0015, tris: 2400, simplifyError: 0.0012 });
  const gripProfile = [
    [0.028, -0.012], [0.030, -0.028], [0.014, -0.070], [0.004, -0.108],
    [-0.010, -0.118], [-0.042, -0.114], [-0.050, -0.100], [-0.020, -0.030],
    [-0.014, -0.012],
  ];
  grp.add(S.poly(gripProfile, 0.0155, 0.0020, 'x'),
    { mat: M.POLYMER, color: POLY_BLK, rough: 0.62, metal: 0, k: 0.0012 });
  for (let i = 0; i < 3; i++) {
    const y = -0.042 - i * 0.022;
    const z = 0.024 - i * 0.008;
    grp.sub(xcyl(0.020, 0.0042).at(0, y, z), { k: 0.0008 });
  }
  grp.add(S.box(0.010, 0.003, 0.018).at(0, -0.116, -0.026),
    { mat: M.POLYMER, color: POLY_BLK3, rough: 0.68, metal: 0, k: 0.0007 });
  stipple(grp, { amp: 0.00045, scale: 700 });
  screw(grp, 0, -0.117, -0.026, [0, -1, 0], 0.0030);
  finish(grp, 31, 0.38, 0.42);

  // ============================================================== magazine ==
  const mag = sc.part('magazine', { res: 0.0018, tris: 2400, simplifyError: 0.0013 });
  curvedMag(mag, {
    z0: 0.058, z1: 0.118, yTop: -0.040, yBot: -0.200,
    curve: 0.034, curveBack: 0.026, width: 0.0115,
    mat: M.POLYMER, color: MAG_TAN, ribs: 4,
  });
  // Small pressed witness recesses on both flanks, kept inside the curved body.
  for (let i = 0; i < 3; i++) {
    const y = -0.080 - i * 0.030;
    const z = 0.091 + i * 0.004;
    for (let s = -1; s <= 1; s += 2) {
      mag.sub(S.box(0.0012, 0.0020, 0.0040).at(s * 0.0112, y, z),
        { k: 0.0003, mat: M.POLYMER, color: MAG_TAN3, rough: 0.74, metal: 0 });
    }
  }
  finish(mag, 41, 0.34, 0.46);

  // =================================================================== sight ==
  const sgt = sc.part('sight', { res: 0.0012, tris: 3200, simplifyError: 0.0009 });
  // Low profile red-dot mount and an open hood.
  sgt.add(S.box(0.013, 0.004, 0.036).at(0, 0.085, 0.115),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.43, metal: 0.82, k: 0.0007 });
  sgt.add(S.box(0.018, 0.003, 0.030).at(0, 0.089, 0.115),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.40, metal: 0.87, k: 0.0006 });
  sgt.add(S.box(0.0025, 0.024, 0.030).at(-0.0165, 0.111, 0.118),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.43, metal: 0.84, k: 0.0007 });
  sgt.add(S.box(0.0025, 0.024, 0.030).at(0.0165, 0.111, 0.118),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.43, metal: 0.84, k: 0.0007 });
  sgt.add(S.box(0.018, 0.003, 0.030).at(0, 0.134, 0.118),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.40, metal: 0.87, k: 0.0006 });
  sgt.add(S.box(0.018, 0.003, 0.030).at(0, 0.091, 0.118),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.40, metal: 0.87, k: 0.0006 });
  // A real thin glass window, with the emitter dot behind it.
  sgt.add(S.box(0.0145, 0.020, 0.0007).at(0, 0.112, 0.139),
    { mat: M.GLASS, color: C.glass, rough: 0.045, metal: 0.0, k: 0.00015 });
  sgt.add(S.sphere(0.00115).at(0, 0.112, 0.132),
    { mat: M.EMISSIVE, color: [1.0, 0.025, 0.015], emit: 1.25, rough: 0.25, metal: 0.05, k: 0.0002 });
  // Adjustment turrets, battery cap and side buttons.
  sgt.add(xcyl(0.0030, 0.0040).at(0.0190, 0.112, 0.112),
    { mat: M.GUNMETAL, color: C.anod3, rough: 0.48, metal: 0.80, k: 0.0005 });
  sgt.add(zcyl(0.0030, 0.0042).at(0, 0.137, 0.112),
    { mat: M.GUNMETAL, color: C.anod3, rough: 0.48, metal: 0.80, k: 0.0005 });
  sgt.add(xcyl(0.0015, 0.0022).at(0.0185, 0.100, 0.100),
    { mat: M.POLYMER, color: C.anod3, rough: 0.58, metal: 0.20, k: 0.0004 });
  sgt.add(xcyl(0.0015, 0.0022).at(0.0185, 0.100, 0.130),
    { mat: M.POLYMER, color: C.anod3, rough: 0.58, metal: 0.20, k: 0.0004 });
  // Backup irons remain separate from the optic hood.
  sgt.add(S.box(0.010, 0.003, 0.008).at(0, 0.083, 0.400),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.43, metal: 0.84, k: 0.0005 });
  sgt.add(S.box(0.004, 0.012, 0.004).at(0, 0.088, 0.400),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.40, metal: 0.87, k: 0.0005 });
  sgt.add(S.box(0.012, 0.010, 0.004).at(0, 0.088, 0.020),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.43, metal: 0.84, k: 0.0005 });
  sgt.sub(S.cyl(0.004, 0.0022).rot(PI / 2, 0, 0).at(0, 0.090, 0.020),
    { k: 0.00035, mat: M.GUNMETAL, color: C.dark, rough: 0.58, metal: 0.72 });
  finish(sgt, 51, 0.68, 0.20);

  // PEQ laser/illuminator box on the forward rail.
  const peq = sc.part('peq', { res: 0.0014, tris: 1400, simplifyError: 0.0011 });
  peq.add(S.box(0.020, 0.003, 0.034).at(0, 0.084, 0.285),
    { mat: M.GUNMETAL, color: C.anod3, rough: 0.48, metal: 0.80, k: 0.0006 });
  peq.add(S.box(0.018, 0.012, 0.028).at(0, 0.096, 0.285),
    { mat: M.POLYMER, color: POLY_BLK, rough: 0.58, metal: 0.18, k: 0.0010 });
  peq.add(S.box(0.020, 0.002, 0.030).at(0, 0.103, 0.285),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.44, metal: 0.82, k: 0.0005 });
  peq.add(zcyl(0.0015, 0.0060).at(-0.0065, 0.097, 0.300),
    { mat: M.GUNMETAL, color: C.anod3, rough: 0.40, metal: 0.86, k: 0.0004 });
  peq.add(zcyl(0.0010, 0.0048).at(-0.0065, 0.097, 0.302),
    { mat: M.GLASS, color: C.lens, rough: 0.06, metal: 0.0, k: 0.0002 });
  peq.add(zcyl(0.0015, 0.0042).at(0.0065, 0.097, 0.300),
    { mat: M.GUNMETAL, color: C.anod3, rough: 0.40, metal: 0.86, k: 0.0004 });
  peq.add(zcyl(0.0010, 0.0032).at(0.0065, 0.097, 0.302),
    { mat: M.GLASS, color: C.glass, rough: 0.06, metal: 0.0, k: 0.0002 });
  peq.add(S.box(0.004, 0.004, 0.006).at(0.010, 0.096, 0.278),
    { mat: M.POLYMER, color: C.anod3, rough: 0.60, metal: 0.15, k: 0.0004 });
  screw(peq, 0.010, 0.103, 0.285, [1, 0, 0], 0.0018);
  finish(peq, 55, 0.48, 0.25);

  // =============================================================== foregrip ==
  const fg = sc.part('foregrip', { res: 0.0018, tris: 1600, simplifyError: 0.0013 });
  const fgProfile = [
    [0.268, 0.006], [0.312, 0.006], [0.336, -0.058], [0.312, -0.070], [0.276, -0.056],
  ];
  fg.add(S.poly(fgProfile, 0.014, 0.0022, 'x'),
    { mat: M.POLYMER, color: POLY_BLK, rough: 0.62, metal: 0, k: 0.0012 });
  fg.add(S.box(0.016, 0.006, 0.024).at(0, 0.004, 0.290),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.43, metal: 0.82, k: 0.0007 });
  screw(fg, 0.016, 0.004, 0.290, [1, 0, 0], 0.0024);
  stipple(fg, { amp: 0.0004, scale: 750 });
  finish(fg, 61, 0.38, 0.42);

  // ================================================================== light ==
  const lt = sc.part('light', { res: 0.0015, tris: 1600, simplifyError: 0.0012 });
  lt.add(S.box(0.006, 0.012, 0.020).at(-0.029, 0.032, 0.360),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.43, metal: 0.82, k: 0.0007 });
  lt.add(zcyl(0.035, 0.0105).at(-0.038, 0.032, 0.365),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.40, metal: 0.90, k: 0.0007 });
  lt.add(zcyl(0.008, 0.0135).at(-0.038, 0.032, 0.398),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.38, metal: 0.92, k: 0.0007 });
  lt.add(zcyl(0.0012, 0.0115).at(-0.038, 0.032, 0.406),
    { mat: M.GLASS, color: C.glass, rough: 0.045, metal: 0.0, k: 0.0002 });
  lt.add(S.box(0.004, 0.006, 0.008).at(-0.048, 0.032, 0.350),
    { mat: M.POLYMER, color: C.anod3, rough: 0.58, metal: 0.20, k: 0.0005 });
  finish(lt, 71, 0.58, 0.25);

  // ================================================================= sling ==
  const sl = sc.part('sling', { res: 0.0030, tris: 800, simplifyError: 0.0020 });
  const slingPts = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    // Constant X makes the path exactly perpendicular to up=X.  The sine
    // term gives the sling a hanging loop instead of a straight rigid bar.
    slingPts.push([
      0.030,
      -0.022 + 0.047 * t - Math.sin(PI * t) * 0.065,
      -0.150 + 0.550 * t,
    ]);
  }
  sl.add(S.strap(slingPts, 0.009, 0.0012, [1, 0, 0]),
    { mat: M.CLOTH, color: SLING_DK, rough: 0.92, metal: 0, k: 0.0008 });
  finish(sl, 81, 0.22, 0.55);

  return sc;
}

export default build;
