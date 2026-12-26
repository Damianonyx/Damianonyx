// Painted atlas entries: windows, shop interiors, LED billboards, tower facades.
// Every entry paints its whole rectangle opaque. Bright pixels are the only things
// that will emit, so unlit structure is kept near black.

const TAU = Math.PI * 2;
const FAM = {
  sans: 'NotoSansJP', serif: 'NotoSerifJP', brush: 'YujiBoku', marker: 'YuseiMagic',
  gothic: 'DelaGothic', dot: 'DotGothic', reggae: 'ReggaeOne'
};
const fnt = (px, fam = FAM.sans, weight = 400) => `${weight} ${px}px ${fam}, sans-serif`;
const rgba = (c, a) => `rgba(${c},${a})`;
const CAN_FILTER = (() => {
  try {
    const c = document.createElement('canvas').getContext('2d');
    c.filter = 'blur(1px)';
    return c.filter === 'blur(1px)';
  } catch (e) { return false; }
})();

function blur(g, px, fn) {
  if (CAN_FILTER) { g.save(); g.filter = `blur(${px}px)`; fn(); g.restore(); }
  else fn();
}
function rr(g, x, y, w, h, rad) {
  const q = Math.max(0, Math.min(rad, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + q, y);
  g.arcTo(x + w, y, x + w, y + h, q);
  g.arcTo(x + w, y + h, x, y + h, q);
  g.arcTo(x, y + h, x, y, q);
  g.arcTo(x, y, x + w, y, q);
  g.closePath();
}
function fit(g, str, maxW, px, fam, weight, minPx = 6) {
  g.font = fnt(px, fam, weight);
  const w = g.measureText(str).width;
  if (w <= maxW || w <= 0) return px;
  const s = Math.max(minPx, Math.floor(px * maxW / w));
  g.font = fnt(s, fam, weight);
  return s;
}
function put(g, str, x, y, maxW, px, fam, weight, fill, align = 'center', base = 'middle') {
  const s = fit(g, str, maxW, px, fam, weight);
  g.font = fnt(s, fam, weight);
  g.fillStyle = fill; g.textAlign = align; g.textBaseline = base;
  g.fillText(str, x, y);
  return s;
}
function glowText(g, str, x, y, maxW, px, fam, weight, col, bl, core = '#ffffff', align = 'center', base = 'middle') {
  g.save();
  g.shadowColor = col; g.shadowBlur = bl;
  put(g, str, x, y, maxW, px, fam, weight, col, align, base);
  put(g, str, x, y, maxW, px, fam, weight, col, align, base);
  g.shadowBlur = bl * 0.4;
  put(g, str, x, y, maxW, px, fam, weight, core, align, base);
  g.restore();
}
// Crisp neon title: one fill in the neon colour, a lighter inner fill, and a soft
// 25% shadow behind. No strokes, so the kanji counters stay open.
function title(g, str, x, y, maxW, px, col, inner = '#ffffff', align = 'center', base = 'middle') {
  const s = fit(g, str, maxW, px, FAM.sans, 900);
  g.save();
  g.font = fnt(s, FAM.sans, 900);
  g.textAlign = align; g.textBaseline = base;
  g.shadowColor = col; g.shadowBlur = s * 0.55;
  g.globalAlpha = 0.25;
  g.fillStyle = col;
  g.fillText(str, x, y);
  g.shadowBlur = 0;
  g.globalAlpha = 1;
  g.fillStyle = col;
  g.fillText(str, x, y);
  g.globalAlpha = 0.5;
  g.fillStyle = inner;
  g.fillText(str, x, y);
  g.restore();
  return s;
}
// Organic filled blob, used for koi patches.
function blob(g, x, y, rad, r, col, a = 1) {
  const n = 9, pts = [];
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * TAU, rr0 = rad * r.range(0.62, 1.28);
    pts.push([x + Math.cos(ang) * rr0, y + Math.sin(ang) * rr0 * r.range(0.7, 1.05)]);
  }
  g.beginPath();
  g.moveTo((pts[0][0] + pts[n - 1][0]) / 2, (pts[0][1] + pts[n - 1][1]) / 2);
  for (let i = 0; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    g.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
  }
  g.closePath();
  g.globalAlpha = a; g.fillStyle = col; g.fill(); g.globalAlpha = 1;
}
// Glowing rim stroke along a polyline.
function rim(g, pts, col, wdt, bl) {
  g.save();
  g.globalCompositeOperation = 'lighter';
  g.strokeStyle = col; g.lineWidth = wdt; g.lineCap = 'round'; g.lineJoin = 'round';
  g.shadowColor = col; g.shadowBlur = bl;
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.stroke();
  g.restore();
}
// Koi seen from directly above: a curved spine, broad head, fanned pectoral fins,
// a forked flowing tail and organic red-orange patches over a white body.
function koiTop(g, x, y, ang, L, r, o = {}) {
  const bend = o.bend ?? 2.2, phase = o.phase ?? 0;
  const Ra = L / bend;
  const spine = (s) => {
    const a = s * bend;
    const bx = Ra * Math.sin(a), by = -Ra * (1 - Math.cos(a));
    const nx = -Math.sin(a), ny = Math.cos(a);
    const wob = Math.sin(s * Math.PI * 2.4 + phase) * L * 0.022 * s;
    return [bx + nx * wob, by + ny * wob];
  };
  const hw = (s) => L * (0.055 * Math.exp(-((s - 0.08) ** 2) / 0.012)
    + 0.050 * Math.exp(-((s - 0.32) ** 2) / 0.06)
    + 0.014 * Math.exp(-((s - 0.80) ** 2) / 0.05));
  const N = 64, left = [], right = [];
  for (let i = 0; i <= N; i++) {
    const s = i / N;
    const p = spine(s), a = spine(Math.min(1, s + 0.01)), b = spine(Math.max(0, s - 0.01));
    let dx = a[0] - b[0], dy = a[1] - b[1];
    const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
    const nx = -dy, ny = dx, w = hw(s);
    left.push([p[0] + nx * w, p[1] + ny * w]);
    right.push([p[0] - nx * w, p[1] - ny * w]);
  }
  g.save();
  g.translate(x, y); g.rotate(ang);

  // tail: two flowing lobes with a deep fork
  const T = spine(1), Tb = spine(0.96);
  let tdx = T[0] - Tb[0], tdy = T[1] - Tb[1];
  const tl = Math.hypot(tdx, tdy) || 1; tdx /= tl; tdy /= tl;
  const tnx = -tdy, tny = tdx, tL = L * 0.28, w0 = hw(1);
  g.beginPath();
  g.moveTo(T[0] + tnx * w0, T[1] + tny * w0);
  g.quadraticCurveTo(T[0] + tdx * tL * 0.45 + tnx * tL * 0.55, T[1] + tdy * tL * 0.45 + tny * tL * 0.55,
    T[0] + tdx * tL + tnx * tL * 0.42, T[1] + tdy * tL + tny * tL * 0.42);
  g.quadraticCurveTo(T[0] + tdx * tL * 0.62 + tnx * tL * 0.06, T[1] + tdy * tL * 0.62 + tny * tL * 0.06,
    T[0] + tdx * tL * 0.42, T[1] + tdy * tL * 0.42);
  g.quadraticCurveTo(T[0] + tdx * tL * 0.62 - tnx * tL * 0.06, T[1] + tdy * tL * 0.62 - tny * tL * 0.06,
    T[0] + tdx * tL - tnx * tL * 0.42, T[1] + tdy * tL - tny * tL * 0.42);
  g.quadraticCurveTo(T[0] + tdx * tL * 0.45 - tnx * tL * 0.55, T[1] + tdy * tL * 0.45 - tny * tL * 0.55,
    T[0] - tnx * w0, T[1] - tny * w0);
  g.closePath();
  const tgr = g.createLinearGradient(T[0], T[1], T[0] + tdx * tL, T[1] + tdy * tL);
  tgr.addColorStop(0, 'rgba(255,238,220,0.95)');
  tgr.addColorStop(0.6, 'rgba(255,150,90,0.75)');
  tgr.addColorStop(1, 'rgba(255,90,50,0.25)');
  g.fillStyle = tgr; g.fill();
  g.strokeStyle = 'rgba(200,70,30,0.35)'; g.lineWidth = 1;
  for (let i = -3; i <= 3; i++) {
    g.beginPath(); g.moveTo(T[0], T[1]);
    g.lineTo(T[0] + tdx * tL * 0.9 + tnx * i * tL * 0.13, T[1] + tdy * tL * 0.9 + tny * i * tL * 0.13);
    g.stroke();
  }

  // pectoral fins, fanned out behind the head
  const fin = (s, side) => {
    const p = spine(s), a = spine(s + 0.02), b = spine(s - 0.02);
    let dx = a[0] - b[0], dy = a[1] - b[1];
    const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
    const nx = -dy * side, ny = dx * side;
    const bx = p[0] + nx * hw(s) * 0.8, by = p[1] + ny * hw(s) * 0.8;
    const sz = L * 0.13;
    g.beginPath();
    g.moveTo(bx, by);
    g.quadraticCurveTo(bx + nx * sz * 0.8 + dx * sz * 0.1, by + ny * sz * 0.8 + dy * sz * 0.1,
      bx + nx * sz + dx * sz * 0.55, by + ny * sz + dy * sz * 0.55);
    g.quadraticCurveTo(bx + nx * sz * 0.5 + dx * sz * 0.8, by + ny * sz * 0.5 + dy * sz * 0.8,
      bx + dx * sz * 0.4, by + dy * sz * 0.4);
    g.closePath();
    g.fillStyle = 'rgba(255,225,200,0.85)'; g.fill();
    g.strokeStyle = 'rgba(230,110,60,0.5)'; g.lineWidth = 1;
    for (let i = 1; i <= 4; i++) {
      const t = i / 5;
      g.beginPath(); g.moveTo(bx, by);
      g.lineTo(bx + nx * sz * (0.4 + 0.6 * t) + dx * sz * 0.55 * t, by + ny * sz * (0.4 + 0.6 * t) + dy * sz * 0.55 * t);
      g.stroke();
    }
  };
  fin(0.17, 1); fin(0.17, -1); fin(0.30, 1); fin(0.30, -1);

  // body
  g.beginPath();
  const sn = spine(0);
  g.moveTo(sn[0] + L * 0.035, sn[1]);
  for (let i = 0; i <= N; i++) g.lineTo(left[i][0], left[i][1]);
  for (let i = N; i >= 0; i--) g.lineTo(right[i][0], right[i][1]);
  g.closePath();
  const bgr = g.createLinearGradient(0, -L * 0.10, 0, L * 0.10);
  bgr.addColorStop(0, '#fff6ea'); bgr.addColorStop(0.5, '#f2e4d2'); bgr.addColorStop(1, '#c9b4a0');
  g.fillStyle = bgr; g.fill();

  // patches, clipped to the body
  g.save(); g.clip();
  const np = o.patches ?? 7;
  for (let i = 0; i < np; i++) {
    const s = r.range(0.02, 0.72), p = spine(s);
    const rad = L * r.range(0.05, 0.12);
    blob(g, p[0] + r.range(-L * 0.03, L * 0.03), p[1] + r.range(-L * 0.04, L * 0.04), rad, r,
      i % 3 === 0 ? 'rgba(210,40,20,0.92)' : 'rgba(255,96,32,0.92)', 1);
  }
  for (let i = 0; i < 4; i++) {
    const s = r.range(0.05, 0.6), p = spine(s);
    blob(g, p[0], p[1], L * r.range(0.02, 0.05), r, 'rgba(150,20,10,0.7)', 1);
  }
  g.strokeStyle = 'rgba(120,40,20,0.35)'; g.lineWidth = L * 0.012; g.lineCap = 'round';
  g.beginPath();
  for (let i = 0; i <= 20; i++) {
    const p = spine(0.22 + i / 20 * 0.5);
    if (i === 0) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]);
  }
  g.stroke();
  const sh = g.createLinearGradient(0, -L * 0.02, 0, L * 0.10);
  sh.addColorStop(0, 'rgba(120,80,60,0)'); sh.addColorStop(1, 'rgba(90,60,50,0.35)');
  g.fillStyle = sh; g.fillRect(-L, -L * 0.2, L * 1.2, L * 0.4);
  g.restore();

  // eyes, mouth, barbels
  for (const side of [-1, 1]) {
    const p = spine(0.055), a = spine(0.075), b = spine(0.035);
    let dx = a[0] - b[0], dy = a[1] - b[1];
    const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
    const nx = -dy * side, ny = dx * side;
    const ex = p[0] + nx * hw(0.055) * 0.62, ey = p[1] + ny * hw(0.055) * 0.62;
    g.fillStyle = '#1a0a08'; g.beginPath(); g.arc(ex, ey, L * 0.016, 0, TAU); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.8)'; g.beginPath(); g.arc(ex - L * 0.005, ey - L * 0.005, L * 0.005, 0, TAU); g.fill();
  }
  g.strokeStyle = 'rgba(90,40,30,0.7)'; g.lineWidth = 1.4;
  g.beginPath();
  g.moveTo(sn[0] + L * 0.03, sn[1] - L * 0.012);
  g.quadraticCurveTo(sn[0] + L * 0.045, sn[1], sn[0] + L * 0.03, sn[1] + L * 0.012);
  g.stroke();
  g.strokeStyle = 'rgba(255,240,220,0.6)'; g.lineWidth = 1;
  for (const side of [-1, 1]) {
    g.beginPath(); g.moveTo(sn[0] + L * 0.02, sn[1] + side * L * 0.02);
    g.quadraticCurveTo(sn[0] + L * 0.06, sn[1] + side * L * 0.05, sn[0] + L * 0.09, sn[1] + side * L * 0.04);
    g.stroke();
  }
  // wet highlight along the back
  g.save(); g.globalCompositeOperation = 'lighter';
  g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = L * 0.02; g.lineCap = 'round';
  g.beginPath();
  for (let i = 0; i <= 16; i++) {
    const p = spine(0.05 + i / 16 * 0.6);
    if (i === 0) g.moveTo(p[0], p[1] - L * 0.02); else g.lineTo(p[0], p[1] - L * 0.02);
  }
  g.stroke();
  g.restore();
  g.restore();
}
function vfit(g, str, maxH, px, lh = 1.1) {
  const n = [...str].length;
  let s = px;
  if (n * s * lh > maxH) s = Math.floor(maxH / (n * lh));
  return Math.max(6, s);
}
function vtext(g, str, cx, y0, px, fam, weight, fill, lh = 1.1, glowCol = null, glowBlur = 0) {
  g.save();
  g.font = fnt(px, fam, weight);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  let y = y0;
  for (const ch of str) {
    if (glowCol) { g.shadowColor = glowCol; g.shadowBlur = glowBlur; }
    if (ch === 'ー') {
      g.save(); g.translate(cx, y); g.rotate(Math.PI / 2);
      g.fillStyle = fill; g.fillText(ch, 0, 0); g.restore();
    } else {
      g.fillStyle = fill; g.fillText(ch, cx, y);
    }
    y += px * lh;
  }
  g.restore();
}
let NOISE = null;
function noiseTile(r) {
  if (NOISE) return NOISE;
  const c = document.createElement('canvas'); c.width = c.height = 160;
  const x = c.getContext('2d');
  const id = x.createImageData(160, 160);
  for (let i = 0; i < id.data.length; i += 4) {
    const v = 96 + Math.floor(r() * 110);
    id.data[i] = id.data[i + 1] = id.data[i + 2] = v; id.data[i + 3] = 255;
  }
  x.putImageData(id, 0, 0);
  NOISE = c; return c;
}
function grain(g, w, h, r, alpha = 0.08, mode = 'overlay') {
  const t = noiseTile(r);
  g.save();
  g.globalAlpha = alpha; g.globalCompositeOperation = mode;
  g.translate(r.int(-80, 0), r.int(-80, 0));
  g.fillStyle = g.createPattern(t, 'repeat');
  g.fillRect(0, 0, w + 160, h + 160);
  g.restore();
}
function streaks(g, w, h, r, n, col = '0,0,0', a = 0.25, len = 0.6) {
  for (let i = 0; i < n; i++) {
    const x = r() * w, y0 = r() * h * 0.3, L = h * r.range(0.15, len), wd = r.range(1, 5);
    const gr = g.createLinearGradient(0, y0, 0, y0 + L);
    gr.addColorStop(0, rgba(col, a * r.range(0.4, 1)));
    gr.addColorStop(1, rgba(col, 0));
    g.fillStyle = gr; g.fillRect(x, y0, wd, L);
  }
}
function vignette(g, w, h, s = 0.6, col = '0,0,0') {
  const gr = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.22, w / 2, h / 2, Math.max(w, h) * 0.74);
  gr.addColorStop(0, rgba(col, 0));
  gr.addColorStop(1, rgba(col, s));
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
}
function glow(g, x, y, rad, col, a) {
  const gr = g.createRadialGradient(x, y, 0, x, y, rad);
  gr.addColorStop(0, rgba(col, a));
  gr.addColorStop(0.35, rgba(col, a * 0.45));
  gr.addColorStop(1, rgba(col, 0));
  g.save(); g.globalCompositeOperation = 'lighter';
  g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  g.restore();
}
function bulb(g, x, y, rad, col = '255,214,150', a = 1) {
  glow(g, x, y, rad * 6, col, 0.5 * a);
  g.save(); g.globalCompositeOperation = 'lighter';
  const gr = g.createRadialGradient(x, y, 0, x, y, rad);
  gr.addColorStop(0, `rgba(255,255,240,${a})`);
  gr.addColorStop(0.5, rgba(col, 0.9 * a));
  gr.addColorStop(1, rgba(col, 0));
  g.fillStyle = gr; g.beginPath(); g.arc(x, y, rad, 0, TAU); g.fill();
  g.restore();
}
function tube(g, x, y, w, h, col = '220,255,235', a = 1) {
  glow(g, x + w / 2, y + h / 2, Math.max(w, h) * 1.7, col, 0.35 * a);
  g.save(); g.globalCompositeOperation = 'lighter';
  g.fillStyle = rgba(col, 0.95 * a); rr(g, x, y, w, h, h / 2); g.fill();
  g.fillStyle = `rgba(255,255,255,${0.8 * a})`; rr(g, x + w * 0.06, y + h * 0.2, w * 0.88, h * 0.4, h * 0.2); g.fill();
  g.restore();
}
function screw(g, x, y, r0 = 4, col = '#2a2a30') {
  g.save(); g.translate(x, y);
  g.fillStyle = col; g.beginPath(); g.arc(0, 0, r0, 0, TAU); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.18)'; g.beginPath(); g.arc(-r0 * 0.25, -r0 * 0.25, r0 * 0.5, 0, TAU); g.fill();
  g.strokeStyle = 'rgba(0,0,0,0.6)'; g.lineWidth = Math.max(1, r0 * 0.28);
  g.beginPath(); g.moveTo(-r0 * 0.6, 0); g.lineTo(r0 * 0.6, 0); g.stroke();
  g.restore();
}
function backlight(g, w, h, spots, edge = 0.7) {
  g.save(); g.globalCompositeOperation = 'lighter';
  for (const s of spots) {
    const gr = g.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r);
    gr.addColorStop(0, rgba(s.c, s.a));
    gr.addColorStop(0.5, rgba(s.c, s.a * 0.35));
    gr.addColorStop(1, rgba(s.c, 0));
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  }
  g.restore();
  vignette(g, w, h, edge);
}
function glass(g, w, h, r, o = {}) {
  const refl = o.refl ?? 0.12, cond = o.cond ?? 0.5, dirt = o.dirt ?? 0.5;
  g.save(); g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 3; i++) {
    const x = r() * w;
    g.save(); g.translate(x, 0); g.rotate(-0.35);
    const gr = g.createLinearGradient(0, 0, w * 0.12, 0);
    gr.addColorStop(0, 'rgba(180,200,255,0)');
    gr.addColorStop(0.5, `rgba(190,210,255,${refl * r.range(0.5, 1)})`);
    gr.addColorStop(1, 'rgba(180,200,255,0)');
    g.fillStyle = gr; g.fillRect(-w * 0.2, -h, w * 0.2, h * 3);
    g.restore();
  }
  g.restore();
  if (cond > 0) {
    const gr = g.createLinearGradient(0, h * 0.72, 0, h);
    gr.addColorStop(0, 'rgba(190,205,220,0)');
    gr.addColorStop(1, `rgba(190,205,220,${0.16 * cond})`);
    g.fillStyle = gr; g.fillRect(0, h * 0.7, w, h * 0.3);
    for (let i = 0; i < 90 * cond; i++) {
      const x = r() * w, y = h * r.range(0.78, 1), rad = r.range(0.6, 2.4);
      g.fillStyle = `rgba(220,230,240,${r.range(0.05, 0.22) * cond})`;
      g.beginPath(); g.arc(x, y, rad, 0, TAU); g.fill();
    }
  }
  if (dirt > 0) streaks(g, w, h, r, Math.floor(10 * dirt), '0,0,0', 0.18, 0.5);
}
function led(g, w, h, r, o = {}) {
  const pitch = o.pitch || 5;
  g.save();
  g.strokeStyle = 'rgba(0,0,0,0.85)'; g.lineWidth = 6; g.strokeRect(3, 3, w - 6, h - 6);
  g.restore();
  g.save();
  g.fillStyle = `rgba(0,0,0,${o.grid ?? 0.32})`;
  for (let x = 0; x < w; x += pitch) g.fillRect(x, 0, 1, h);
  for (let y = 0; y < h; y += pitch) g.fillRect(0, y, w, 1);
  g.restore();
  const cols = Math.ceil(w / pitch), rows = Math.ceil(h / pitch);
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
    const q = r(), x = cx * pitch, y = cy * pitch;
    if (q < 0.004) { g.fillStyle = 'rgba(0,0,0,0.7)'; g.fillRect(x, y, pitch, pitch); }
    else if (q > 0.997) { g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(x, y, pitch, pitch); }
    else if (q < 0.5) { g.fillStyle = 'rgba(0,0,0,0.05)'; g.fillRect(x, y, pitch, pitch); }
  }
  streaks(g, w, h, r, 8, '0,0,0', 0.2, 0.4);
  grain(g, w, h, r, 0.05);
}
function room(g, w, h, o = {}) {
  const vx = (o.vx ?? 0.5) * w, vy = (o.vy ?? 0.42) * h;
  const x0 = (o.x0 ?? 0.16) * w, x1 = (o.x1 ?? 0.84) * w;
  const y0 = (o.y0 ?? 0.16) * h, y1 = (o.y1 ?? 0.74) * h;
  g.fillStyle = o.ceil || '#0a0806';
  g.beginPath(); g.moveTo(0, 0); g.lineTo(w, 0); g.lineTo(x1, y0); g.lineTo(x0, y0); g.closePath(); g.fill();
  g.fillStyle = o.floor || '#0b0908';
  g.beginPath(); g.moveTo(0, h); g.lineTo(w, h); g.lineTo(x1, y1); g.lineTo(x0, y1); g.closePath(); g.fill();
  g.fillStyle = o.left || o.wall || '#120d0a';
  g.beginPath(); g.moveTo(0, 0); g.lineTo(x0, y0); g.lineTo(x0, y1); g.lineTo(0, h); g.closePath(); g.fill();
  g.fillStyle = o.right || o.wall || '#100c09';
  g.beginPath(); g.moveTo(w, 0); g.lineTo(x1, y0); g.lineTo(x1, y1); g.lineTo(w, h); g.closePath(); g.fill();
  g.fillStyle = o.wall || '#140e0a'; g.fillRect(x0, y0, x1 - x0, y1 - y0);
  return { vx, vy, x0, x1, y0, y1, w, h };
}
function boards(g, R, col, n = 14) {
  g.save(); g.strokeStyle = col; g.lineWidth = 1;
  const k = (R.y1 - R.vy) / (R.h - R.vy);
  for (let i = 0; i <= n; i++) {
    const x = (i / n) * R.w;
    g.beginPath(); g.moveTo(x, R.h); g.lineTo(R.vx + (x - R.vx) * k, R.y1); g.stroke();
  }
  for (let i = 1; i < 6; i++) {
    const t = i / 6, y = R.y1 + (R.h - R.y1) * t * t;
    g.beginPath(); g.moveTo(0, y); g.lineTo(R.w, y); g.stroke();
  }
  g.restore();
}
function bottle(g, x, y, w, h, col, label, r) {
  g.save();
  g.fillStyle = col;
  rr(g, x - w / 2, y - h * 0.72, w, h * 0.72, w * 0.18); g.fill();
  g.beginPath();
  g.moveTo(x - w / 2, y - h * 0.72);
  g.lineTo(x - w * 0.22, y - h * 0.86);
  g.lineTo(x - w * 0.16, y - h);
  g.lineTo(x + w * 0.16, y - h);
  g.lineTo(x + w * 0.22, y - h * 0.86);
  g.lineTo(x + w / 2, y - h * 0.72);
  g.closePath(); g.fill();
  g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(x - w * 0.18, y - h - 2, w * 0.36, 3);
  g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(x - w * 0.32, y - h * 0.66, w * 0.12, h * 0.5);
  if (label) { g.fillStyle = label; g.fillRect(x - w * 0.36, y - h * 0.5, w * 0.72, h * 0.22); }
  g.restore();
}
function dust(g, w, h, r, n, col = '255,220,170') {
  g.save(); g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < n; i++) {
    const x = r() * w, y = r() * h, rad = r.range(0.4, 1.6);
    g.fillStyle = rgba(col, r.range(0.05, 0.3));
    g.beginPath(); g.arc(x, y, rad, 0, TAU); g.fill();
  }
  g.restore();
}
function koi(g, x, y, ang, len, top, bot) {
  g.save(); g.translate(x, y); g.rotate(ang);
  const gr = g.createLinearGradient(0, -len * 0.18, 0, len * 0.18);
  gr.addColorStop(0, top); gr.addColorStop(1, bot);
  g.fillStyle = gr;
  g.beginPath(); g.ellipse(0, 0, len * 0.5, len * 0.18, 0, 0, TAU); g.fill();
  g.beginPath();
  g.moveTo(-len * 0.45, 0); g.lineTo(-len * 0.78, -len * 0.24);
  g.lineTo(-len * 0.62, 0); g.lineTo(-len * 0.78, len * 0.24); g.closePath(); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.85)';
  g.beginPath(); g.ellipse(len * 0.1, -len * 0.05, len * 0.14, len * 0.1, 0.3, 0, TAU); g.fill();
  g.fillStyle = '#0a0a0a'; g.beginPath(); g.arc(len * 0.34, -len * 0.04, len * 0.03, 0, TAU); g.fill();
  g.restore();
}

