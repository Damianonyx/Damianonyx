// ---------------------------------------------------------------------------
// w_shotgun.mjs — pump-action 12 gauge, approximately 0.95 m.
// Parkerised receiver, ventilated heat shield, 160 mm ribbed pump, matching
// barrel/magazine tubes, ghost rings and a six-shell side saddle.
// ---------------------------------------------------------------------------
import * as S from '../sdf.mjs';
import {
  C, M, zcyl, xcyl, rail, screw, stipple, edgeWear, slingLoop, sock,
  makeSculpt, seam,
} from './_gun.mjs';

const PI = Math.PI;
const BORE = 0.048;
const WORN = [0.72, 0.74, 0.76];

function finish(part, seed, amount = 0.62, dustAmt = 0.32) {
  part.paint(edgeWear(part, {
    amount, dustAmt, seed, wearColor: WORN, lo: 0.08, hi: 0.34,
  }));
}

export function build() {
  const sockets = {
    muzzle: sock(0, BORE, 0.750),
    eject:  sock(-0.021, 0.052, 0.090),
    gripR:  sock(0, 0.005, -0.050),
    gripL:  sock(0, -0.010, 0.360),
    stock:  sock(0, 0.015, -0.190),
    sight:  sock(0, 0.095, 0.000),
    mag:    sock(0, 0.012, 0.090),
  };
  const extra = {
    gripRAxis: [0, -0.900, -0.436],
    gripLAxis: [0, -0.100, 0.995],
    length: 0.950,
  };
  const sc = makeSculpt('w_shotgun', sockets, extra);

  // ============================================================== receiver ==
  const rec = sc.part('receiver', { res: 0.0015, tris: 9000, simplifyError: 0.0011 });
  const rcProfile = [
    [-0.020, 0.016], [-0.020, 0.068], [-0.010, 0.078], [0.135, 0.078],
    [0.170, 0.066], [0.170, 0.026], [0.150, 0.014], [0.000, 0.014],
  ];
  rec.add(S.poly(rcProfile, 0.019, 0.0012, 'x'),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.50, metal: 0.80, k: 0.0009 });

  // Side plates, ejection port and the bolt visible through it.
  rec.add(S.box(0.0010, 0.022, 0.105).at(0.0192, 0.046, 0.075),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.52, metal: 0.80, k: 0.0005 });
  rec.sub(S.box(0.0055, 0.0130, 0.030).at(-0.019, 0.052, 0.090),
    { k: 0.0006, mat: M.GUNMETAL, color: C.dark, rough: 0.56, metal: 0.74 });
  rec.add(S.box(0.0032, 0.0100, 0.026).at(-0.0138, 0.052, 0.090),
    { mat: M.GUNMETAL, color: C.steel, rough: 0.30, metal: 0.96, k: 0.0004 });
  rec.sub(S.box(0.010, 0.004, 0.026).at(0, 0.014, 0.090),
    { k: 0.0005, mat: M.GUNMETAL, color: C.dark, rough: 0.58, metal: 0.72 });

  // Bolt handle, cross-bolt safety and receiver pins.
  rec.add(xcyl(0.006, 0.0035).at(-0.0235, 0.050, 0.040),
    { mat: M.GUNMETAL, color: C.anod3, rough: 0.43, metal: 0.87, k: 0.0005 });
  rec.add(xcyl(0.022, 0.0025).at(0, 0.027, 0.005),
    { mat: M.GUNMETAL, color: C.anod3, rough: 0.46, metal: 0.84, k: 0.0005 });
  rec.add(xcyl(0.0010, 0.0030).at(-0.0230, 0.027, 0.005),
    { mat: M.EMISSIVE, color: C.red, emit: 0.25, rough: 0.45, metal: 0.20, k: 0.0003 });
  screw(rec, -0.0190, 0.030, 0.130, [-1, 0, 0], 0.0026);
  screw(rec, 0.0190, 0.030, 0.130, [1, 0, 0], 0.0026);
  screw(rec, -0.0190, 0.030, 0.010, [-1, 0, 0], 0.0026);
  screw(rec, 0.0190, 0.030, 0.010, [1, 0, 0], 0.0026);

  // Trigger guard and a curved trigger blade, both in the YZ plane.
  rec.add(S.strap([
    [0, 0.014, 0.015], [0, -0.010, 0.018], [0, -0.025, 0.035],
    [0, -0.025, 0.070], [0, -0.010, 0.088], [0, 0.014, 0.090],
  ], 0.0022, 0.0015, [1, 0, 0]),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.48, metal: 0.82, k: 0.0007 });
  rec.add(S.tube([[0, 0.014, 0.045], [0, 0.000, 0.040], [0, -0.012, 0.047]],
    [0.0021, 0.0019, 0.0016], 0.0005),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.40, metal: 0.88, k: 0.0004 });

  // Top rib, rear ghost ring and front sight base.
  rec.add(S.box(0.010, 0.004, 0.150).at(0, 0.082, 0.075),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.48, metal: 0.82, k: 0.0007 });
  rec.add(S.box(0.014, 0.006, 0.010).at(0, 0.088, 0.010),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.43, metal: 0.84, k: 0.0005 });
  rec.add(S.torus(0.011, 0.0028).rot(PI / 2, 0, 0).at(0, 0.098, 0.010),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.40, metal: 0.90, k: 0.0005 });
  rec.add(S.box(0.004, 0.008, 0.004).at(0, 0.090, 0.010),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.43, metal: 0.84, k: 0.0005 });
  seam(rec, 0.0190, 0.020, -0.014, 0.0190, 0.020, 0.160, { width: 0.0010, depth: 0.0007 });
  seam(rec, -0.0190, 0.020, -0.014, -0.0190, 0.020, 0.160, { width: 0.0010, depth: 0.0007 });
  finish(rec, 101, 0.70, 0.30);

  // ================================================================= barrel ==
  const bar = sc.part('barrel', { res: 0.0015, tris: 4600, simplifyError: 0.0012 });
  // Both tubes are 580 mm long; the barrel is 22 mm in diameter.
  bar.add(zcyl(0.290, 0.0110).at(0, BORE, 0.460),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.38, metal: 0.92, k: 0.0007 });
  bar.add(zcyl(0.290, 0.0085).at(0, 0.026, 0.460),
    { mat: M.GUNMETAL, color: C.anod3, rough: 0.46, metal: 0.87, k: 0.0007 });
  bar.add(zcyl(0.012, 0.016).at(0, BORE, 0.176),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.43, metal: 0.87, k: 0.0007 });
  bar.add(zcyl(0.008, 0.0100).at(0, 0.026, 0.744),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.42, metal: 0.88, k: 0.0006 });

  // Ventilated heat shield.  The holes are actual radial cuts through the
  // shield, with enough wall left to avoid cutting the barrel beneath it.
  const hsProfile = [[0.0130, 0.000], [0.0200, 0.000], [0.0200, 0.280], [0.0130, 0.280]];
  bar.add(S.lathe(hsProfile, 0.0006).rot(PI / 2, 0, 0).at(0, BORE, 0.200),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.44, metal: 0.87, k: 0.0007 });
  for (let row = 0; row < 3; row++) {
    const z = 0.245 + row * 0.075;
    for (let i = 0; i < 8; i++) {
      const a = i * S.TAU / 8 + (row % 2) * 0.22;
      const cx = Math.cos(a) * 0.0175, cy = BORE + Math.sin(a) * 0.0175;
      bar.sub(S.box(0.0042, 0.0060, 0.026, 0.0008).rot(0, 0, a).at(cx, cy, z),
        { k: 0.00045, mat: M.GUNMETAL, color: C.dark, rough: 0.60, metal: 0.72 });
    }
  }
  // Heat-shield braces and barrel bands.
  for (const z of [0.205, 0.475]) {
    bar.add(S.torus(0.0140, 0.0018).rot(PI / 2, 0, 0).at(0, BORE, z),
      { mat: M.GUNMETAL, color: C.anod3, rough: 0.46, metal: 0.84, k: 0.0005 });
  }

  // Muzzle device, bore and front sight/bead.
  bar.add(zcyl(0.008, 0.0125).at(0, BORE, 0.744),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.40, metal: 0.90, k: 0.0007 });
  bar.sub(zcyl(0.010, 0.006).at(0, BORE, 0.750),
    { k: 0.00045, mat: M.GUNMETAL, color: C.dark, rough: 0.58, metal: 0.72 });
  bar.add(S.box(0.004, 0.010, 0.005).at(0, BORE + 0.016, 0.720),
    { mat: M.GUNMETAL, color: C.anod, rough: 0.43, metal: 0.84, k: 0.0005 });
  bar.add(S.sphere(0.0022).at(0, BORE + 0.022, 0.720),
    { mat: M.EMISSIVE, color: C.white, emit: 0.35, rough: 0.28, metal: 0.10, k: 0.0004 });
  finish(bar, 111, 0.70, 0.26);

  // ================================================================== pump ==
  const pump = sc.part('pump', { res: 0.0018, tris: 3400, simplifyError: 0.0013 });
  // The lathe profile is 160 mm along its axis before rotation onto Z.
  const puProfile = [
    [0.0105, 0.000], [0.0205, 0.000], [0.0220, 0.006], [0.0220, 0.154],
    [0.0205, 0.160], [0.0105, 0.160],
  ];
  pump.add(S.lathe(puProfile, 0.0008).rot(PI / 2, 0, 0).at(0, 0.026, 0.250),
    { mat: M.POLYMER, color: C.black, rough: 0.64, metal: 0, k: 0.0010 });
  for (let i = 0; i < 9; i++) {
    const z = 0.264 + i * 0.016;
    pump.sub(S.torus(0.0205, 0.0018).rot(PI / 2, 0, 0).at(0, 0.026, z),
      { k: 0.00035, mat: M.POLYMER, color: C.anod3, rough: 0.73, metal: 0 });
  }
  pump.add(S.box(0.008, 0.006, 0.010).at(0, 0.006, 0.256),
    { mat: M.GUNMETAL, color: C.anod2, rough: 0.43, metal: 0.84, k: 0.0005 });
  pump.add(zcyl(0.004, 0.023).at(0, 0.026, 0.250),
    { mat: M.GUNMETAL, color: C.anod3, rough: 0.46, metal: 0.84, k: 0.0005 });
  pump.add(zcyl(0.004, 0.023).at(0, 0.026, 0.410),
    { mat: M.GUNMETAL, color: C.anod3, rough: 0.46, metal: 0.84, k: 0.0005 });
  slingLoop(pump, 0, 0.004, 0.256, [0, 1, 0], 0.004);
  finish(pump, 121, 0.38, 0.42);

  // ================================================================= stock ==
  const stk = sc.part('stock', { res: 0.0018, tris: 4000, simplifyError: 0.0014 });
  const stProfile = [
    [-0.190, 0.060], [-0.190, -0.032], [-0.170, -0.040], [-0.110, -0.030],
    [-0.075, -0.018], [-0.065, 0.020], [-0.080, 0.052], [-0.150, 0.066],
  ];
  stk.add(S.poly(stProfile, 0.019, 0.0020, 'x'),
    { mat: M.POLYMER, color: C.black, rough: 0.62, metal: 0, k: 0.0012 });

  // A separate raked wrist gives the stock a pistol-grip-like handling area.
  const wristProfile = [
    [-0.075, 0.025], [-0.020, 0.025], [-0.015, 0.005], [-0.035, -0.025],
    [-0.055, -0.060], [-0.075, -0.062], [-0.090, -0.045], [-0.070, -0.010],
  ];
  stk.add(S.poly(wristProfile, 0.0165, 0.0022, 'x'),
    { mat: M.POLYMER, color: C.black, rough: 0.64, metal: 0, k: 0.0012 });
  stk.sub(S.box(0.030, 0.012, 0.035, 0.003).at(0, 0.010, -0.125),
    { k: 0.0007, mat: M.POLYMER, color: C.anod3, rough: 0.72, metal: 0 });
  // Cheek rest and its shallow top channel.
  const combProfile = [
    [-0.178, 0.058], [-0.178, 0.068], [-0.155, 0.074], [-0.090, 0.066],
    [-0.075, 0.052], [-0.145, 0.058],
  ];
  stk.add(S.poly(combProfile, 0.016, 0.0014, 'x'),
    { mat: M.POLYMER, color: C.anod2, rough: 0.66, metal: 0, k: 0.0009 });
  stk.sub(S.box(0.010, 0.002, 0.070).at(0, 0.073, -0.135),
    { k: 0.00045, mat: M.POLYMER, color: C.anod3, rough: 0.74, metal: 0 });

  // Recoil pad with horizontal grooves.
  stk.add(S.box(0.021, 0.050, 0.007).at(0, 0.015, -0.196),
    { mat: M.RUBBER, color: C.rubber, rough: 0.86, metal: 0, k: 0.0008 });
  for (let i = 0; i < 6; i++) {
    stk.sub(S.box(0.022, 0.0018, 0.0075).at(0, -0.005 + i * 0.010, -0.196),
      { k: 0.00035, mat: M.RUBBER, color: C.black, rough: 0.90, metal: 0 });
  }
  stipple(stk, { amp: 0.0004, scale: 650, region: (x, y, z) => z > -0.090 && z < -0.020 && y < 0.025 });
  screw(stk, 0.017, -0.045, -0.060, [1, 0, 0], 0.0028);
  slingLoop(stk, 0, -0.030, -0.150, [0, 1, 0], 0.005);
  finish(stk, 131, 0.40, 0.40);

  // ============================================================= side saddle ==
  const sh = sc.part('shells', { res: 0.0015, tris: 1800, simplifyError: 0.0012 });
  sh.add(S.box(0.004, 0.040, 0.095).at(0.021, 0.050, 0.060),
    { mat: M.POLYMER, color: C.black, rough: 0.60, metal: 0, k: 0.0007 });
  sh.add(S.box(0.006, 0.006, 0.095).at(0.024, 0.032, 0.060),
    { mat: M.POLYMER, color: C.black, rough: 0.60, metal: 0, k: 0.0007 });
  sh.add(S.box(0.006, 0.006, 0.095).at(0.024, 0.068, 0.060),
    { mat: M.POLYMER, color: C.black, rough: 0.60, metal: 0, k: 0.0007 });
  // Six 12-gauge shells: brass head inboard, red hull outboard.
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 3; col++) {
      const y = 0.040 + row * 0.022;
      const z = 0.030 + col * 0.030;
      sh.add(xcyl(0.0075, 0.0096).at(0.0265, y, z),
        { mat: M.GUNMETAL, color: C.brass, rough: 0.32, metal: 0.94, k: 0.0005 });
      sh.add(xcyl(0.0200, 0.0093).at(0.0540, y, z),
        { mat: M.POLYMER, color: C.red, rough: 0.53, metal: 0, k: 0.0005 });
      for (let r = 0; r < 3; r++) {
        sh.sub(S.torus(0.0093, 0.0009).rot(0, 0, PI / 2).at(0.044 + r * 0.010, y, z),
          { k: 0.00025, mat: M.POLYMER, color: C.black, rough: 0.68, metal: 0 });
      }
      sh.add(xcyl(0.0015, 0.0088).at(0.0745, y, z),
        { mat: M.POLYMER, color: C.red, rough: 0.58, metal: 0, k: 0.0004 });
      sh.add(xcyl(0.0010, 0.0098).at(0.0340, y, z),
        { mat: M.GUNMETAL, color: C.brass, rough: 0.30, metal: 0.95, k: 0.0003 });
    }
  }
  finish(sh, 141, 0.42, 0.34);

  return sc;
}

export default build;
