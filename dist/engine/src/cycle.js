// cycle.js — pure maths for the inline-4 four-stroke cycle. No three.js, no DOM.

export const DEG = Math.PI / 180;

export const G = {
  R: 1.0,
  r: 1.0,
  L: 3.4,
  pitch: 2.7,
  crown: 0.75,
  skirt: 0.5,
  deckY: 5.25,
  linerBottom: 2.35,
  linerOuter: 1.16,
  roof: 0.45,
  tilt: 24.2,
  seatX: 0.42,
  seatY: 5.47,
  seatZ: 0.47,
  valveLen: 1.9,
  bucket: 0.1,
  camBase: 0.5,
  camLift: 0.2,
  camHalf: 62.5,
  camY: 7.75,
  camZ: 1.495,
  crankPulley: 0.6,
  camPulley: 1.2,
  beltX: -6.3,
  flyX: 6.45,
  flyR: 2.3,
};

export const CYL = [
  { n: 1, x: -4.05, offset: 0 },
  { n: 2, x: -1.35, offset: 180 },
  { n: 3, x: 1.35, offset: 540 },
  { n: 4, x: 4.05, offset: 360 },
];

export const FIRING = [1, 3, 4, 2];

export const STROKES = [
  {
    id: 'intake', name: 'Intake', nick: 'suck',
    from: 0, to: 180, color: '#2f6db3', key: 90,
    text: "The intake valves open and the piston drops. That leaves low pressure above it, so air and fuel rush in to fill the space.",
  },
  {
    id: 'compression', name: 'Compression', nick: 'squeeze',
    from: 180, to: 360, color: '#cc8a1c', key: 318,
    text: "The valves shut and the piston climbs, squeezing the mixture into a tenth of its volume. Squeezed gas is hot and burns hard.",
  },
  {
    id: 'power', name: 'Power', nick: 'bang',
    from: 360, to: 540, color: '#d23a22', key: 396,
    text: "The spark has just lit the mixture. It burns, pressure leaps and shoves the piston down. Only this stroke makes power.",
  },
  {
    id: 'exhaust', name: 'Exhaust', nick: 'blow',
    from: 540, to: 720, color: '#85898e', key: 612,
    text: "The exhaust valves open and the rising piston pushes the burnt gas out into the manifold. Then it all starts again.",
  },
];

export function wrap(a, m = 720) {
  return ((a % m) + m) % m;
}

export function theta(A, i) {
  return wrap(A + CYL[i].offset);
}

export function strokeOf(th) {
  return Math.floor(wrap(th) / 180);
}

export function pinY(deg) {
  const a = deg * DEG;
  const s = Math.sin(a);
  return G.r * Math.cos(a) + Math.sqrt(G.L * G.L - G.r * G.r * s * s);
}

export function rodTilt(deg) {
  return -Math.asin(G.r * Math.sin(deg * DEG) / G.L);
}

function liftAt(th, centre) {
  const d = wrap(th - centre + 360, 720) - 360; // [-360, 360)
  const a = d / 2; // cam degrees
  const u = a / G.camHalf;
  if (u <= -1 || u >= 1) return 0;
  const w = 1 - u * u;
  return G.camLift * w * w;
}

export function intakeLift(th) {
  return liftAt(th, 108);
}

export function exhaustLift(th) {
  return liftAt(th, 612);
}

export function camProfile(aRad) {
  const u = aRad / (G.camHalf * DEG);
  if (u <= -1 || u >= 1) return { h: 0, dh: 0 };
  const w = 1 - u * u;
  const h = G.camLift * w * w;
  const dh = -4 * G.camLift * u * w / (G.camHalf * DEG);
  return { h, dh };
}

export function camOutline(n) {
  const hl = G.camHalf * DEG;
  const nL = Math.max(4, Math.round(n * 0.6));
  const nO = Math.max(1, Math.floor((n - nL) / 2));
  const nLf = nL + (n - (nL + 2 * nO)); // exactly n points
  const pts = [];
  for (let i = 0; i < nO; i++) {
    const a = -Math.PI + (Math.PI - hl) * i / nO;
    pts.push(camPoint(a));
  }
  for (let i = 0; i < nLf; i++) {
    const a = -hl + 2 * hl * i / nLf;
    pts.push(camPoint(a));
  }
  for (let i = 0; i < nO; i++) {
    const a = hl + (Math.PI - hl) * i / nO;
    pts.push(camPoint(a));
  }
  return pts;
  function camPoint(a) {
    const { h, dh } = camProfile(a);
    const s = G.camBase + h;
    const y = s * Math.cos(a) - dh * Math.sin(a);
    const z = s * Math.sin(a) + dh * Math.cos(a);
    return [y, z];
  }
}