export const SCENES = [
  // ---------------------------------------------------------------- windows
  {
    name: 'win_shoji', w: 360, h: 420,
    draw(g, w, h, r) {
      g.fillStyle = '#070504'; g.fillRect(0, 0, w, h);
      const px = 18, py = 16, pw = w - 36, ph = h - 32;
      const lampX = px + pw * 0.38, lampY = py + ph * 0.34;
      const base = g.createLinearGradient(0, py, 0, py + ph);
      base.addColorStop(0, '#2a1a0e'); base.addColorStop(0.45, '#4a2f18'); base.addColorStop(1, '#1a1008');
      g.fillStyle = base; g.fillRect(px, py, pw, ph);
      backlight(g, w, h, [
        { x: lampX, y: lampY, r: pw * 0.9, c: '255,176,102', a: 0.5 },
        { x: px + pw * 0.7, y: py + ph * 0.6, r: pw * 0.5, c: '255,140,70', a: 0.16 }
      ], 0.55);
      // paper fibres
      g.save();
      for (let i = 0; i < 1200; i++) {
        const x = px + r() * pw, y = py + r() * ph, l = r.range(2, 9), a = r.range(-0.4, 0.4);
        g.strokeStyle = `rgba(255,220,170,${r.range(0.02, 0.07)})`;
        g.lineWidth = 0.6;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
      }
      g.restore();
      // plant shadow behind the paper
      blur(g, 7, () => {
        g.fillStyle = 'rgba(10,6,3,0.72)';
        g.save(); g.translate(px + pw * 0.62, py + ph * 0.78); g.rotate(-0.5);
        g.fillRect(-2, -ph * 0.5, 4, ph * 0.55);
        for (let i = 0; i < 7; i++) {
          const t = i / 7, y = -ph * 0.45 + t * ph * 0.4, s = 1 - t * 0.4;
          g.save(); g.translate(0, y); g.rotate((i % 2 ? 1 : -1) * 0.7);
          g.beginPath(); g.ellipse(26 * s, 0, 30 * s, 9 * s, 0, 0, TAU); g.fill();
          g.restore();
        }
        g.restore();
      });
      // kumiko grid, silhouetted against the backlight
      g.fillStyle = '#140d07';
      for (let i = 1; i < 3; i++) g.fillRect(px + pw * i / 3 - 2.5, py, 5, ph);
      for (let j = 1; j < 4; j++) g.fillRect(px, py + ph * j / 4 - 2, pw, 4);
      g.fillStyle = 'rgba(255,190,120,0.25)';
      for (let i = 1; i < 3; i++) g.fillRect(px + pw * i / 3 + 2.5, py, 1, ph);
      for (let j = 1; j < 4; j++) g.fillRect(px, py + ph * j / 4 + 2, pw, 1);
      // outer frame
      g.fillStyle = '#0d0805';
      g.fillRect(0, 0, w, py); g.fillRect(0, py + ph, w, h - py - ph);
      g.fillRect(0, 0, px, h); g.fillRect(px + pw, 0, w - px - pw, h);
      g.fillStyle = 'rgba(255,180,110,0.12)';
      g.fillRect(px, py, pw, 2); g.fillRect(px, py, 2, ph);
      glass(g, w, h, r, { refl: 0.1, cond: 0.55, dirt: 0.6 });
      grain(g, w, h, r, 0.07);
    }
  },
  {
    name: 'win_curtain', w: 360, h: 420,
    draw(g, w, h, r) {
      g.fillStyle = '#060403'; g.fillRect(0, 0, w, h);
      // dark interior behind the gap
      const gapX = w * 0.5, gapW = w * 0.16;
      const bg = g.createRadialGradient(gapX, h * 0.4, 10, gapX, h * 0.4, h * 0.7);
      bg.addColorStop(0, '#3a2412'); bg.addColorStop(1, '#080503');
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      glow(g, gapX, h * 0.36, 90, '255,170,90', 0.35);
      // curtain panels with fold shading
      const panels = [[0, gapX - gapW / 2], [gapX + gapW / 2, w]];
      for (const [a, b] of panels) {
        const pw = b - a;
        for (let x = a; x < b; x += 2) {
          const t = (x - a) / pw;
          const fold = 0.5 + 0.5 * Math.cos(t * TAU * 5 + 0.6);
          const edge = Math.min(1, Math.min(t, 1 - t) * 6);
          const v = 0.35 + 0.65 * fold;
          const rr0 = Math.floor(150 * v * edge + 20);
          const gg = Math.floor(70 * v * edge + 10);
          const bb = Math.floor(30 * v * edge + 6);
          g.fillStyle = `rgb(${rr0},${gg},${bb})`;
          g.fillRect(x, 0, 2, h);
        }
        // hem
        g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(a, h * 0.94, pw, h * 0.06);
      }
      // backlight through the fabric near the gap
      glow(g, gapX - gapW / 2, h * 0.4, 120, '255,150,70', 0.22);
      glow(g, gapX + gapW / 2, h * 0.4, 120, '255,150,70', 0.22);
      // top rail
      g.fillStyle = '#0a0604'; g.fillRect(0, 0, w, 14);
      g.fillStyle = 'rgba(255,170,100,0.15)'; g.fillRect(0, 14, w, 2);
      // tie-back hint
      g.strokeStyle = 'rgba(20,10,5,0.8)'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(gapX - gapW / 2 - 6, h * 0.55); g.lineTo(gapX - gapW / 2 - 26, h * 0.6); g.stroke();
      glass(g, w, h, r, { refl: 0.12, cond: 0.5, dirt: 0.6 });
      grain(g, w, h, r, 0.08);
    }
  },
  {
    name: 'win_blinds', w: 360, h: 420,
    draw(g, w, h, r) {
      g.fillStyle = '#05060a'; g.fillRect(0, 0, w, h);
      // interior seen through the slats
      glow(g, w * 0.72, h * 0.78, 130, '255,210,150', 0.4);
      g.fillStyle = 'rgba(10,12,18,0.9)';
      g.fillRect(w * 0.6, h * 0.7, w * 0.3, h * 0.3);
      // slats
      const n = 16, sh = h / n;
      for (let i = 0; i < n; i++) {
        const y = i * sh;
        const open = i < n * 0.5 ? 0.42 : 0.62; // half open, lower slats tilted more
        const gap = sh * open;
        const slatH = sh - gap;
        const gr = g.createLinearGradient(0, y, 0, y + slatH);
        gr.addColorStop(0, '#c8d8f0'); gr.addColorStop(0.5, '#8fa4c4'); gr.addColorStop(1, '#3a465e');
        g.fillStyle = gr; g.fillRect(0, y, w, slatH);
        g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(0, y, w, 1.5);
        g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(0, y + slatH - 1.5, w, 1.5);
      }
      // headrail and cord
      g.fillStyle = '#1a1e28'; g.fillRect(0, 0, w, 16);
      g.fillStyle = 'rgba(200,220,255,0.2)'; g.fillRect(0, 16, w, 2);
      g.strokeStyle = 'rgba(200,210,230,0.5)'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(w * 0.86, 16); g.lineTo(w * 0.86, h * 0.7); g.stroke();
      g.fillStyle = '#2a3040'; g.fillRect(w * 0.84, h * 0.7, 8, 14);
      // desk lamp hot spot bottom right
      bulb(g, w * 0.74, h * 0.8, 16, '255,220,160', 0.9);
      glass(g, w, h, r, { refl: 0.14, cond: 0.4, dirt: 0.5 });
      grain(g, w, h, r, 0.07);
    }
  },
  {
    name: 'win_office', w: 480, h: 360,
    draw(g, w, h, r) {
      g.fillStyle = '#060a08'; g.fillRect(0, 0, w, h);
      const R = room(g, w, h, { wall: '#0e1712', ceil: '#0a120e', floor: '#0a100c', y0: 0.2, y1: 0.72 });
      // ceiling tubes
      tube(g, w * 0.24, h * 0.06, w * 0.2, 8, '210,255,225', 0.9);
      tube(g, w * 0.56, h * 0.06, w * 0.2, 8, '210,255,225', 0.9);
      // back wall shelves and boxes
      g.fillStyle = '#101c15';
      g.fillRect(R.x0 + 10, R.y0 + 20, R.x1 - R.x0 - 20, 6);
      for (let i = 0; i < 6; i++) {
        const bw = r.range(24, 46), bh = r.range(20, 40);
        const bx = R.x0 + 16 + i * 62;
        g.fillStyle = r.pick(['#1a2a1e', '#20301f', '#16241a', '#243024']);
        g.fillRect(bx, R.y0 + 26 - bh, bw, bh);
        g.fillStyle = 'rgba(200,255,220,0.08)'; g.fillRect(bx, R.y0 + 26 - bh, bw, 2);
      }
      // desk with monitor
      g.fillStyle = '#1a241c'; g.fillRect(w * 0.3, h * 0.62, w * 0.4, 8);
      g.fillStyle = '#0c130e'; g.fillRect(w * 0.34, h * 0.62, 6, h * 0.14); g.fillRect(w * 0.64, h * 0.62, 6, h * 0.14);
      glow(g, w * 0.5, h * 0.56, 60, '120,220,255', 0.35);
      g.fillStyle = '#0a1418'; g.fillRect(w * 0.44, h * 0.5, w * 0.12, h * 0.1);
      g.fillStyle = 'rgba(140,230,255,0.7)'; g.fillRect(w * 0.45, h * 0.51, w * 0.1, h * 0.08);
      // chair silhouette
      g.fillStyle = '#080d0a';
      g.beginPath(); g.ellipse(w * 0.62, h * 0.7, 26, 34, 0, 0, TAU); g.fill();
      // floor reflection of tubes
      g.save(); g.globalCompositeOperation = 'lighter';
      for (const tx of [w * 0.34, w * 0.66]) {
        const gr = g.createLinearGradient(0, R.y1, 0, h);
        gr.addColorStop(0, 'rgba(180,255,210,0.12)'); gr.addColorStop(1, 'rgba(180,255,210,0)');
        g.fillStyle = gr; g.fillRect(tx - 30, R.y1, 60, h - R.y1);
      }
      g.restore();
      glass(g, w, h, r, { refl: 0.12, cond: 0.35, dirt: 0.5 });
      grain(g, w, h, r, 0.07);
    }
  },
  {
    name: 'win_kitchen', w: 360, h: 420,
    draw(g, w, h, r) {
      g.fillStyle = '#070504'; g.fillRect(0, 0, w, h);
      // tiled wall
      g.fillStyle = '#14100c'; g.fillRect(0, 0, w, h);
      g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 1;
      for (let y = 0; y < h; y += 22) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
      for (let x = 0; x < w; x += 22) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
      // extractor hood and lamp
      g.fillStyle = '#1c1a16';
      g.beginPath(); g.moveTo(w * 0.2, h * 0.1); g.lineTo(w * 0.8, h * 0.1); g.lineTo(w * 0.7, h * 0.22); g.lineTo(w * 0.3, h * 0.22); g.closePath(); g.fill();
      glow(g, w * 0.5, h * 0.24, 120, '255,190,110', 0.55);
      bulb(g, w * 0.5, h * 0.24, 12, '255,210,140', 1);
      // hanging utensils silhouettes
      g.strokeStyle = '#0a0806'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(w * 0.15, h * 0.3); g.lineTo(w * 0.85, h * 0.3); g.stroke();
      for (let i = 0; i < 5; i++) {
        const x = w * 0.2 + i * w * 0.15, y = h * 0.3;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 26); g.stroke();
        g.fillStyle = '#0a0806';
        if (i % 2) { g.beginPath(); g.arc(x, y + 40, 14, 0, TAU); g.fill(); }
        else { rr(g, x - 10, y + 26, 20, 26, 4); g.fill(); }
        g.fillStyle = 'rgba(255,190,110,0.25)'; g.fillRect(x - 1, y + 26, 2, 14);
      }
      // bottles on the sill
      g.fillStyle = '#0c0a08'; g.fillRect(0, h * 0.82, w, h * 0.18);
      const cols = ['#1a2a1a', '#2a1a10', '#101820', '#201018'];
      for (let i = 0; i < 7; i++) {
        bottle(g, w * 0.1 + i * w * 0.13, h * 0.84, r.range(14, 20), r.range(50, 80), cols[i % 4], null, r);
      }
      glow(g, w * 0.5, h * 0.84, 160, '255,170,90', 0.18);
      glass(g, w, h, r, { refl: 0.1, cond: 0.6, dirt: 0.7 });
      grain(g, w, h, r, 0.08);
    }
  },
  {
    name: 'win_tv', w: 360, h: 420,
    draw(g, w, h, r) {
      g.fillStyle = '#03040a'; g.fillRect(0, 0, w, h);
      // TV glow spilling on the wall
      glow(g, w * 0.5, h * 0.45, 200, '70,140,255', 0.4);
      glow(g, w * 0.5, h * 0.45, 90, '140,200,255', 0.35);
      // screen
      g.fillStyle = '#0a1428'; g.fillRect(w * 0.2, h * 0.28, w * 0.6, h * 0.36);
      const sg = g.createLinearGradient(0, h * 0.28, 0, h * 0.64);
      sg.addColorStop(0, 'rgba(120,180,255,0.55)'); sg.addColorStop(1, 'rgba(30,60,140,0.35)');
      g.fillStyle = sg; g.fillRect(w * 0.22, h * 0.3, w * 0.56, h * 0.32);
      // scanlines and flicker bands
      g.fillStyle = 'rgba(0,0,0,0.35)';
      for (let y = h * 0.3; y < h * 0.62; y += 3) g.fillRect(w * 0.22, y, w * 0.56, 1);
      g.fillStyle = 'rgba(180,220,255,0.12)';
      g.fillRect(w * 0.22, h * 0.3 + r() * h * 0.3, w * 0.56, 4);
      // furniture silhouettes
      g.fillStyle = '#05070d';
      g.beginPath(); g.ellipse(w * 0.3, h * 0.82, 70, 26, 0, 0, TAU); g.fill();
      g.fillRect(w * 0.62, h * 0.7, 40, h * 0.2);
      // floor reflection
      g.save(); g.globalCompositeOperation = 'lighter';
      const gr = g.createLinearGradient(0, h * 0.66, 0, h);
      gr.addColorStop(0, 'rgba(80,150,255,0.18)'); gr.addColorStop(1, 'rgba(80,150,255,0)');
      g.fillStyle = gr; g.fillRect(w * 0.2, h * 0.66, w * 0.6, h * 0.34);
      g.restore();
      glass(g, w, h, r, { refl: 0.16, cond: 0.45, dirt: 0.5 });
      grain(g, w, h, r, 0.08);
    }
  },
  {
    name: 'win_pink', w: 360, h: 420,
    draw(g, w, h, r) {
      g.fillStyle = '#0a0408'; g.fillRect(0, 0, w, h);
      glow(g, w * 0.5, h * 0.3, 200, '255,46,126', 0.4);
      glow(g, w * 0.3, h * 0.5, 120, '255,120,180', 0.2);
      // lantern
      g.save(); g.globalCompositeOperation = 'lighter';
      const lg = g.createRadialGradient(w * 0.5, h * 0.26, 4, w * 0.5, h * 0.26, 40);
      lg.addColorStop(0, 'rgba(255,230,240,0.95)'); lg.addColorStop(0.6, 'rgba(255,80,150,0.8)'); lg.addColorStop(1, 'rgba(255,46,126,0)');
      g.fillStyle = lg; g.beginPath(); g.ellipse(w * 0.5, h * 0.26, 30, 40, 0, 0, TAU); g.fill();
      g.restore();
      g.strokeStyle = 'rgba(60,10,30,0.8)'; g.lineWidth = 1;
      for (let i = -3; i <= 3; i++) { g.beginPath(); g.ellipse(w * 0.5, h * 0.26, 30, 40, 0, 0, TAU); g.stroke(); }
      // counter
      g.fillStyle = '#1a0a12'; g.fillRect(0, h * 0.72, w, h * 0.28);
      g.fillStyle = 'rgba(255,120,180,0.2)'; g.fillRect(0, h * 0.72, w, 3);
      // bottles on the counter
      const cols = ['#2a0a18', '#1a1a2a', '#2a1a0a', '#101a1a'];
      for (let i = 0; i < 6; i++) {
        bottle(g, w * 0.12 + i * w * 0.15, h * 0.74, r.range(14, 20), r.range(50, 80), cols[i % 4], null, r);
      }
      // mirror reflection hint
      g.fillStyle = 'rgba(255,46,126,0.08)'; g.fillRect(w * 0.6, h * 0.36, w * 0.3, h * 0.3);
      glass(g, w, h, r, { refl: 0.14, cond: 0.5, dirt: 0.6 });
      grain(g, w, h, r, 0.08);
    }
  },
  {
    name: 'win_dark', w: 360, h: 420,
    draw(g, w, h, r) {
      g.fillStyle = '#04040a'; g.fillRect(0, 0, w, h);
      // faint neon reflections of the street outside
      g.save(); g.globalCompositeOperation = 'lighter';
      blur(g, 10, () => {
        g.fillStyle = 'rgba(255,46,126,0.16)'; g.fillRect(w * 0.12, 0, 26, h);
        g.fillStyle = 'rgba(39,215,255,0.14)'; g.fillRect(w * 0.62, 0, 18, h);
        g.fillStyle = 'rgba(255,176,102,0.1)'; g.fillRect(w * 0.4, h * 0.2, 12, h * 0.6);
      });
      g.restore();
      // diagonal window-frame reflection
      g.save(); g.translate(w * 0.5, h * 0.5); g.rotate(-0.4);
      g.strokeStyle = 'rgba(160,180,220,0.08)'; g.lineWidth = 6;
      g.strokeRect(-w * 0.5, -h * 0.5, w, h);
      g.restore();
      // faint interior shapes
      g.fillStyle = 'rgba(8,8,14,0.8)';
      g.fillRect(w * 0.2, h * 0.6, w * 0.25, h * 0.3);
      g.fillRect(w * 0.6, h * 0.5, w * 0.2, h * 0.4);
      glass(g, w, h, r, { refl: 0.2, cond: 0.6, dirt: 0.8 });
      grain(g, w, h, r, 0.09);
    }
  },

  // ---------------------------------------------------------------- interiors
  {
    name: 'in_izakaya', w: 960, h: 560,
    draw(g, w, h, r) {
      g.fillStyle = '#0a0705'; g.fillRect(0, 0, w, h);
      const R = room(g, w, h, { wall: '#1c120a', ceil: '#120c07', floor: '#140d08', y0: 0.14, y1: 0.7 });
      boards(g, R, 'rgba(0,0,0,0.4)', 16);
      // back wall shelves with sake bottles
      for (let s = 0; s < 3; s++) {
        const sy = R.y0 + 30 + s * 70;
        g.fillStyle = '#241608'; g.fillRect(R.x0 + 8, sy, R.x1 - R.x0 - 16, 8);
        g.fillStyle = 'rgba(255,190,120,0.12)'; g.fillRect(R.x0 + 8, sy, R.x1 - R.x0 - 16, 2);
        let x = R.x0 + 20;
        while (x < R.x1 - 30) {
          const bw = r.range(16, 26), bh = r.range(40, 66);
          bottle(g, x, sy, bw, bh, r.pick(['#1a2a1a', '#2a1a10', '#101820', '#201018', '#2a2a20']), r.chance(0.5) ? '#c8b890' : null, r);
          x += bw + r.range(4, 12);
        }
      }
      // hanging bulbs
      for (const [bx, by, br] of [[0.3, 0.3, 10], [0.52, 0.24, 12], [0.72, 0.32, 9]]) {
        g.strokeStyle = '#0a0604'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(w * bx, 0); g.lineTo(w * bx, h * by); g.stroke();
        bulb(g, w * bx, h * by, br, '255,214,150', 1);
      }
      // red lantern left
      glow(g, w * 0.12, h * 0.4, 90, '255,80,60', 0.4);
      g.save(); g.globalCompositeOperation = 'lighter';
      const lg = g.createRadialGradient(w * 0.12, h * 0.4, 4, w * 0.12, h * 0.4, 34);
      lg.addColorStop(0, 'rgba(255,220,200,0.9)'); lg.addColorStop(1, 'rgba(255,60,40,0)');
      g.fillStyle = lg; g.beginPath(); g.ellipse(w * 0.12, h * 0.4, 26, 36, 0, 0, TAU); g.fill();
      g.restore();
      // handwritten strips on posts
      const strips = [['酒', 0.2, 0.5], ['肴', 0.46, 0.46], ['燗', 0.66, 0.52]];
      for (const [txt, sx, sy] of strips) {
        g.fillStyle = '#d8c8a0'; g.fillRect(w * sx - 14, h * sy, 28, 90);
        g.fillStyle = 'rgba(0,0,0,0.15)'; g.fillRect(w * sx - 14, h * sy, 28, 4);
        put(g, txt, w * sx, h * sy + 45, 24, 30, FAM.marker, 400, '#1a1208');
      }
      // counter foreground
      g.fillStyle = '#2a1a0c'; g.fillRect(0, h * 0.8, w, h * 0.2);
      const cg = g.createLinearGradient(0, h * 0.8, 0, h * 0.86);
      cg.addColorStop(0, 'rgba(255,200,140,0.3)'); cg.addColorStop(1, 'rgba(255,200,140,0)');
      g.fillStyle = cg; g.fillRect(0, h * 0.8, w, h * 0.06);
      // glasses on the counter
      for (let i = 0; i < 5; i++) {
        const gx = w * 0.15 + i * w * 0.17, gy = h * 0.8;
        g.fillStyle = 'rgba(200,220,255,0.12)'; g.fillRect(gx - 8, gy - 26, 16, 26);
        g.fillStyle = 'rgba(255,220,160,0.3)'; g.fillRect(gx - 6, gy - 14, 12, 12);
        g.fillStyle = 'rgba(255,255,255,0.3)'; g.fillRect(gx - 7, gy - 24, 2, 20);
      }
      backlight(g, w, h, [{ x: w * 0.52, y: h * 0.3, r: w * 0.5, c: '255,180,100', a: 0.25 }], 0.6);
      dust(g, w, h, r, 60);
      grain(g, w, h, r, 0.08);
    }
  },
  {
    name: 'in_books', w: 960, h: 560,
    draw(g, w, h, r) {
      g.fillStyle = '#080705'; g.fillRect(0, 0, w, h);
      const R = room(g, w, h, { wall: '#14100a', ceil: '#0c0a06', floor: '#100c08', y0: 0.12, y1: 0.72 });
      // walls of books: back wall
      const palette = ['#3a2a1a', '#2a3a2a', '#3a1a1a', '#1a2a3a', '#3a3a1a', '#2a1a3a', '#4a3a2a', '#1a1a1a'];
      function shelf(x0, y0, x1, y1, rows) {
        const rh = (y1 - y0) / rows;
        for (let j = 0; j < rows; j++) {
          const y = y0 + j * rh;
          g.fillStyle = '#1a1208'; g.fillRect(x0, y + rh - 4, x1 - x0, 4);
          let x = x0 + 2;
          while (x < x1 - 6) {
            const bw = r.range(6, 16), bh = rh * r.range(0.6, 0.92);
            g.fillStyle = r.pick(palette);
            g.fillRect(x, y + rh - 4 - bh, bw, bh);
            g.fillStyle = 'rgba(255,220,160,0.08)'; g.fillRect(x, y + rh - 4 - bh, bw, 1.5);
            if (r.chance(0.2)) { g.fillStyle = 'rgba(220,200,150,0.25)'; g.fillRect(x + 1, y + rh - 4 - bh * 0.6, bw - 2, 2); }
            x += bw + r.range(0.5, 2);
          }
        }
      }
      shelf(R.x0, R.y0, R.x1, R.y1, 6);
      // side walls in perspective
      g.save();
      g.beginPath(); g.moveTo(0, 0); g.lineTo(R.x0, R.y0); g.lineTo(R.x0, R.y1); g.lineTo(0, h); g.closePath(); g.clip();
      shelf(0, 0, R.x0, h, 7);
      g.restore();
      g.save();
      g.beginPath(); g.moveTo(w, 0); g.lineTo(R.x1, R.y0); g.lineTo(R.x1, R.y1); g.lineTo(w, h); g.closePath(); g.clip();
      shelf(R.x1, 0, w, h, 7);
      g.restore();
      // ladder
      g.save(); g.translate(w * 0.62, h * 0.5); g.rotate(0.32);
      g.fillStyle = '#2a1c0e'; g.fillRect(-6, -h * 0.3, 8, h * 0.6); g.fillRect(26, -h * 0.3, 8, h * 0.6);
      for (let i = 0; i < 7; i++) g.fillRect(-6, -h * 0.28 + i * h * 0.085, 40, 5);
      g.fillStyle = 'rgba(255,200,140,0.12)'; g.fillRect(-6, -h * 0.3, 2, h * 0.6);
      g.restore();
      // green desk lamp on a desk
      g.fillStyle = '#1a1208'; g.fillRect(w * 0.18, h * 0.78, w * 0.3, 10);
      g.fillStyle = '#0c0a06'; g.fillRect(w * 0.2, h * 0.78, 8, h * 0.16); g.fillRect(w * 0.44, h * 0.78, 8, h * 0.16);
      g.strokeStyle = '#1a2a1a'; g.lineWidth = 5;
      g.beginPath(); g.moveTo(w * 0.3, h * 0.78); g.lineTo(w * 0.3, h * 0.66); g.lineTo(w * 0.36, h * 0.62); g.stroke();
      glow(g, w * 0.38, h * 0.64, 90, '120,255,160', 0.4);
      g.fillStyle = '#1a4a2a'; g.beginPath(); g.ellipse(w * 0.38, h * 0.63, 30, 16, 0.2, 0, TAU); g.fill();
      g.fillStyle = 'rgba(180,255,200,0.7)'; g.beginPath(); g.ellipse(w * 0.38, h * 0.64, 24, 10, 0.2, 0, TAU); g.fill();
      // piles of books
      for (let p = 0; p < 4; p++) {
        const px = w * (0.15 + p * 0.22), py = h * 0.92;
        for (let i = 0; i < 5; i++) {
          g.fillStyle = r.pick(palette);
          g.fillRect(px + r.range(-4, 4), py - i * 9, r.range(40, 70), 8);
        }
      }
      backlight(g, w, h, [{ x: w * 0.38, y: h * 0.64, r: w * 0.4, c: '120,255,160', a: 0.18 }], 0.65);
      dust(g, w, h, r, 70, '180,255,200');
      grain(g, w, h, r, 0.08);
    }
  },
  {
    name: 'in_tea', w: 960, h: 560,
    draw(g, w, h, r) {
      g.fillStyle = '#0a0806'; g.fillRect(0, 0, w, h);
      const R = room(g, w, h, { wall: '#1a140c', ceil: '#100c08', floor: '#14100a', y0: 0.14, y1: 0.7 });
      boards(g, R, 'rgba(0,0,0,0.4)', 14);
      // drawer wall
      const dx0 = R.x0 + 10, dy0 = R.y0 + 20, dw = R.x1 - R.x0 - 20, dh = R.y1 - R.y0 - 40;
      g.fillStyle = '#241a0e'; g.fillRect(dx0, dy0, dw, dh);
      const cols = 8, rows = 5;
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const cw = dw / cols, chh = dh / rows;
        const x = dx0 + i * cw + 2, y = dy0 + j * chh + 2;
        g.fillStyle = r.pick(['#2a1e10', '#322414', '#241a0e']);
        rr(g, x, y, cw - 4, chh - 4, 2); g.fill();
        g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(x, y + chh - 6, cw - 4, 2);
        g.fillStyle = '#8a6a30'; g.beginPath(); g.arc(x + (cw - 4) / 2, y + (chh - 4) / 2, 3, 0, TAU); g.fill();
        g.fillStyle = 'rgba(255,220,160,0.3)'; g.fillRect(x + 2, y + 2, cw - 8, 1);
      }
      // tea tins on a shelf
      g.fillStyle = '#2a1c0e'; g.fillRect(R.x0 + 10, R.y0 + dh + 30, R.x1 - R.x0 - 20, 8);
      const tinCols = ['#2a4a3a', '#4a2a2a', '#2a2a4a', '#4a4a2a'];
      for (let i = 0; i < 7; i++) {
        const tx = R.x0 + 30 + i * 110, ty = R.y0 + dh + 30;
        g.fillStyle = tinCols[i % 4]; rr(g, tx, ty - 50, 60, 50, 6); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(tx + 4, ty - 46, 6, 42);
        g.fillStyle = '#d8c8a0'; g.fillRect(tx + 8, ty - 34, 44, 22);
        put(g, r.pick(['煎茶', '抹茶', '玉露', '焙茶']), tx + 30, ty - 23, 40, 16, FAM.serif, 900, '#1a1208');
      }
      // hanging lamp
      g.strokeStyle = '#0a0604'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(w * 0.5, 0); g.lineTo(w * 0.5, h * 0.2); g.stroke();
      g.fillStyle = '#1a1208'; g.beginPath(); g.moveTo(w * 0.44, h * 0.2); g.lineTo(w * 0.56, h * 0.2); g.lineTo(w * 0.53, h * 0.26); g.lineTo(w * 0.47, h * 0.26); g.closePath(); g.fill();
      bulb(g, w * 0.5, h * 0.28, 12, '255,214,150', 1);
      // scales on the counter
      g.fillStyle = '#2a1c0e'; g.fillRect(0, h * 0.8, w, h * 0.2);
      g.fillStyle = '#3a3a3a'; g.fillRect(w * 0.6, h * 0.74, 8, h * 0.06);
      g.fillStyle = '#4a4a4a'; g.beginPath(); g.ellipse(w * 0.6, h * 0.74, 40, 8, 0, 0, TAU); g.fill();
      g.fillStyle = '#2a2a2a'; g.fillRect(w * 0.56, h * 0.7, 80, 6);
      g.fillStyle = '#8a6a30'; g.beginPath(); g.arc(w * 0.6, h * 0.7, 4, 0, TAU); g.fill();
      backlight(g, w, h, [{ x: w * 0.5, y: h * 0.3, r: w * 0.45, c: '255,180,100', a: 0.25 }], 0.6);
      dust(g, w, h, r, 50);
      grain(g, w, h, r, 0.08);
    }
  },
  {
    name: 'in_sweets', w: 960, h: 560,
    draw(g, w, h, r) {
      g.fillStyle = '#0a0806'; g.fillRect(0, 0, w, h);
      const R = room(g, w, h, { wall: '#1a1410', ceil: '#120e0a', floor: '#14100c', y0: 0.12, y1: 0.68 });
      // cream light strips
      tube(g, w * 0.2, h * 0.06, w * 0.25, 8, '255,240,210', 0.9);
      tube(g, w * 0.55, h * 0.06, w * 0.25, 8, '255,240,210', 0.9);
      // two glass cases
      for (const [cx, cw] of [[0.28, 0.36], [0.72, 0.36]]) {
        const x0 = w * (cx - cw / 2), x1 = w * (cx + cw / 2), y0 = h * 0.42, y1 = h * 0.82;
        // case body
        g.fillStyle = '#2a2018'; g.fillRect(x0, y1, x1 - x0, h * 0.06);
        g.fillStyle = '#1a1410'; g.fillRect(x0, y0, x1 - x0, 8);
        // interior cream glow
        const ig = g.createLinearGradient(0, y0, 0, y1);
        ig.addColorStop(0, 'rgba(255,240,210,0.35)'); ig.addColorStop(1, 'rgba(255,220,180,0.12)');
        g.fillStyle = ig; g.fillRect(x0 + 4, y0 + 8, x1 - x0 - 8, y1 - y0 - 8);
        // trays and sweets
        for (let s = 0; s < 2; s++) {
          const ty = y0 + 30 + s * 70;
          g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(x0 + 10, ty, x1 - x0 - 20, 4);
          for (let i = 0; i < 8; i++) {
            const sx = x0 + 20 + i * (x1 - x0 - 40) / 8;
            const col = r.pick(['#ffd0e0', '#ffe0b0', '#d0e0ff', '#e0ffd0', '#fff0f0']);
            g.fillStyle = col;
            if (r.chance(0.5)) { g.beginPath(); g.arc(sx, ty - 8, 8, 0, TAU); g.fill(); }
            else { rr(g, sx - 8, ty - 16, 16, 16, 3); g.fill(); }
            g.fillStyle = 'rgba(255,255,255,0.5)'; g.fillRect(sx - 4, ty - 12, 3, 3);
          }
        }
        // glass reflections
        g.save(); g.globalCompositeOperation = 'lighter';
        g.fillStyle = 'rgba(255,255,255,0.08)';
        g.beginPath(); g.moveTo(x0 + 10, y0); g.lineTo(x0 + 40, y0); g.lineTo(x0 + 10, y1); g.closePath(); g.fill();
        g.restore();
        // price tags
        for (let i = 0; i < 3; i++) {
          g.fillStyle = '#f0e8d8'; g.fillRect(x0 + 20 + i * 100, y1 - 18, 40, 14);
          g.fillStyle = '#1a1208'; g.fillRect(x0 + 24 + i * 100, y1 - 14, 32, 2);
        }
      }
      // floor reflection
      g.save(); g.globalCompositeOperation = 'lighter';
      const fg = g.createLinearGradient(0, R.y1, 0, h);
      fg.addColorStop(0, 'rgba(255,240,210,0.1)'); fg.addColorStop(1, 'rgba(255,240,210,0)');
      g.fillStyle = fg; g.fillRect(0, R.y1, w, h - R.y1);
      g.restore();
      backlight(g, w, h, [{ x: w * 0.5, y: h * 0.4, r: w * 0.5, c: '255,240,210', a: 0.2 }], 0.6);
      grain(g, w, h, r, 0.07);
    }
  },
  {
    name: 'in_arcade', w: 960, h: 560,
    draw(g, w, h, r) {
      g.fillStyle = '#05040a'; g.fillRect(0, 0, w, h);
      // one-point perspective down the aisle, vanishing point off to the right
      const VP = [w * 0.68, h * 0.40];
      const q = (t) => 1 / (1 + t * 3.6);
      const wallPt = (side, t, v) => {
        const s = q(t), nx = side < 0 ? 0 : w;
        const x = VP[0] + (nx - VP[0]) * s;
        const yT = VP[1] * (1 - s), yB = VP[1] + (h - VP[1]) * s;
        return [x, yT + (yB - yT) * v];
      };
      const poly = (pts, fill) => {
        g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
        g.closePath();
        if (fill) { g.fillStyle = fill; g.fill(); }
      };
      const bilerp = (A, B, C, D, u, v) => {
        const tx = A[0] + (B[0] - A[0]) * u, ty = A[1] + (B[1] - A[1]) * u;
        const bx = D[0] + (C[0] - D[0]) * u, by = D[1] + (C[1] - D[1]) * u;
        return [tx + (bx - tx) * v, ty + (by - ty) * v];
      };
      const subQuad = (A, B, C, D, u0, u1, v0, v1, fill) =>
        poly([bilerp(A, B, C, D, u0, v0), bilerp(A, B, C, D, u1, v0), bilerp(A, B, C, D, u1, v1), bilerp(A, B, C, D, u0, v1)], fill);

      // shell: back wall, ceiling, floor, two side walls
      poly([wallPt(-1, 1, 0), wallPt(1, 1, 0), wallPt(1, 1, 1), wallPt(-1, 1, 1)], '#080610');
      poly([wallPt(-1, 0, 0), wallPt(1, 0, 0), wallPt(1, 1, 0), wallPt(-1, 1, 0)], '#080610');
      poly([wallPt(-1, 0, 1), wallPt(1, 0, 1), wallPt(1, 1, 1), wallPt(-1, 1, 1)], '#0a0814');
      poly([wallPt(-1, 0, 0), wallPt(-1, 1, 0), wallPt(-1, 1, 1), wallPt(-1, 0, 1)], '#0a0812');
      poly([wallPt(1, 0, 0), wallPt(1, 1, 0), wallPt(1, 1, 1), wallPt(1, 0, 1)], '#0c0a16');

      // ceiling light strips receding to the vanishing point
      const cpt = (a, t) => {
        const L = wallPt(-1, t, 0), R = wallPt(1, t, 0);
        return [L[0] + (R[0] - L[0]) * a, L[1] + (R[1] - L[1]) * a];
      };
      g.save(); g.globalCompositeOperation = 'lighter';
      for (const [a, col] of [[0.22, '39,215,255'], [0.5, '200,160,255'], [0.78, '255,46,126']]) {
        g.shadowColor = `rgba(${col},0.9)`; g.shadowBlur = 18;
        poly([cpt(a - 0.014, 0.03), cpt(a + 0.014, 0.03), cpt(a + 0.014, 0.94), cpt(a - 0.014, 0.94)], `rgba(${col},0.8)`);
        g.shadowBlur = 0;
        poly([cpt(a - 0.004, 0.03), cpt(a + 0.004, 0.03), cpt(a + 0.004, 0.94), cpt(a - 0.004, 0.94)], 'rgba(255,255,255,0.75)');
      }
      g.restore();

      // six cabinets, three per wall, far to near
      const cols = ['39,215,255', '255,46,126', '160,90,255', '255,176,102', '60,255,170', '90,140,255'];
      const refs = [];
      const cabinet = (side, t0, t1, col) => {
        const vTop = 0.36;
        const bA = wallPt(side, t0, vTop), bB = wallPt(side, t1, vTop);
        const bC = wallPt(side, t1, 1), bD = wallPt(side, t0, 1);
        const ctr = [(bA[0] + bB[0] + bC[0] + bD[0]) / 4, (bA[1] + bB[1] + bC[1] + bD[1]) / 4];
        const ex = (ctr[0] - VP[0]) * 0.06, ey = (ctr[1] - VP[1]) * 0.06;
        const A = [bA[0] + ex, bA[1] + ey], B = [bB[0] + ex, bB[1] + ey];
        const C = [bC[0] + ex, bC[1] + ey], D = [bD[0] + ex, bD[1] + ey];
        poly([bA, bB, B, A], '#0a0812');
        poly([bA, bD, D, A], '#0c0a16');
        poly([bB, bC, C, B], '#080610');
        poly([A, B, C, D], '#12101c');
        g.save();
        g.strokeStyle = `rgba(${col},0.75)`; g.lineWidth = 1.5;
        g.shadowColor = `rgba(${col},0.9)`; g.shadowBlur = 9;
        g.beginPath(); g.moveTo(A[0], A[1]); g.lineTo(B[0], B[1]); g.lineTo(C[0], C[1]); g.lineTo(D[0], D[1]); g.closePath(); g.stroke();
        g.restore();
        // marquee
        g.save(); g.globalCompositeOperation = 'lighter';
        g.shadowColor = `rgba(${col},0.9)`; g.shadowBlur = 16;
        subQuad(A, B, C, D, 0.05, 0.95, 0.04, 0.17, `rgba(${col},0.75)`);
        g.restore();
        subQuad(A, B, C, D, 0.05, 0.95, 0.04, 0.17, `rgba(${col},0.55)`);
        // screen
        const S0 = bilerp(A, B, C, D, 0.07, 0.22), S1 = bilerp(A, B, C, D, 0.93, 0.22);
        const S2 = bilerp(A, B, C, D, 0.93, 0.58), S3 = bilerp(A, B, C, D, 0.07, 0.58);
        g.save();
        poly([S0, S1, S2, S3]); g.clip();
        const sg = g.createLinearGradient(S0[0], S0[1], S2[0], S2[1]);
        sg.addColorStop(0, `rgba(${col},0.9)`);
        sg.addColorStop(0.45, 'rgba(18,14,38,0.95)');
        sg.addColorStop(1, `rgba(${col},0.6)`);
        g.fillStyle = sg; g.fillRect(0, 0, w, h);
        for (let i = 0; i < 30; i++) {
          const p = bilerp(A, B, C, D, 0.07 + r() * 0.86, 0.22 + r() * 0.36);
          const sz = 2 + r() * 5;
          g.fillStyle = r.chance(0.5) ? 'rgba(255,255,255,0.85)' : `rgba(${col},0.95)`;
          g.fillRect(p[0] - sz / 2, p[1] - sz / 2, sz, sz);
        }
        g.fillStyle = 'rgba(0,0,0,0.32)';
        const ymin = Math.min(S0[1], S3[1]), ymax = Math.max(S2[1], S3[1]);
        for (let y = ymin; y < ymax; y += 3) g.fillRect(0, y, w, 1);
        g.restore();
        g.save(); g.globalCompositeOperation = 'lighter';
        g.shadowColor = `rgba(${col},0.9)`; g.shadowBlur = 24;
        poly([S0, S1, S2, S3], `rgba(${col},0.22)`);
        g.restore();
        // deck, buttons, joystick, kick plate
        subQuad(A, B, C, D, 0.06, 0.94, 0.62, 0.72, '#1a1828');
        for (let b = 0; b < 4; b++) {
          const p = bilerp(A, B, C, D, 0.18 + b * 0.2, 0.67);
          g.fillStyle = r.pick(['#ff3030', '#30ff30', '#3030ff', '#ffff30']);
          g.beginPath(); g.arc(p[0], p[1], 2.4, 0, TAU); g.fill();
        }
        const jp = bilerp(A, B, C, D, 0.16, 0.66);
        g.strokeStyle = '#2a2838'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(jp[0], jp[1]); g.lineTo(jp[0], jp[1] - 9); g.stroke();
        g.fillStyle = '#ff3030'; g.beginPath(); g.arc(jp[0], jp[1] - 10, 3, 0, TAU); g.fill();
        subQuad(A, B, C, D, 0.06, 0.94, 0.86, 1.0, '#0a0810');
        refs.push({ A, B, C, D, col });
      };
      let ci = 0;
      for (const [t0, t1] of [[0.42, 0.53], [0.24, 0.38], [0.02, 0.20]]) {
        cabinet(-1, t0, t1, cols[ci % 6]); ci++;
        cabinet(1, t0, t1, cols[ci % 6]); ci++;
      }

      // wet floor: mirrored screen light, blurred
      g.save(); g.globalCompositeOperation = 'lighter';
      blur(g, 6, () => {
        for (const c of refs) {
          const yb = Math.max(c.C[1], c.D[1]);
          const x0 = Math.min(c.A[0], c.D[0]) - 6;
          const wd = Math.max(c.B[0], c.C[0]) - x0 + 6;
          const gr = g.createLinearGradient(0, yb, 0, yb + 150);
          gr.addColorStop(0, `rgba(${c.col},0.30)`);
          gr.addColorStop(1, `rgba(${c.col},0)`);
          g.fillStyle = gr; g.fillRect(x0, yb, wd, 150);
        }
      });
      g.restore();
      // floor sheen toward the vanishing point
      g.save(); g.globalCompositeOperation = 'lighter';
      const fg = g.createLinearGradient(0, VP[1], 0, h);
      fg.addColorStop(0, 'rgba(120,90,200,0.10)');
      fg.addColorStop(1, 'rgba(120,90,200,0)');
      g.fillStyle = fg; g.fillRect(0, VP[1], w, h - VP[1]);
      g.restore();
      // back wall sign
      glow(g, VP[0], VP[1] + 20, 60, '255,46,126', 0.25);
      put(g, '遊技', VP[0], VP[1] + 20, 90, 26, FAM.gothic, 900, 'rgba(255,120,190,0.9)');
      grain(g, w, h, r, 0.08);
    }
  },
  {
    name: 'in_laundry', w: 960, h: 560,
    draw(g, w, h, r) {
      g.fillStyle = '#06080a'; g.fillRect(0, 0, w, h);
      const R = room(g, w, h, { wall: '#0e1214', ceil: '#0a0e10', floor: '#0c1012', y0: 0.12, y1: 0.7 });
      // tiled wall
      g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 1;
      for (let y = R.y0; y < R.y1; y += 24) { g.beginPath(); g.moveTo(R.x0, y); g.lineTo(R.x1, y); g.stroke(); }
      for (let x = R.x0; x < R.x1; x += 24) { g.beginPath(); g.moveTo(x, R.y0); g.lineTo(x, R.y1); g.stroke(); }
      // cold white tubes
      tube(g, w * 0.25, h * 0.05, w * 0.2, 8, '220,240,255', 0.9);
      tube(g, w * 0.6, h * 0.05, w * 0.2, 8, '220,240,255', 0.9);
      // row of washers
      const n = 4;
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        const cx = w * (0.2 + t * 0.55), cy = h * (0.52 + t * 0.04);
        const s = 1 - t * 0.4;
        const bw = 170 * s, bh = 200 * s;
        // body
        g.fillStyle = '#c8d0d8'; rr(g, cx - bw / 2, cy - bh / 2, bw, bh, 6 * s); g.fill();
        g.fillStyle = 'rgba(0,0,0,0.2)'; g.fillRect(cx - bw / 2, cy + bh * 0.3, bw, bh * 0.2);
        // control panel
        g.fillStyle = '#2a3038'; g.fillRect(cx - bw * 0.42, cy - bh * 0.44, bw * 0.84, bh * 0.12);
        g.fillStyle = '#101418'; g.beginPath(); g.arc(cx + bw * 0.28, cy - bh * 0.38, 8 * s, 0, TAU); g.fill();
        for (let l = 0; l < 3; l++) {
          g.fillStyle = r.pick(['#30ff30', '#ff3030', '#30a0ff']);
          g.fillRect(cx - bw * 0.36 + l * 14 * s, cy - bh * 0.4, 5 * s, 5 * s);
        }
        // round door with cold glow
        glow(g, cx, cy + bh * 0.06, bw * 0.4, '200,230,255', 0.5);
        g.fillStyle = '#1a2028'; g.beginPath(); g.arc(cx, cy + bh * 0.06, bw * 0.3, 0, TAU); g.fill();
        const dg = g.createRadialGradient(cx, cy + bh * 0.06, 2, cx, cy + bh * 0.06, bw * 0.26);
        dg.addColorStop(0, 'rgba(230,245,255,0.9)'); dg.addColorStop(0.7, 'rgba(150,190,230,0.5)'); dg.addColorStop(1, 'rgba(60,90,130,0.3)');
        g.fillStyle = dg; g.beginPath(); g.arc(cx, cy + bh * 0.06, bw * 0.26, 0, TAU); g.fill();
        // clothes silhouette
        g.fillStyle = 'rgba(40,60,90,0.5)';
        g.beginPath(); g.ellipse(cx, cy + bh * 0.12, bw * 0.18, bw * 0.1, 0, 0, TAU); g.fill();
        // glass highlight
        g.strokeStyle = 'rgba(255,255,255,0.4)'; g.lineWidth = 2 * s;
        g.beginPath(); g.arc(cx, cy + bh * 0.06, bw * 0.26, -2.4, -1.2); g.stroke();
        // floor reflection
        g.save(); g.globalCompositeOperation = 'lighter';
        const fg = g.createLinearGradient(0, cy + bh / 2, 0, cy + bh / 2 + 60 * s);
        fg.addColorStop(0, 'rgba(200,230,255,0.15)'); fg.addColorStop(1, 'rgba(200,230,255,0)');
        g.fillStyle = fg; g.fillRect(cx - bw / 2, cy + bh / 2, bw, 60 * s);
        g.restore();
      }
      // wet floor
      g.save(); g.globalCompositeOperation = 'lighter';
      const fg = g.createLinearGradient(0, R.y1, 0, h);
      fg.addColorStop(0, 'rgba(200,230,255,0.08)'); fg.addColorStop(1, 'rgba(200,230,255,0)');
      g.fillStyle = fg; g.fillRect(0, R.y1, w, h - R.y1);
      g.restore();
      grain(g, w, h, r, 0.07);
    }
  },
  {
    name: 'in_umbrella', w: 960, h: 560,
    draw(g, w, h, r) {
      g.fillStyle = '#0a0604'; g.fillRect(0, 0, w, h);
      glow(g, w * 0.5, h * 0.4, w * 0.5, '255,170,90', 0.25);
      // hanging umbrellas
      const cols = [['#c03028', '#601008'], ['#e8d8b0', '#807050'], ['#2a4a8a', '#102040'], ['#c03028', '#601008'], ['#e8d8b0', '#807050'], ['#2a4a8a', '#102040']];
      for (let i = 0; i < 6; i++) {
        const ux = w * (0.12 + i * 0.15), uy = h * (0.3 + (i % 3) * 0.12);
        const rad = 70 + (i % 3) * 20;
        // string
        g.strokeStyle = 'rgba(200,180,140,0.3)'; g.lineWidth = 1;
        g.beginPath(); g.moveTo(ux, 0); g.lineTo(ux, uy - rad * 0.5); g.stroke();
        // warm backlight through paper
        glow(g, ux, uy, rad * 1.6, '255,180,100', 0.3);
        // canopy seen from below-side
        const [top, bot] = cols[i];
        const cg = g.createRadialGradient(ux, uy - rad * 0.2, 4, ux, uy, rad);
        cg.addColorStop(0, top); cg.addColorStop(1, bot);
        g.fillStyle = cg;
        g.beginPath();
        g.moveTo(ux - rad, uy);
        g.quadraticCurveTo(ux, uy - rad * 0.9, ux + rad, uy);
        // scalloped bottom edge
        for (let s = 6; s >= 0; s--) {
          const sx = ux - rad + (s / 6) * rad * 2;
          g.quadraticCurveTo(sx + rad / 12, uy + rad * 0.12, sx, uy);
        }
        g.closePath(); g.fill();
        // ribs
        g.strokeStyle = 'rgba(0,0,0,0.4)'; g.lineWidth = 1.5;
        for (let s = 0; s <= 8; s++) {
          const a = Math.PI + (s / 8) * Math.PI;
          g.beginPath(); g.moveTo(ux, uy - rad * 0.5); g.lineTo(ux + Math.cos(a) * rad, uy + Math.sin(a) * rad * 0.1); g.stroke();
        }
        // rim light
        g.strokeStyle = 'rgba(255,220,160,0.4)'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(ux - rad, uy); g.quadraticCurveTo(ux, uy - rad * 0.9, ux + rad, uy); g.stroke();
      }
      backlight(g, w, h, [{ x: w * 0.5, y: h * 0.35, r: w * 0.5, c: '255,170,90', a: 0.2 }], 0.65);
      dust(g, w, h, r, 60);
      grain(g, w, h, r, 0.08);
    }
  },
  {
    name: 'in_kitchen', w: 1100, h: 520,
    draw(g, w, h, r) {
      g.fillStyle = '#0a0a0c'; g.fillRect(0, 0, w, h);
      // tiled back wall
      g.fillStyle = '#1a1c20'; g.fillRect(0, 0, w, h);
      g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 1;
      for (let y = 0; y < h; y += 26) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
      for (let x = 0; x < w; x += 26) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
      g.fillStyle = 'rgba(255,255,255,0.04)';
      for (let y = 0; y < h; y += 26) for (let x = 0; x < w; x += 26) if (r.chance(0.3)) g.fillRect(x + 1, y + 1, 24, 2);
      // extractor hood
      g.fillStyle = '#3a3e44';
      g.beginPath(); g.moveTo(w * 0.2, 0); g.lineTo(w * 0.8, 0); g.lineTo(w * 0.72, h * 0.18); g.lineTo(w * 0.28, h * 0.18); g.closePath(); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.1)'; g.fillRect(w * 0.28, h * 0.16, w * 0.44, 4);
      // two warm lamps under the hood
      for (const lx of [0.38, 0.62]) {
        bulb(g, w * lx, h * 0.2, 14, '255,210,140', 1);
        glow(g, w * lx, h * 0.2, 160, '255,180,100', 0.3);
      }
      // stainless shelves
      for (let s = 0; s < 3; s++) {
        const sy = h * 0.34 + s * 90;
        g.fillStyle = '#4a4e54'; g.fillRect(w * 0.08, sy, w * 0.84, 8);
        g.fillStyle = 'rgba(255,255,255,0.2)'; g.fillRect(w * 0.08, sy, w * 0.84, 2);
        g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(w * 0.08, sy + 8, w * 0.84, 3);
        // stacked bowls
        let bx = w * 0.12;
        while (bx < w * 0.5) {
          const bw = r.range(30, 44);
          for (let b = 0; b < 4; b++) {
            g.fillStyle = b % 2 ? '#d8d0c0' : '#c0b8a8';
            g.beginPath(); g.ellipse(bx, sy - 6 - b * 7, bw / 2, 6, 0, 0, TAU); g.fill();
            g.fillStyle = 'rgba(0,0,0,0.2)'; g.beginPath(); g.ellipse(bx, sy - 4 - b * 7, bw / 2, 3, 0, 0, TAU); g.fill();
          }
          bx += bw + r.range(8, 20);
        }
        // pots and containers
        for (let p = 0; p < 3; p++) {
          const px = w * 0.56 + p * 110;
          g.fillStyle = '#5a5e64'; rr(g, px, sy - 40, 70, 40, 4); g.fill();
          g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(px + 4, sy - 36, 6, 32);
          g.fillStyle = '#2a2e34'; g.fillRect(px - 4, sy - 44, 78, 6);
        }
      }
      // ladles hanging on a rail
      g.strokeStyle = '#3a3e44'; g.lineWidth = 4;
      g.beginPath(); g.moveTo(w * 0.1, h * 0.24); g.lineTo(w * 0.9, h * 0.24); g.stroke();
      for (let i = 0; i < 6; i++) {
        const lx = w * 0.16 + i * w * 0.13;
        g.strokeStyle = '#6a6e74'; g.lineWidth = 3;
        g.beginPath(); g.moveTo(lx, h * 0.24); g.lineTo(lx, h * 0.32); g.stroke();
        g.fillStyle = '#7a7e84'; g.beginPath(); g.ellipse(lx, h * 0.34, 12, 16, 0, 0, TAU); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.3)'; g.beginPath(); g.ellipse(lx - 3, h * 0.33, 4, 8, 0, 0, TAU); g.fill();
      }
      // hanging towels
      for (const [tx, col] of [[0.82, '#c8c0b0'], [0.88, '#a8b0b8']]) {
        g.fillStyle = col; g.fillRect(w * tx, h * 0.24, 40, 90);
        g.fillStyle = 'rgba(0,0,0,0.15)';
        for (let f = 0; f < 4; f++) g.fillRect(w * tx + f * 10, h * 0.24, 3, 90);
        g.fillStyle = 'rgba(255,255,255,0.2)'; g.fillRect(w * tx, h * 0.24, 40, 3);
      }
      // small radio on a shelf
      g.fillStyle = '#2a2e34'; rr(g, w * 0.7, h * 0.62, 90, 50, 4); g.fill();
      g.fillStyle = '#1a1e24'; g.fillRect(w * 0.71, h * 0.63, 50, 30);
      g.strokeStyle = 'rgba(255,255,255,0.2)'; g.lineWidth = 1;
      for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo(w * 0.715, h * 0.64 + i * 5); g.lineTo(w * 0.755, h * 0.64 + i * 5); g.stroke(); }
      g.fillStyle = '#8a6a30'; g.beginPath(); g.arc(w * 0.77, h * 0.66, 5, 0, TAU); g.fill();
      g.fillStyle = '#30ff30'; g.fillRect(w * 0.76, h * 0.68, 4, 4);
      // counter foreground
      g.fillStyle = '#3a3e44'; g.fillRect(0, h * 0.82, w, h * 0.18);
      const cg = g.createLinearGradient(0, h * 0.82, 0, h * 0.88);
      cg.addColorStop(0, 'rgba(255,220,160,0.25)'); cg.addColorStop(1, 'rgba(255,220,160,0)');
      g.fillStyle = cg; g.fillRect(0, h * 0.82, w, h * 0.06);
      // steam wisps
      g.save(); g.globalCompositeOperation = 'lighter';
      blur(g, 12, () => {
        g.fillStyle = 'rgba(255,240,220,0.06)';
        for (let i = 0; i < 4; i++) {
          g.beginPath(); g.ellipse(w * (0.3 + i * 0.12), h * 0.6 - i * 20, 30, 60, 0.2, 0, TAU); g.fill();
        }
      });
      g.restore();
      backlight(g, w, h, [{ x: w * 0.5, y: h * 0.25, r: w * 0.45, c: '255,180,100', a: 0.25 }], 0.6);
      grain(g, w, h, r, 0.08);
    }
  },

  // ---------------------------------------------------------------- LED billboards
  {
    name: 'bb_city', w: 1000, h: 560,
    draw(g, w, h, r) {
      const bg = g.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#05060c'); bg.addColorStop(0.7, '#0a0a18'); bg.addColorStop(1, '#120a14');
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      // sun
      const sx = w * 0.74, sy = h * 0.54, sr = 140;
      glow(g, sx, sy, sr * 2.2, '255,80,120', 0.4);
      const sg = g.createLinearGradient(0, sy - sr, 0, sy + sr);
      sg.addColorStop(0, '#ffd0a0'); sg.addColorStop(0.5, '#ff5070'); sg.addColorStop(1, '#802060');
      g.fillStyle = sg; g.beginPath(); g.arc(sx, sy, sr, 0, TAU); g.fill();
      // skyline silhouettes
      g.fillStyle = '#080810';
      let x = 0;
      while (x < w) {
        const bw = r.range(40, 110), bh = r.range(80, 260);
        g.fillRect(x, h * 0.78 - bh, bw, bh);
        // lit windows
        for (let wy = h * 0.78 - bh + 8; wy < h * 0.78 - 8; wy += 12) {
          for (let wx = x + 6; wx < x + bw - 6; wx += 10) {
            if (r.chance(0.3)) {
              g.fillStyle = r.pick(['rgba(255,220,150,0.7)', 'rgba(150,220,255,0.6)', 'rgba(255,150,200,0.5)']);
              g.fillRect(wx, wy, 4, 5);
            }
          }
        }
        g.fillStyle = '#080810';
        x += bw + r.range(4, 16);
      }
      // horizon glow
      glow(g, w * 0.5, h * 0.78, w * 0.5, '255,60,120', 0.25);
      // title
      title(g, '眠らない街', w * 0.30, h * 0.22, w * 0.44, 110, '#27d7ff', '#eaffff');
      put(g, 'SLEEPLESS CITY', w * 0.30, h * 0.34, w * 0.4, 30, FAM.sans, 400, 'rgba(180,230,255,0.7)');
      led(g, w, h, r, { pitch: 5, grid: 0.3 });
    }
  },
  {
    name: 'bb_koi', w: 1000, h: 560,
    draw(g, w, h, r) {
      const bg = g.createRadialGradient(w * 0.5, h * 0.5, 40, w * 0.5, h * 0.5, w * 0.62);
      bg.addColorStop(0, '#0d3a40'); bg.addColorStop(0.55, '#07222a'); bg.addColorStop(1, '#030c12');
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      // glowing teal ripples
      g.save(); g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 26; i++) {
        const cx = r() * w, cy = r() * h, rad = r.range(30, 190);
        g.strokeStyle = `rgba(60,220,220,${r.range(0.04, 0.14)})`;
        g.lineWidth = r.range(1, 3);
        g.beginPath(); g.ellipse(cx, cy, rad, rad * r.range(0.25, 0.5), r.range(-0.3, 0.3), 0, TAU); g.stroke();
      }
      for (let i = 0; i < 40; i++) {
        const x = r() * w, y = r() * h;
        g.fillStyle = `rgba(120,255,240,${r.range(0.05, 0.2)})`;
        g.fillRect(x, y, r.range(1, 3), r.range(1, 3));
      }
      g.restore();

      // two koi circling each other, yin and yang
      const L = w * 0.45, bend = 2.2, Ra = L / bend;
      koiTop(g, w * 0.5 + Ra, h * 0.5, -Math.PI / 2, L, r, { bend, phase: 0.0, patches: 8 });
      koiTop(g, w * 0.5 - Ra, h * 0.5, Math.PI / 2, L, r, { bend, phase: 2.1, patches: 7 });

      // current ring around the pair
      g.save(); g.globalCompositeOperation = 'lighter';
      g.strokeStyle = 'rgba(90,240,230,0.10)'; g.lineWidth = 2;
      g.beginPath(); g.ellipse(w * 0.5, h * 0.5, w * 0.40, h * 0.34, 0, 0, TAU); g.stroke();
      g.restore();

      put(g, '月見運河', w * 0.5, h * 0.90, w * 0.4, 40, FAM.serif, 900, 'rgba(200,240,255,0.85)');
      glow(g, w * 0.5, h * 0.90, 200, '80,200,255', 0.12);
      led(g, w, h, r, { pitch: 5, grid: 0.3 });
    }
  },
  {
    name: 'bb_future', w: 1000, h: 560,
    draw(g, w, h, r) {
      const bg = g.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, '#300a30'); bg.addColorStop(0.5, '#1a0a2a'); bg.addColorStop(1, '#0a2a3a');
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      // rain
      g.save(); g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 220; i++) {
        const x = r() * w, y = r() * h, l = r.range(20, 70);
        g.strokeStyle = `rgba(150,220,255,${r.range(0.04, 0.16)})`;
        g.lineWidth = 1;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x - l * 0.2, y + l); g.stroke();
      }
      g.restore();
      // wet ground
      const gy = h * 0.80;
      const gg = g.createLinearGradient(0, gy, 0, h);
      gg.addColorStop(0, 'rgba(30,16,44,0.9)'); gg.addColorStop(1, 'rgba(6,4,14,1)');
      g.fillStyle = gg; g.fillRect(0, gy, w, h - gy);
      g.save(); g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 26; i++) {
        const x = r() * w, y = gy + r() * (h - gy);
        g.fillStyle = r.pick(['rgba(255,46,126,0.10)', 'rgba(39,215,255,0.10)', 'rgba(160,90,255,0.08)']);
        g.fillRect(x, y, r.range(30, 160), 1.5);
      }
      g.restore();

      // ---- figure: woman from behind, right third, round umbrella on her shoulder
      const cx = w * 0.72, feet = h * 0.86, H = h * 0.47;
      const top = feet - H, hy = top + 15, shY = top + 46, hemY = feet - H * 0.17;
      const ucx = cx + 30, ucy = shY - 26;
      // canopy, behind her
      g.save();
      g.translate(ucx, ucy); g.rotate(-0.16);
      const ug = g.createRadialGradient(0, 0, 6, 0, 0, 88);
      ug.addColorStop(0, '#2a1a3a'); ug.addColorStop(0.7, '#160e26'); ug.addColorStop(1, '#0a0614');
      g.fillStyle = ug;
      g.beginPath(); g.ellipse(0, 0, 88, 76, 0, 0, TAU); g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 1.4;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU;
        g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a) * 88, Math.sin(a) * 76); g.stroke();
      }
      g.strokeStyle = 'rgba(120,80,160,0.5)'; g.lineWidth = 2;
      g.beginPath(); g.ellipse(0, 0, 88, 76, 0, 0, TAU); g.stroke();
      g.fillStyle = '#0a0614'; g.beginPath(); g.arc(0, 0, 5, 0, TAU); g.fill();
      g.restore();
      // shaft down to her right hand
      g.strokeStyle = '#0a0610'; g.lineWidth = 4;
      g.beginPath(); g.moveTo(ucx, ucy); g.lineTo(cx + 30, shY + 96); g.stroke();
      // silhouette
      g.fillStyle = '#050308';
      g.beginPath(); g.ellipse(cx, hy, 15, 17, 0, 0, TAU); g.fill();
      g.beginPath(); g.arc(cx, hy - 15, 6, 0, TAU); g.fill();
      g.fillRect(cx - 5, hy + 12, 10, 12);
      g.beginPath();
      g.moveTo(cx - 24, shY);
      g.quadraticCurveTo(cx - 35, shY + 62, cx - 30, hemY);
      g.lineTo(cx + 30, hemY);
      g.quadraticCurveTo(cx + 35, shY + 62, cx + 24, shY);
      g.quadraticCurveTo(cx, shY - 15, cx - 24, shY);
      g.closePath(); g.fill();
      g.beginPath(); g.moveTo(cx - 24, shY + 2); g.quadraticCurveTo(cx - 33, shY + 50, cx - 30, shY + 96);
      g.lineTo(cx - 22, shY + 96); g.quadraticCurveTo(cx - 25, shY + 50, cx - 17, shY + 6); g.closePath(); g.fill();
      g.beginPath(); g.moveTo(cx + 24, shY + 2); g.quadraticCurveTo(cx + 33, shY + 50, cx + 30, shY + 96);
      g.lineTo(cx + 22, shY + 96); g.quadraticCurveTo(cx + 25, shY + 50, cx + 17, shY + 6); g.closePath(); g.fill();
      g.fillRect(cx - 14, hemY, 9, feet - hemY);
      g.fillRect(cx + 5, hemY, 9, feet - hemY);
      // rim light: magenta left, cyan right
      rim(g, [[cx - 15, hy - 14], [cx - 17, hy + 6], [cx - 24, shY], [cx - 30, shY + 50], [cx - 30, hemY], [cx - 14, hemY], [cx - 14, feet]], 'rgba(255,46,126,0.85)', 2.4, 12);
      rim(g, [[cx + 15, hy - 14], [cx + 17, hy + 6], [cx + 24, shY], [cx + 30, shY + 50], [cx + 30, hemY], [cx + 14, hemY], [cx + 14, feet]], 'rgba(39,215,255,0.8)', 2.4, 12);
      rim(g, [[ucx - 86, ucy - 6], [ucx - 60, ucy - 62], [ucx - 10, ucy - 76]], 'rgba(255,46,126,0.7)', 2.6, 14);
      rim(g, [[ucx + 86, ucy + 6], [ucx + 60, ucy + 62], [ucx + 10, ucy + 76]], 'rgba(39,215,255,0.7)', 2.6, 14);
      // wet ground reflection
      g.save(); g.globalCompositeOperation = 'lighter';
      blur(g, 9, () => {
        g.fillStyle = 'rgba(255,46,126,0.20)'; g.fillRect(cx - 34, feet, 9, 96);
        g.fillStyle = 'rgba(39,215,255,0.20)'; g.fillRect(cx + 25, feet, 9, 96);
        g.fillStyle = 'rgba(20,10,30,0.55)';
        g.beginPath(); g.ellipse(cx, feet + 4, 44, 10, 0, 0, TAU); g.fill();
        g.fillStyle = 'rgba(160,90,255,0.10)';
        g.beginPath(); g.ellipse(ucx, feet + 30, 70, 16, 0, 0, TAU); g.fill();
      });
      g.restore();

      // ---- title, left, two lines, well clear of the figure
      title(g, '未来は', w * 0.08, h * 0.30, w * 0.40, 104, '#ff2e7e', '#ffeaff', 'left');
      title(g, '雨の中', w * 0.08, h * 0.46, w * 0.40, 104, '#27d7ff', '#eaffff', 'left');
      put(g, 'MIDNIGHT RAIN', w * 0.08, h * 0.58, w * 0.36, 22, FAM.sans, 400, 'rgba(200,220,255,0.55)', 'left');
      led(g, w, h, r, { pitch: 5, grid: 0.3 });
    }
  },
  {
    name: 'bb_drink', w: 460, h: 1000,
    draw(g, w, h, r) {
      const bg = g.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#0a2a4a'); bg.addColorStop(0.5, '#0a3a5a'); bg.addColorStop(1, '#061a30');
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      glow(g, w * 0.5, h * 0.5, w * 0.7, '80,200,255', 0.3);
      // bottle
      const bx = w * 0.5, by = h * 0.62, bw = 150, bh = 420;
      // glass body
      g.fillStyle = 'rgba(180,230,255,0.15)';
      rr(g, bx - bw / 2, by - bh * 0.6, bw, bh * 0.6, 20); g.fill();
      // neck
      g.fillStyle = 'rgba(180,230,255,0.15)';
      g.beginPath();
      g.moveTo(bx - bw * 0.2, by - bh * 0.6); g.lineTo(bx - bw * 0.12, by - bh * 0.85);
      g.lineTo(bx + bw * 0.12, by - bh * 0.85); g.lineTo(bx + bw * 0.2, by - bh * 0.6); g.closePath(); g.fill();
      // liquid
      const lg = g.createLinearGradient(0, by - bh * 0.55, 0, by);
      lg.addColorStop(0, 'rgba(120,220,255,0.7)'); lg.addColorStop(1, 'rgba(40,140,220,0.8)');
      g.fillStyle = lg;
      rr(g, bx - bw * 0.44, by - bh * 0.55, bw * 0.88, bh * 0.55, 14); g.fill();
      // bubbles
      g.save(); g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 60; i++) {
        const bxx = bx - bw * 0.38 + r() * bw * 0.76, byy = by - r() * bh * 0.5, br = r.range(2, 7);
        g.fillStyle = `rgba(220,245,255,${r.range(0.2, 0.6)})`;
        g.beginPath(); g.arc(bxx, byy, br, 0, TAU); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.6)'; g.beginPath(); g.arc(bxx - br * 0.3, byy - br * 0.3, br * 0.3, 0, TAU); g.fill();
      }
      g.restore();
      // glass highlights
      g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(bx - bw * 0.36, by - bh * 0.56, 8, bh * 0.5);
      g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(bx + bw * 0.28, by - bh * 0.5, 4, bh * 0.4);
      // cap
      g.fillStyle = '#c0c8d0'; g.fillRect(bx - bw * 0.14, by - bh * 0.9, bw * 0.28, 24);
      g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(bx - bw * 0.14, by - bh * 0.9 + 20, bw * 0.28, 4);
      // condensation
      for (let i = 0; i < 80; i++) {
        const dx = bx - bw * 0.45 + r() * bw * 0.9, dy = by - bh * 0.55 + r() * bh * 0.55, dr = r.range(1, 3);
        g.fillStyle = `rgba(220,240,255,${r.range(0.1, 0.3)})`;
        g.beginPath(); g.arc(dx, dy, dr, 0, TAU); g.fill();
      }
      // label
      g.fillStyle = 'rgba(240,250,255,0.9)'; rr(g, bx - bw * 0.4, by - bh * 0.4, bw * 0.8, 90, 6); g.fill();
      put(g, '霧島', bx, by - bh * 0.4 + 30, bw * 0.7, 34, FAM.serif, 900, '#0a3a5a');
      put(g, 'サイダー', bx, by - bh * 0.4 + 66, bw * 0.7, 24, FAM.sans, 400, '#0a3a5a');
      // title
      glowText(g, '霧島サイダー', w * 0.5, h * 0.1, w * 0.85, 64, FAM.gothic, 900, '#80e0ff', 22, '#eaffff');
      put(g, 'KIRISHIMA CIDER', w * 0.5, h * 0.16, w * 0.8, 22, FAM.sans, 400, 'rgba(180,230,255,0.7)');
      led(g, w, h, r, { pitch: 5, grid: 0.3 });
    }
  },
  {
    name: 'bb_travel', w: 460, h: 1000,
    draw(g, w, h, r) {
      const bg = g.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#1a0a3a'); bg.addColorStop(0.5, '#2a1050'); bg.addColorStop(1, '#3a1a20');
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      // stars
      g.save(); g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 120; i++) {
        g.fillStyle = `rgba(255,255,255,${r.range(0.1, 0.6)})`;
        g.fillRect(r() * w, r() * h * 0.7, 1.5, 1.5);
      }
      g.restore();
      // planet: one smooth sphere, ring behind then in front
      const px = w * 0.5, py = h * 0.55, pr = 150;
      const rot = -0.30, rrx = pr * 1.45, rry = pr * 0.36;
      glow(g, px, py, pr * 2.1, '255,140,60', 0.28);
      const ringArc = (a0, a1, col, wdt, bl) => {
        g.save();
        g.translate(px, py); g.rotate(rot);
        g.strokeStyle = col; g.lineWidth = wdt;
        g.shadowColor = col; g.shadowBlur = bl;
        g.beginPath(); g.ellipse(0, 0, rrx, rry, 0, a0, a1); g.stroke();
        g.restore();
      };
      // ring behind the planet (upper half of the tilted ellipse)
      ringArc(Math.PI, TAU, 'rgba(255,200,150,0.45)', 7, 10);
      ringArc(Math.PI, TAU, 'rgba(200,150,255,0.30)', 3, 8);
      ringArc(Math.PI * 1.06, TAU - Math.PI * 0.06, 'rgba(20,10,40,0.55)', 4, 0);
      // sphere
      const pg = g.createRadialGradient(px - pr * 0.38, py - pr * 0.38, pr * 0.05, px, py, pr);
      pg.addColorStop(0, '#ffe6c0'); pg.addColorStop(0.35, '#ffb060');
      pg.addColorStop(0.68, '#e0604a'); pg.addColorStop(0.88, '#7a2a5a'); pg.addColorStop(1, '#2a1040');
      g.fillStyle = pg; g.beginPath(); g.arc(px, py, pr, 0, TAU); g.fill();
      // soft terminator and bands, clipped to the disc
      g.save();
      g.beginPath(); g.arc(px, py, pr, 0, TAU); g.clip();
      const tg = g.createLinearGradient(px - pr * 0.5, py - pr * 0.5, px + pr * 0.85, py + pr * 0.85);
      tg.addColorStop(0, 'rgba(20,8,40,0)');
      tg.addColorStop(0.55, 'rgba(20,8,40,0.10)');
      tg.addColorStop(0.82, 'rgba(12,4,26,0.55)');
      tg.addColorStop(1, 'rgba(6,2,16,0.95)');
      g.fillStyle = tg; g.fillRect(px - pr, py - pr, pr * 2, pr * 2);
      g.globalAlpha = 0.16;
      for (let i = 0; i < 7; i++) {
        const by = py - pr * 0.8 + i * pr * 0.24;
        g.fillStyle = i % 2 ? '#ffd0a0' : '#8a3060';
        g.beginPath(); g.ellipse(px, by, pr * 1.05, pr * 0.07, 0, 0, TAU); g.fill();
      }
      g.globalAlpha = 1;
      g.restore();
      // limb glow
      g.save(); g.globalCompositeOperation = 'lighter';
      g.strokeStyle = 'rgba(255,180,110,0.35)'; g.lineWidth = 2;
      g.shadowColor = 'rgba(255,150,90,0.8)'; g.shadowBlur = 18;
      g.beginPath(); g.arc(px, py, pr, 0, TAU); g.stroke();
      g.restore();
      // ring in front (lower half)
      ringArc(0, Math.PI, 'rgba(255,210,160,0.55)', 7, 10);
      ringArc(0, Math.PI, 'rgba(210,160,255,0.35)', 3, 8);
      ringArc(Math.PI * 0.06, Math.PI * 0.94, 'rgba(20,10,40,0.5)', 4, 0);
      // orbital elevator
      g.strokeStyle = 'rgba(255,220,180,0.6)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(px, py - pr); g.lineTo(px, py - pr - 260); g.stroke();
      g.fillStyle = '#ffe0c0'; g.beginPath(); g.arc(px, py - pr - 260, 8, 0, TAU); g.fill();
      glow(g, px, py - pr - 260, 40, '255,200,150', 0.5);
      for (let i = 0; i < 3; i++) {
        g.fillStyle = 'rgba(255,240,220,0.8)';
        g.fillRect(px - 3, py - pr - 60 - i * 70, 6, 12);
      }
      // title
      glowText(g, '電脳旅行社', w * 0.5, h * 0.1, w * 0.85, 56, FAM.gothic, 900, '#c080ff', 22, '#f0eaff');
      put(g, 'CYBER TRAVEL', w * 0.5, h * 0.16, w * 0.8, 22, FAM.sans, 400, 'rgba(220,180,255,0.7)');
      led(g, w, h, r, { pitch: 5, grid: 0.3 });
    }
  },
  {
    name: 'bb_sake', w: 460, h: 1000,
    draw(g, w, h, r) {
      const bg = g.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#0a0a2a'); bg.addColorStop(0.5, '#101040'); bg.addColorStop(1, '#1a1030');
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      // stars
      g.save(); g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 80; i++) {
        g.fillStyle = `rgba(255,255,255,${r.range(0.1, 0.5)})`;
        g.fillRect(r() * w, r() * h * 0.6, 1.5, 1.5);
      }
      g.restore();
      // moon
      const mx = w * 0.5, my = h * 0.3, mr = 130;
      glow(g, mx, my, mr * 2.2, '255,220,150', 0.35);
      const mg = g.createRadialGradient(mx - mr * 0.3, my - mr * 0.3, 10, mx, my, mr);
      mg.addColorStop(0, '#fff8e0'); mg.addColorStop(0.7, '#ffe8b0'); mg.addColorStop(1, '#c0a060');
      g.fillStyle = mg; g.beginPath(); g.arc(mx, my, mr, 0, TAU); g.fill();
      // craters
      g.fillStyle = 'rgba(180,150,100,0.2)';
      for (let i = 0; i < 8; i++) {
        g.beginPath(); g.arc(mx + r.range(-mr * 0.6, mr * 0.6), my + r.range(-mr * 0.6, mr * 0.6), r.range(6, 18), 0, TAU); g.fill();
      }
      // sake cup
      const cx = w * 0.5, cy = h * 0.80, cw = 120, chh = 70;
      glow(g, cx, cy, 120, '255,200,100', 0.25);
      g.fillStyle = '#e8e0d0';
      g.beginPath(); g.moveTo(cx - cw / 2, cy - chh); g.lineTo(cx - cw * 0.4, cy); g.lineTo(cx + cw * 0.4, cy); g.lineTo(cx + cw / 2, cy - chh); g.closePath(); g.fill();
      g.fillStyle = 'rgba(0,0,0,0.15)'; g.fillRect(cx - cw * 0.4, cy - 6, cw * 0.8, 6);
      // sake surface
      g.fillStyle = 'rgba(255,250,230,0.9)'; g.beginPath(); g.ellipse(cx, cy - chh, cw / 2, 10, 0, 0, TAU); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.6)'; g.beginPath(); g.ellipse(cx - 20, cy - chh - 2, 20, 4, 0, 0, TAU); g.fill();
      // gold rim
      g.strokeStyle = '#d0a040'; g.lineWidth = 3;
      g.beginPath(); g.ellipse(cx, cy - chh, cw / 2, 10, 0, 0, TAU); g.stroke();
      // small kanji on cup
      put(g, '月光', cx, cy - chh * 0.4, cw * 0.7, 28, FAM.serif, 900, '#8a6a30');
      // title vertical
      const ts = vfit(g, '月光酒造', h * 0.5, 70);
      vtext(g, '月光酒造', w * 0.82, h * 0.12, ts, FAM.serif, 900, '#e8c870', 1.15, '#ffd070', 18);
      put(g, 'MOONLIGHT BREW', w * 0.3, h * 0.9, w * 0.5, 20, FAM.sans, 400, 'rgba(220,200,150,0.6)');
      led(g, w, h, r, { pitch: 5, grid: 0.3 });
    }
  },
  {
    name: 'bb_eye', w: 700, h: 700,
    draw(g, w, h, r) {
      g.fillStyle = '#04060a'; g.fillRect(0, 0, w, h);
      const cx = w * 0.5, cy = h * 0.5;
      // sclera
      const sg = g.createRadialGradient(cx, cy, 50, cx, cy, 300);
      sg.addColorStop(0, '#1a2028'); sg.addColorStop(1, '#080a10');
      g.fillStyle = sg;
      g.beginPath(); g.ellipse(cx, cy, 300, 180, 0, 0, TAU); g.fill();
      // veins
      g.strokeStyle = 'rgba(200,60,60,0.15)'; g.lineWidth = 1;
      for (let i = 0; i < 20; i++) {
        const a = r() * TAU;
        g.beginPath(); g.moveTo(cx + Math.cos(a) * 120, cy + Math.sin(a) * 70);
        g.quadraticCurveTo(cx + Math.cos(a) * 200, cy + Math.sin(a) * 120, cx + Math.cos(a) * 280, cy + Math.sin(a) * 160); g.stroke();
      }
      // iris
      const ir = 130;
      glow(g, cx, cy, ir * 2, '39,215,255', 0.4);
      const ig = g.createRadialGradient(cx, cy, 20, cx, cy, ir);
      ig.addColorStop(0, '#0a3a4a'); ig.addColorStop(0.6, '#27d7ff'); ig.addColorStop(1, '#0a5a7a');
      g.fillStyle = ig; g.beginPath(); g.arc(cx, cy, ir, 0, TAU); g.fill();
      // iris fibres
      g.save(); g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 120; i++) {
        const a = (i / 120) * TAU + r.range(-0.02, 0.02);
        g.strokeStyle = `rgba(150,240,255,${r.range(0.1, 0.4)})`;
        g.lineWidth = r.range(0.5, 1.5);
        g.beginPath(); g.moveTo(cx + Math.cos(a) * 30, cy + Math.sin(a) * 30);
        g.lineTo(cx + Math.cos(a) * ir * r.range(0.8, 1), cy + Math.sin(a) * ir * r.range(0.8, 1)); g.stroke();
      }
      g.restore();
      // city lights reflected in the iris
      g.save(); g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 40; i++) {
        const a = r() * TAU, d = r.range(40, ir * 0.9);
        const lx = cx + Math.cos(a) * d, ly = cy + Math.sin(a) * d;
        g.fillStyle = r.pick(['rgba(255,220,150,0.8)', 'rgba(255,46,126,0.7)', 'rgba(39,215,255,0.8)', 'rgba(255,255,255,0.6)']);
        g.fillRect(lx, ly, r.range(2, 5), r.range(2, 5));
      }
      g.restore();
      // pupil
      g.fillStyle = '#02040a'; g.beginPath(); g.arc(cx, cy, 42, 0, TAU); g.fill();
      // specular highlight
      g.fillStyle = 'rgba(255,255,255,0.8)'; g.beginPath(); g.ellipse(cx - 30, cy - 30, 16, 10, -0.5, 0, TAU); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.3)'; g.beginPath(); g.ellipse(cx + 20, cy + 25, 8, 5, 0.5, 0, TAU); g.fill();
      // eyelids
      g.fillStyle = '#05070c';
      g.beginPath(); g.moveTo(0, 0); g.lineTo(w, 0); g.lineTo(w, cy - 160); g.quadraticCurveTo(cx, cy - 220, 0, cy - 160); g.closePath(); g.fill();
      g.beginPath(); g.moveTo(0, h); g.lineTo(w, h); g.lineTo(w, cy + 160); g.quadraticCurveTo(cx, cy + 220, 0, cy + 160); g.closePath(); g.fill();
      // lash line
      g.strokeStyle = 'rgba(20,25,35,0.9)'; g.lineWidth = 6;
      g.beginPath(); g.moveTo(0, cy - 160); g.quadraticCurveTo(cx, cy - 220, w, cy - 160); g.stroke();
      g.beginPath(); g.moveTo(0, cy + 160); g.quadraticCurveTo(cx, cy + 220, w, cy + 160); g.stroke();
      led(g, w, h, r, { pitch: 5, grid: 0.3 });
    }
  },
  {
    name: 'bb_wave', w: 1000, h: 400,
    draw(g, w, h, r) {
      const bg = g.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, '#05060c'); bg.addColorStop(1, '#0a0a18');
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      // flowing wave lines
      const palette = ['#27d7ff', '#ff2e7e', '#8040ff', '#ffb066', '#40ffc0'];
      g.save(); g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 40; i++) {
        const base = h * 0.5 + (i - 20) * 6;
        const amp = 30 + r() * 50, freq = 0.005 + r() * 0.01, ph = r() * TAU;
        const col = palette[i % palette.length];
        g.strokeStyle = col; g.lineWidth = r.range(1, 3);
        g.shadowColor = col; g.shadowBlur = 8;
        g.globalAlpha = r.range(0.3, 0.8);
        g.beginPath();
        for (let x = 0; x <= w; x += 8) {
          const y = base + Math.sin(x * freq + ph) * amp + Math.sin(x * freq * 2.3 + ph * 1.7) * amp * 0.3;
          if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.stroke();
      }
      g.restore();
      put(g, '静かな夜を', w * 0.5, h * 0.5, w * 0.6, 72, FAM.serif, 900, 'rgba(240,250,255,0.9)');
      glow(g, w * 0.5, h * 0.5, 250, '150,220,255', 0.15);
      led(g, w, h, r, { pitch: 5, grid: 0.3 });
    }
  },
  {
    name: 'led_ticker', w: 1800, h: 96,
    draw(g, w, h, r) {
      g.fillStyle = '#0a0704'; g.fillRect(0, 0, w, h);
      const txt = '深夜零時　雨　気温九度　運河水位正常　終電は出ました　お気をつけてお帰りください　';
      const pad = 20;
      let px = 58;
      g.font = fnt(px, FAM.dot, 400);
      const tw = g.measureText(txt).width;
      if (tw > w - pad * 2) px = Math.max(12, Math.floor(px * (w - pad * 2) / tw));
      // one pass only, left to right, sized so the whole sentence fits
      g.save();
      g.font = fnt(px, FAM.dot, 400);
      g.textAlign = 'left'; g.textBaseline = 'middle';
      g.shadowColor = '#ffb066'; g.shadowBlur = px * 0.22;
      g.fillStyle = '#ffb066';
      g.fillText(txt, pad, h * 0.5);
      g.restore();
      // bezel and screws
      g.strokeStyle = 'rgba(0,0,0,0.8)'; g.lineWidth = 4; g.strokeRect(2, 2, w - 4, h - 4);
      for (const sx of [12, w - 12]) screw(g, sx, h / 2, 4, '#2a2018');
      led(g, w, h, r, { pitch: 3, grid: 0.22 });
    }
  },
  {
    name: 'led_clock', w: 420, h: 160,
    draw(g, w, h, r) {
      g.fillStyle = '#040806'; g.fillRect(0, 0, w, h);
      glow(g, w * 0.5, h * 0.5, w * 0.4, '60,255,140', 0.2);
      g.save();
      g.font = fnt(110, FAM.dot, 400);
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.shadowColor = '#39ff88'; g.shadowBlur = 18;
      g.fillStyle = '#39ff88'; g.fillText('00:07', w * 0.5, h * 0.52);
      g.shadowBlur = 6;
      g.fillStyle = 'rgba(220,255,235,0.7)'; g.fillText('00:07', w * 0.5, h * 0.52);
      g.restore();
      g.strokeStyle = 'rgba(0,0,0,0.8)'; g.lineWidth = 4; g.strokeRect(2, 2, w - 4, h - 4);
      led(g, w, h, r, { pitch: 4, grid: 0.28 });
    }
  },

  // ---------------------------------------------------------------- tower facades (tiling)
  {
    name: 'tw_office', w: 512, h: 512,
    draw(g, w, h, r) {
      g.fillStyle = '#05070c'; g.fillRect(0, 0, w, h);
      const n = 16, cell = w / n;
      const litCols = ['#ffd9a0', '#ffe9c8', '#cfe0ff', '#e8f0ff', '#fff2d0'];
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = i * cell, y = j * cell;
        // mullion
        g.fillStyle = '#0a0c12'; g.fillRect(x, y, cell, 2); g.fillRect(x, y, 2, cell);
        const wx = x + 6, wy = y + 6, ww = cell - 12, wh = cell - 12;
        if (r.chance(0.35)) {
          const col = r.pick(litCols);
          const a = r.range(0.5, 1);
          g.fillStyle = col; g.globalAlpha = a;
          g.fillRect(wx, wy, ww, wh);
          g.globalAlpha = 1;
          // blinds on some
          if (r.chance(0.3)) {
            g.fillStyle = 'rgba(0,0,0,0.5)';
            for (let b = 0; b < 4; b++) g.fillRect(wx, wy + b * wh / 4, ww, 2);
          }
          // interior hint
          if (r.chance(0.4)) { g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(wx + ww * 0.3, wy + wh * 0.4, ww * 0.4, wh * 0.5); }
        } else {
          g.fillStyle = '#080a10'; g.fillRect(wx, wy, ww, wh);
          g.fillStyle = 'rgba(150,180,220,0.06)'; g.fillRect(wx, wy, ww, 3);
        }
      }
      grain(g, w, h, r, 0.05);
    }
  },
  {
    name: 'tw_strip', w: 512, h: 512,
    draw(g, w, h, r) {
      g.fillStyle = '#05070c'; g.fillRect(0, 0, w, h);
      const rows = 8, rh = h / rows;
      for (let j = 0; j < rows; j++) {
        const y = j * rh;
        // spandrel
        g.fillStyle = '#0a0c12'; g.fillRect(0, y, w, rh * 0.35);
        // ribbon window
        const wy = y + rh * 0.35, wh = rh * 0.65;
        g.fillStyle = '#080a10'; g.fillRect(0, wy, w, wh);
        // cyan edge lines
        g.fillStyle = 'rgba(39,215,255,0.7)'; g.fillRect(0, wy, w, 2); g.fillRect(0, wy + wh - 2, w, 2);
        // lit segments
        const segs = 16, sw = w / segs;
        for (let i = 0; i < segs; i++) {
          if (r.chance(0.4)) {
            g.fillStyle = r.pick(['rgba(255,220,160,0.7)', 'rgba(200,230,255,0.6)', 'rgba(180,255,240,0.5)']);
            g.fillRect(i * sw + 2, wy + 4, sw - 4, wh - 8);
          }
          // mullion
          g.fillStyle = '#0a0c12'; g.fillRect(i * sw, wy, 2, wh);
        }
      }
      grain(g, w, h, r, 0.05);
    }
  },
  {
    name: 'tw_dense', w: 512, h: 512,
    draw(g, w, h, r) {
      g.fillStyle = '#070608'; g.fillRect(0, 0, w, h);
      const cols = 24, rows = 32, cw = w / cols, chh = h / rows;
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const x = i * cw, y = j * chh;
        g.fillStyle = '#0a080a'; g.fillRect(x, y, cw, 1); g.fillRect(x, y, 1, chh);
        const wx = x + 3, wy = y + 3, ww = cw - 6, wh = chh - 6;
        if (r.chance(0.25)) {
          g.fillStyle = r.pick(['rgba(255,200,130,0.8)', 'rgba(255,220,170,0.7)', 'rgba(255,180,110,0.6)']);
          g.fillRect(wx, wy, ww, wh);
          if (r.chance(0.3)) { g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(wx, wy + wh * 0.5, ww, wh * 0.5); }
        } else {
          g.fillStyle = '#0a0a0e'; g.fillRect(wx, wy, ww, wh);
        }
      }
      grain(g, w, h, r, 0.05);
    }
  },
  {
    name: 'tw_neon', w: 512, h: 512,
    draw(g, w, h, r) {
      g.fillStyle = '#06040a'; g.fillRect(0, 0, w, h);
      // dark panels
      const panels = 4, pw = w / panels;
      for (let i = 0; i < panels; i++) {
        g.fillStyle = i % 2 ? '#0a0810' : '#080610';
        g.fillRect(i * pw, 0, pw, h);
        g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(i * pw, 0, 2, h);
      }
      // horizontal seams
      for (let y = 0; y < h; y += 128) { g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(0, y, w, 2); }
      // vertical neon lines, wrapped for tiling
      const lines = [0, 128, 256, 384];
      for (const lx of lines) {
        for (const off of [-512, 0, 512]) {
          const x = lx + off;
          const col = (lx / 128) % 2 ? '255,46,126' : '140,60,255';
          glow(g, x, h / 2, 60, col, 0.3);
          g.fillStyle = rgba(col, 0.9); g.fillRect(x - 1.5, 0, 3, h);
          g.fillStyle = 'rgba(255,255,255,0.5)'; g.fillRect(x - 0.5, 0, 1, h);
        }
      }
      // sparse windows
      for (let i = 0; i < 30; i++) {
        const x = r() * w, y = r() * h, ww = r.range(8, 20), wh = r.range(10, 24);
        g.fillStyle = r.pick(['rgba(255,220,160,0.5)', 'rgba(200,230,255,0.4)', 'rgba(255,150,200,0.4)']);
        g.fillRect(x, y, ww, wh);
      }
      grain(g, w, h, r, 0.05);
    }
  }
];