function smooth(u) {
  return u * u * (3 - 2 * u);
}

function easeOut(u) {
  return 1 - Math.pow(1 - u, 1.8);
}

export function intakeFlow(phi) {
  const u = Math.min(1, wrap(phi + 17) / 250);
  return Math.floor((phi + 17) / 720) + smooth(u);
}

export function exhaustFlow(phi) {
  const u = Math.min(1, wrap(phi - 487) / 250);
  return Math.floor((phi - 487) / 720) + easeOut(u);
}

export function fill(th) {
  const t = wrap(th);
  let fi, fe;
  if (t < 233) {
    fi = 0.05 + 0.95 * smooth((t + 17) / 250);
  } else if (t >= 703) {
    fi = 0.05 + 0.95 * smooth((t - 703) / 250);
  } else {
    fi = 1;
  }
  if (t >= 487) {
    fe = 1 - 0.95 * easeOut((t - 487) / 250);
  } else if (t < 17) {
    fe = 1 - 0.95 * easeOut((t + 233) / 250);
  } else {
    fe = 0.05;
  }
  if (t < 17 || t >= 703) return Math.max(fi, fe);
  if (t < 233) return fi;
  if (t < 487) return 1;
  return fe;
}

export const BORE_MM = 86;
export function mm(u) {
  return u * 43;
}
export function keyAngle(i) {
  return STROKES[i].key;
}

export function buildCycle(rpm, load) {
  const Vd = 499.6;
  const Vc = Vd / 9;
  const p = new Float32Array(721);
  const v = new Float32Array(721);
  for (let th = 0; th <= 720; th++) {
    v[th] = Vc + Vd * (1 - (pinY(th) - (G.L - G.r)) / (2 * G.r));
  }
  const map = 0.32 + 0.66 * load;
  const advance = Math.min(34, Math.max(8, 9 + 24 * (rpm - 850) / 5650 - 5 * load + 3));
  const spark = 360 - advance;
  const D = 46 + 14 * (rpm / 6500);
  const burnEnd = spark + D;
  const K = 4000 * map;
  const burnX = (th) => {
    if (th < spark) return 0;
    if (th >= burnEnd) return 1;
    const q = (th - spark) / D;
    return 1 - Math.exp(-5 * q * q * q);
  };
  // compression + combustion + expansion, 233..487
  p[233] = map * 1.02;
  for (let th = 233; th < 487; th++) {
    const n = th < spark ? 1.32 : 1.27;
    p[th + 1] = p[th] * Math.pow(v[th] / v[th + 1], n) + K * (burnX(th + 1) - burnX(th)) / v[th + 1];
  }
  // blow-down 487..703
  const p487 = p[487];
  for (let th = 487; th <= 703; th++) {
    p[th] = 1.10 + (p487 - 1.10) * Math.exp(-(th - 487) / 22);
  }
  // 703..737 blend to map
  const p703 = p[703];
  for (let th = 703; th <= 720; th++) {
    const u = (th - 703) / 34;
    const s = smooth(u);
    p[th] = p703 * (1 - s) + map * s;
  }
  for (let th = 0; th <= 17; th++) {
    const u = (th + 720 - 703) / 34;
    const s = smooth(u);
    p[th] = p703 * (1 - s) + map * s;
  }
  // 17..200 intake
  for (let th = 17; th <= 200; th++) {
    const u = (th - 17) / 183;
    p[th] = map * (0.97 - 0.04 * Math.sin(Math.PI * u));
  }
  // 200..233 blend to starting pressure
  const p200 = map * 0.97;
  const p233 = map * 1.02;
  for (let th = 200; th <= 233; th++) {
    const u = (th - 200) / 33;
    const s = smooth(u);
    p[th] = p200 * (1 - s) + p233 * s;
  }
  p[720] = p[0];
  let peak = 0;
  for (let th = 0; th <= 720; th++) if (p[th] > peak) peak = p[th];
  return { p, v, spark, advance, burnEnd, map, peak };
}

export function pressureAt(cycle, th) {
  const t = wrap(th);
  const i = Math.floor(t);
  const f = t - i;
  return cycle.p[i] * (1 - f) + cycle.p[i + 1] * f;
}

export function burnAt(cycle, th) {
  const t = wrap(th);
  if (t < cycle.spark) return 0;
  if (t < cycle.burnEnd) {
    const D = cycle.burnEnd - cycle.spark;
    const q = (t - cycle.spark) / D;
    return 1 - Math.exp(-5 * q * q * q);
  }
  if (t < 540) return 1;
  return 0;
}
