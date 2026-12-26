// Neon-tube and backlit-lightbox painters for the sign atlas.
// Canvas colours are sRGB; the atlas texture is tagged SRGBColorSpace.

const _hex = /^#?([0-9a-fA-F]{6})$/;
const PX = /(\d+(?:\.\d+)?)px/;

export function rgbOf(c) {
  if (Array.isArray(c)) return [c[0], c[1], c[2]];
  const m = _hex.exec(c);
  if (!m) return [255, 255, 255];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function css(c, a) {
  const v = rgbOf(c);
  return a === undefined || a >= 1
    ? `rgb(${v[0]},${v[1]},${v[2]})`
    : `rgba(${v[0]},${v[1]},${v[2]},${a})`;
}

export function mix(c1, c2, t) {
  const a = rgbOf(c1), b = rgbOf(c2);
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * t)},${Math.round(a[1] + (b[1] - a[1]) * t)},${Math.round(a[2] + (b[2] - a[2]) * t)})`;
}

export function fitText(g, text, maxW, font, floor = 6) {
  const m = PX.exec(font);
  let size = m ? parseFloat(m[1]) : 100;
  g.font = font;
  const w0 = g.measureText(text).width;
  if (w0 > maxW && w0 > 1e-3) {
    size = Math.max(floor, (size * maxW) / w0);
    g.font = font.replace(PX, size.toFixed(2) + 'px');
  }
  return g.measureText(text).width;
}

// five strokes back-to-front: wide faint halo, saturated glass, lighter glass, hot core
function tubeLayers(g, col, tw, glow, coreCol, paint) {
  const L = [
    { a: 0.10 * glow, lw: tw * 3.0, bl: tw * 9.0, c: col },
    { a: 0.20 * glow, lw: tw * 2.0, bl: tw * 4.5, c: col },
    { a: 0.80, lw: tw * 1.4, bl: tw * 2.2, c: col },
    { a: 0.92, lw: tw * 0.8, bl: tw * 1.1, c: mix(col, '#ffffff', 0.5) },
    { a: 0.97, lw: tw * 0.35, bl: tw * 0.55, c: coreCol || mix(col, '#ffffff', 0.88) },
  ];
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    g.save();
    g.globalAlpha = l.a;
    g.strokeStyle = l.c;
    g.lineWidth = l.lw;
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.shadowColor = l.c;
    g.shadowBlur = l.bl;
    paint();
    g.restore();
  }
}

function tubeGaps(g, pts, tw, n, r) {
  if (!Array.isArray(pts) || pts.length < 2 || !r) return;
  const segs = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    segs.push(d);
    total += d;
  }
  if (total < 1e-3) return;
  for (let k = 0; k < n; k++) {
    let t = r() * total;
    let i = 0;
    while (i < segs.length - 1 && t > segs[i]) { t -= segs[i]; i++; }
    const a = pts[i], b = pts[i + 1];
    const f = segs[i] > 1e-3 ? t / segs[i] : 0;
    const x = a[0] + (b[0] - a[0]) * f;
    const y = a[1] + (b[1] - a[1]) * f;
    const ang = r() * Math.PI * 2;
    g.save();
    g.strokeStyle = 'rgba(8,8,12,0.85)';
    g.lineWidth = tw * 0.5;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(ang) * tw * 2.6, y + Math.sin(ang) * tw * 2.6);
    g.stroke();
    g.fillStyle = 'rgba(0,0,0,0.9)';
    g.beginPath();
    g.arc(x, y, tw * 0.8, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(190,190,200,0.55)';
    g.beginPath();
    g.arc(x, y, tw * 0.28, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
}

export function neonPath(g, pts, col, tw, o = {}) {
  const glow = o.glow === undefined ? 1 : o.glow;
  let paint;
  if (pts instanceof Path2D) paint = () => g.stroke(pts);
  else if (typeof pts === 'function') paint = () => { pts(g); g.stroke(); };
  else paint = () => {
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    if (o.close) g.closePath();
    g.stroke();
  };
  if (o.clip) {
    g.save();
    g.clip(o.clip);
    tubeLayers(g, col, tw, glow, o.coreCol, paint);
    g.restore();
  } else {
    tubeLayers(g, col, tw, glow, o.coreCol, paint);
  }
  if (o.gaps) tubeGaps(g, pts, tw, o.gaps, o.r);
}

export function neonArc(g, cx, cy, r, a0, a1, col, tw, o = {}) {
  neonPath(g, (gg) => { gg.beginPath(); gg.arc(cx, cy, r, a0, a1); }, col, tw, o);
}

export function neonCircle(g, cx, cy, r, col, tw, o = {}) {
  neonPath(g, (gg) => { gg.beginPath(); gg.arc(cx, cy, r, 0, Math.PI * 2); }, col, tw, o);
}

export function neonRect(g, x, y, w, h, col, tw, o = {}) {
  const rad = o.radius || 0;
  neonPath(g, (gg) => {
    gg.beginPath();
    if (rad > 0) {
      gg.moveTo(x + rad, y);
      gg.lineTo(x + w - rad, y);
      gg.quadraticCurveTo(x + w, y, x + w, y + rad);
      gg.lineTo(x + w, y + h - rad);
      gg.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
      gg.lineTo(x + rad, y + h);
      gg.quadraticCurveTo(x, y + h, x, y + h - rad);
      gg.lineTo(x, y + rad);
      gg.quadraticCurveTo(x, y, x + rad, y);
      gg.closePath();
    } else {
      gg.rect(x, y, w, h);
    }
  }, col, tw, o);
}

// kanji whose counters fill in under a double-contour tube: draw them as one soft-filled glyph
const DENSE = new Set(Array.from('薬酒居夢麻雀極楽喫営電脳横焼鳥屋館歯質書買取理容写真雨音業機駐車場空餃壽寿時間店飯茶局団'));

function thinFont(font) {
  return /NotoSansJP/.test(font) ? font.replace(/^\s*\d+\s+/, '400 ') : font;
}

// one soft-filled glyph: a thin 400-weight fill plus a wide halo reads as a single tube
function softText(g, s, x, y, f, colour, o, glow) {
  const ff = thinFont(f);
  g.save();
  g.font = ff;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const size = parseFloat((PX.exec(ff) || [0, '100'])[1]);
  const blur = (o.blur || size * 0.30) * glow;
  g.shadowColor = css(colour, 0.9);
  g.shadowBlur = blur;
  g.fillStyle = css(colour, 0.5);
  g.fillText(s, x, y);
  g.fillText(s, x, y);
  g.shadowBlur = blur * 0.4;
  g.fillStyle = css(colour, 0.85);
  g.fillText(s, x, y);
  g.shadowBlur = 0;
  g.fillStyle = css(colour, 1);
  g.fillText(s, x, y);
  g.globalAlpha = 0.35;
  g.fillStyle = o.coreCol ? css(o.coreCol) : mix(colour, '#ffffff', 0.7);
  g.fillText(s, x, y);
  g.restore();
}

function paintChar(g, s, x, y, f, colour, tw, glow, o, soft) {
  if (soft) { softText(g, s, x, y, f, colour, o, glow); return; }
  tubeLayers(g, colour, tw, glow, o.coreCol, () => { g.strokeText(s, x, y); });
}

export function neonText(g, text, x, y, font, colour, o = {}) {
  const vertical = !!o.vertical;
  const glow = o.glow === undefined ? 1 : o.glow;
  const chars = Array.from(text);
  g.save();
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineCap = 'round';
  let f = font;
  if (vertical) {
    const cell = o.cell || 100;
    g.font = font;
    const size0 = parseFloat((PX.exec(font) || [0, '100'])[1]);
    let maxW = 1;
    for (const ch of chars) maxW = Math.max(maxW, g.measureText(ch).width);
    const box = cell * 0.92;
    const s = Math.min(1, box / size0, box / maxW);
    f = font.replace(PX, (size0 * s).toFixed(2) + 'px');
  } else if (o.maxW) {
    fitText(g, text, o.maxW, font);
    f = g.font;
  }
  g.font = f;
  const size = parseFloat((PX.exec(f) || [0, '100'])[1]);
  const tw = o.tube || Math.max(1.2, size * 0.055);
  const cell = o.cell || 100;
  const n = chars.length;
  if (vertical) {
    const top = y - n * cell / 2;
    for (let i = 0; i < n; i++) {
      const ch = chars[i];
      const cy = top + cell * (i + 0.5);
      if (ch === 'ー') {
        g.save();
        g.translate(x, cy);
        g.rotate(Math.PI / 2);
        paintChar(g, 'ー', 0, 0, f, colour, tw, glow, o, false);
        g.restore();
      } else {
        paintChar(g, ch, x, cy, f, colour, tw, glow, o, !o.allTube && DENSE.has(ch));
      }
    }
  } else {
    // group consecutive characters that render the same way, so kerning inside a run survives
    const runs = [];
    let cur = '', curSoft = null;
    for (const ch of chars) {
      const sf = !o.allTube && DENSE.has(ch);
      if (curSoft === null || sf === curSoft) { cur += ch; curSoft = sf; }
      else { runs.push([cur, curSoft]); cur = ch; curSoft = sf; }
    }
    if (cur) runs.push([cur, curSoft]);
    let total = 0;
    const ws = runs.map(([s]) => { const w = g.measureText(s).width; total += w; return w; });
    let cx = x - total / 2;
    for (let i = 0; i < runs.length; i++) {
      const s = runs[i][0], sf = runs[i][1], w = ws[i];
      paintChar(g, s, cx + w / 2, y, f, colour, tw, glow, o, sf);
      cx += w;
    }
  }
  g.restore();
}

export function flatText(g, text, x, y, font, colour, o = {}) {
  const vertical = !!o.vertical;
  const chars = Array.from(text);
  g.save();
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if (vertical) {
    const cell = o.cell || 100;
    g.font = font;
    const size0 = parseFloat((PX.exec(font) || [0, '100'])[1]);
    let maxW = 1;
    for (const ch of chars) maxW = Math.max(maxW, g.measureText(ch).width);
    const box = cell * 0.92;
    const s = Math.min(1, box / size0, box / maxW);
    g.font = font.replace(PX, (size0 * s).toFixed(2) + 'px');
  } else if (o.maxW) {
    fitText(g, text, o.maxW, font);
  } else {
    g.font = font;
  }
  const paint = () => {
    if (!vertical) { g.fillText(text, x, y); return; }
    const cell = o.cell || 100;
    const n = chars.length;
    const total = n * cell;
    const top = y - total / 2;
    for (let i = 0; i < n; i++) {
      const cy = top + cell * (i + 0.5);
      const ch = chars[i];
      if (ch === 'ー') {
        g.save();
        g.translate(x, cy);
        g.rotate(Math.PI / 2);
        g.fillText(ch, 0, 0);
        g.restore();
      } else {
        g.fillText(ch, x, cy);
      }
    }
  };
  if (o.glow) {
    g.save();
    g.shadowColor = css(colour, 0.85);
    g.shadowBlur = o.glow;
    g.fillStyle = css(colour, 0.5);
    paint();
    g.restore();
  }
  g.fillStyle = css(colour, 1);
  paint();
  g.restore();
}

export function bulbPath(g, pts, col, rad, o = {}) {
  const spacing = o.spacing || rad * 2.4;
  const glow = o.glow === undefined ? 1 : o.glow;
  const out = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.round(d / spacing));
    for (let k = 0; k < n; k++) {
      const f = k / n;
      out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    }
  }
  if (pts.length) out.push(pts[pts.length - 1]);
  g.save();
  g.shadowColor = col;
  g.shadowBlur = rad * 7 * glow;
  g.fillStyle = css(col, 0.45);
  g.beginPath();
  for (const p of out) {
    g.moveTo(p[0] + rad * 1.6, p[1]);
    g.arc(p[0], p[1], rad * 1.6, 0, Math.PI * 2);
  }
  g.fill();
  g.restore();
  for (const p of out) {
    const gr = g.createRadialGradient(p[0] - rad * 0.35, p[1] - rad * 0.35, rad * 0.05, p[0], p[1], rad);
    gr.addColorStop(0, '#ffffff');
    gr.addColorStop(0.4, css(col, 1));
    gr.addColorStop(1, mix(col, '#000000', 0.55));
    g.fillStyle = gr;
    g.beginPath();
    g.arc(p[0], p[1], rad, 0, Math.PI * 2);
    g.fill();
  }
}

export function screw(g, x, y, rad, r) {
  g.save();
  const gr = g.createRadialGradient(x - rad * 0.3, y - rad * 0.3, rad * 0.1, x, y, rad);
  gr.addColorStop(0, '#b9bcc4');
  gr.addColorStop(0.5, '#6a6d76');
  gr.addColorStop(1, '#2a2b31');
  g.fillStyle = gr;
  g.beginPath();
  g.arc(x, y, rad, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(0,0,0,0.6)';
  g.lineWidth = Math.max(1, rad * 0.18);
  g.beginPath();
  g.arc(x, y, rad, 0, Math.PI * 2);
  g.stroke();
  const a = r() * Math.PI;
  g.strokeStyle = 'rgba(20,20,24,0.8)';
  g.lineWidth = Math.max(1, rad * 0.22);
  g.beginPath();
  g.moveTo(x - Math.cos(a) * rad * 0.6, y - Math.sin(a) * rad * 0.6);
  g.lineTo(x + Math.cos(a) * rad * 0.6, y + Math.sin(a) * rad * 0.6);
  g.stroke();
  g.restore();
}

export function metalBoard(g, w, h, r, o = {}) {
  const base = o.base || '#07060a';
  const frame = o.frame || '#26272e';
  const grime = o.grime === undefined ? 1 : o.grime;
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  const sheen = g.createLinearGradient(0, 0, w * 0.3, h);
  sheen.addColorStop(0, 'rgba(140,150,180,0.07)');
  sheen.addColorStop(0.5, 'rgba(0,0,0,0)');
  sheen.addColorStop(1, 'rgba(0,0,0,0.30)');
  g.fillStyle = sheen;
  g.fillRect(0, 0, w, h);
  const nb = Math.round(46 * grime);
  for (let i = 0; i < nb; i++) {
    const x = r() * w, y = r() * h;
    const rw = r.range(4, w * 0.35), rh = r.range(4, h * 0.25);
    g.fillStyle = r.chance(0.55)
      ? `rgba(0,0,0,${r.range(0.02, 0.10)})`
      : `rgba(150,140,120,${r.range(0.01, 0.045)})`;
    g.beginPath();
    g.ellipse(x, y, rw, rh, r.range(0, 3.14), 0, Math.PI * 2);
    g.fill();
  }
  const ns = Math.round(20 * grime);
  for (let i = 0; i < ns; i++) {
    const x = r() * w, sw = r.range(1, 5), y0 = r() * h * 0.4, len = r.range(h * 0.25, h * 0.95);
    const sg = g.createLinearGradient(0, y0, 0, y0 + len);
    sg.addColorStop(0, `rgba(0,0,0,${r.range(0.05, 0.16)})`);
    sg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = sg;
    g.fillRect(x, y0, sw, len);
  }
  for (let i = 0; i < Math.round(10 * grime); i++) {
    const edge = r.int(0, 3);
    let x, y;
    if (edge === 0) { x = r() * w; y = r.range(0, 8); }
    else if (edge === 1) { x = r() * w; y = h - r.range(0, 8); }
    else if (edge === 2) { x = r.range(0, 8); y = r() * h; }
    else { x = w - r.range(0, 8); y = r() * h; }
    g.fillStyle = `rgba(${r.int(90, 140)},${r.int(45, 75)},${r.int(20, 40)},${r.range(0.08, 0.22)})`;
    g.beginPath();
    g.ellipse(x, y, r.range(2, 9), r.range(2, 7), r.range(0, 3), 0, Math.PI * 2);
    g.fill();
  }
  const fw = o.rimW || Math.max(4, Math.min(w, h) * 0.035);
  const fg = g.createLinearGradient(0, 0, w, h);
  fg.addColorStop(0, mix(frame, '#ffffff', 0.35));
  fg.addColorStop(0.45, frame);
  fg.addColorStop(1, mix(frame, '#000000', 0.55));
  g.strokeStyle = fg;
  g.lineWidth = fw;
  g.strokeRect(fw / 2, fw / 2, w - fw, h - fw);
  g.strokeStyle = 'rgba(0,0,0,0.65)';
  g.lineWidth = 2;
  g.strokeRect(fw + 1, fw + 1, w - 2 * fw - 2, h - 2 * fw - 2);
  const ins = fw * 1.9;
  const sr = Math.max(2.5, fw * 0.42);
  screw(g, ins, ins, sr, r);
  screw(g, w - ins, ins, sr, r);
  screw(g, ins, h - ins, sr, r);
  screw(g, w - ins, h - ins, sr, r);
}

export function lightbox(g, w, h, r, o = {}) {
  const panel = o.panel || '#efe6d2';
  const rim = o.rim || '#3b3e46';
  const tubes = o.tubes || 3;
  const vert = h >= w;
  const m = o.margin || Math.max(7, Math.min(w, h) * 0.055);
  g.fillStyle = rim;
  g.fillRect(0, 0, w, h);
  const rg = g.createLinearGradient(0, 0, w, h);
  rg.addColorStop(0, mix(rim, '#ffffff', 0.30));
  rg.addColorStop(0.5, rim);
  rg.addColorStop(1, mix(rim, '#000000', 0.5));
  g.fillStyle = rg;
  g.fillRect(0, 0, w, h);
  const px = m, py = m, pw = w - 2 * m, ph = h - 2 * m;
  if (o.grad) {
    const pg = g.createLinearGradient(px, py, px, py + ph);
    pg.addColorStop(0, o.grad[0]);
    pg.addColorStop(1, o.grad[1]);
    g.fillStyle = pg;
    g.fillRect(px, py, pw, ph);
  } else {
    g.fillStyle = panel;
    g.fillRect(px, py, pw, ph);
  }
  for (let i = 0; i < tubes; i++) {
    const t = (i + 0.5) / tubes;
    if (vert) {
      const cx = px + pw * t;
      const bw = (pw / tubes) * 1.15;
      const bg = g.createLinearGradient(cx - bw / 2, 0, cx + bw / 2, 0);
      bg.addColorStop(0, 'rgba(255,250,235,0)');
      bg.addColorStop(0.5, 'rgba(255,253,244,0.50)');
      bg.addColorStop(1, 'rgba(255,250,235,0)');
      g.fillStyle = bg;
      g.fillRect(cx - bw / 2, py, bw, ph);
      g.save();
      g.shadowColor = 'rgba(255,252,240,0.95)';
      g.shadowBlur = 16;
      g.fillStyle = 'rgba(255,255,250,0.85)';
      g.fillRect(cx - 1.6, py + 5, 3.2, ph - 10);
      g.restore();
      g.fillStyle = 'rgba(255,255,255,0.95)';
      g.fillRect(cx - 0.8, py + 5, 1.6, ph - 10);
    } else {
      const cy = py + ph * t;
      const bh = (ph / tubes) * 1.15;
      const bg = g.createLinearGradient(0, cy - bh / 2, 0, cy + bh / 2);
      bg.addColorStop(0, 'rgba(255,250,235,0)');
      bg.addColorStop(0.5, 'rgba(255,253,244,0.50)');
      bg.addColorStop(1, 'rgba(255,250,235,0)');
      g.fillStyle = bg;
      g.fillRect(px, cy - bh / 2, pw, bh);
      g.save();
      g.shadowColor = 'rgba(255,252,240,0.95)';
      g.shadowBlur = 16;
      g.fillStyle = 'rgba(255,255,250,0.85)';
      g.fillRect(px + 5, cy - 1.6, pw - 10, 3.2);
      g.restore();
      g.fillStyle = 'rgba(255,255,255,0.95)';
      g.fillRect(px + 5, cy - 0.8, pw - 10, 1.6);
    }
  }
  g.save();
  g.strokeStyle = 'rgba(185,155,85,0.30)';
  g.lineWidth = m * 0.9;
  g.shadowColor = 'rgba(185,155,85,0.45)';
  g.shadowBlur = 12;
  g.strokeRect(px + m * 0.45, py + m * 0.45, pw - m * 0.9, ph - m * 0.9);
  g.restore();
  const cg = g.createRadialGradient(px + pw / 2, py + ph / 2, Math.min(pw, ph) * 0.25, px + pw / 2, py + ph / 2, Math.max(pw, ph) * 0.72);
  cg.addColorStop(0, 'rgba(0,0,0,0)');
  cg.addColorStop(1, 'rgba(40,28,10,0.30)');
  g.fillStyle = cg;
  g.fillRect(px, py, pw, ph);
  for (let i = 0; i < 14; i++) {
    const x = px + r() * pw, sw = r.range(1, 4), y0 = py + r() * ph * 0.3, len = r.range(ph * 0.2, ph * 0.9);
    const sg = g.createLinearGradient(0, y0, 0, y0 + len);
    sg.addColorStop(0, `rgba(255,255,255,${r.range(0.05, 0.14)})`);
    sg.addColorStop(0.7, `rgba(120,100,70,${r.range(0.02, 0.06)})`);
    sg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = sg;
    g.fillRect(x, y0, sw, len);
  }
  g.save();
  g.globalAlpha = 0.07;
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.moveTo(px, py + ph * 0.15);
  g.lineTo(px + pw * 0.35, py);
  g.lineTo(px + pw * 0.55, py);
  g.lineTo(px, py + ph * 0.45);
  g.closePath();
  g.fill();
  g.restore();
  const ni = r.int(3, 7);
  for (let i = 0; i < ni; i++) {
    const x = px + r.range(0.1, 0.9) * pw;
    const y = py + ph - r.range(0.02, 0.10) * ph;
    const s = r.range(1.6, 3.4);
    g.save();
    g.translate(x, y);
    g.rotate(r.range(0, Math.PI * 2));
    g.fillStyle = `rgba(30,22,14,${r.range(0.5, 0.85)})`;
    g.beginPath();
    g.ellipse(0, 0, s, s * 0.6, 0, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(30,22,14,0.6)';
    g.lineWidth = 0.6;
    for (let k = 0; k < 3; k++) {
      const ly = (k - 1) * s * 0.4;
      g.beginPath();
      g.moveTo(-s * 0.3, ly);
      g.lineTo(-s * 1.1, ly - s * 0.5);
      g.stroke();
      g.beginPath();
      g.moveTo(s * 0.3, ly);
      g.lineTo(s * 1.1, ly - s * 0.5);
      g.stroke();
    }
    g.restore();
  }
  g.strokeStyle = 'rgba(255,255,255,0.10)';
  g.lineWidth = 1.5;
  g.strokeRect(0.75, 0.75, w - 1.5, h - 1.5);
  const ins = m * 0.6, sr = Math.max(2, m * 0.32);
  screw(g, ins, ins, sr, r);
  screw(g, w - ins, ins, sr, r);
  screw(g, ins, h - ins, sr, r);
  screw(g, w - ins, h - ins, sr, r);
}

function bez(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]];
}

function bezT(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const a = 3 * u * u, b = 6 * u * t, c = 3 * t * t;
  return [
    a * (p1[0] - p0[0]) + b * (p2[0] - p1[0]) + c * (p3[0] - p2[0]),
    a * (p1[1] - p0[1]) + b * (p2[1] - p1[1]) + c * (p3[1] - p2[1]),
  ];
}

// leaping carp: a cubic spine plus a tapering half-width builds the body outline
const KOI = [[600, 118], [505, 198], [300, 300], [170, 232]];
function koiSp(t) { return bez(KOI[0], KOI[1], KOI[2], KOI[3], t); }
function koiTan(t) {
  const d = bezT(KOI[0], KOI[1], KOI[2], KOI[3], t);
  const l = Math.hypot(d[0], d[1]) || 1;
  return [d[0] / l, d[1] / l];
}
function koiNrm(t) { const d = koiTan(t); return [-d[1], d[0]]; }
function koiW(t) {
  if (t < 0.10) { const u = 1 - t / 0.10; return 44 * Math.sqrt(Math.max(0, 1 - u * u)); }
  if (t < 0.45) return 44 * (1 - 0.12 * (t - 0.10) / 0.35);
  return 5 + 33.72 * Math.pow(1 - (t - 0.45) / 0.55, 1.25);
}
// side +1 back, -1 belly; inset > 0 pulls the line inside the body
function koiOff(t, side, inset) {
  const p = koiSp(t), n = koiNrm(t), d = koiW(t) * side - inset;
  return [p[0] + n[0] * d, p[1] + n[1] * d];
}
function q2(a, c, b, t) {
  const u = 1 - t;
  return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]];
}

function drawKoiSign(g, w, h, r) {
  metalBoard(g, w, h, r, { base: '#06080c', frame: '#20242c' });
  const OR = '#ff7a2a', WH = '#fff0d8', CY = '#27d7ff';

  // body: back edge, round the tail stem, back along the belly
  const body = new Path2D();
  const NB = 72;
  for (let i = 0; i <= NB; i++) {
    const p = koiOff(i / NB, 1, 0);
    if (i === 0) body.moveTo(p[0], p[1]); else body.lineTo(p[0], p[1]);
  }
  for (let i = NB; i >= 0; i--) {
    const p = koiOff(i / NB, -1, 0);
    body.lineTo(p[0], p[1]);
  }
  body.closePath();
  neonPath(g, body, OR, 4.2, { glow: 0.95 });

  // inner contour at a fixed inset, rounded off at both ends
  const tA = 0.05, tB = 0.86, NI = 56;
  const inner = new Path2D();
  let p = koiOff(tA, 1, 7);
  inner.moveTo(p[0], p[1]);
  for (let i = 1; i <= NI; i++) {
    p = koiOff(tA + (tB - tA) * i / NI, 1, 7);
    inner.lineTo(p[0], p[1]);
  }
  const tc = koiSp(tB + 0.04);
  p = koiOff(tB, -1, 7);
  inner.quadraticCurveTo(tc[0], tc[1], p[0], p[1]);
  for (let i = NI - 1; i >= 0; i--) {
    p = koiOff(tA + (tB - tA) * i / NI, -1, 7);
    inner.lineTo(p[0], p[1]);
  }
  const hc = koiSp(tA - 0.04);
  p = koiOff(tA, 1, 7);
  inner.quadraticCurveTo(hc[0], hc[1], p[0], p[1]);
  inner.closePath();
  neonPath(g, inner, WH, 2.1, { glow: 0.7 });

  // dorsal fin: one long swept fin, five rays
  const d0 = koiOff(0.22, 1, 0), d1 = koiOff(0.62, 1, 0);
  const n0 = koiNrm(0.22), n1 = koiNrm(0.62);
  const peak = koiOff(0.32, 1, -62);
  const dc1 = [d0[0] + n0[0] * 66, d0[1] + n0[1] * 66];
  const dc2 = [(peak[0] + d1[0]) * 0.5 + n1[0] * 26, (peak[1] + d1[1]) * 0.5 + n1[1] * 26];
  const dorsal = new Path2D();
  dorsal.moveTo(d0[0], d0[1]);
  dorsal.quadraticCurveTo(dc1[0], dc1[1], peak[0], peak[1]);
  dorsal.quadraticCurveTo(dc2[0], dc2[1], d1[0], d1[1]);
  neonPath(g, dorsal, WH, 3.0, { glow: 0.85 });
  const finEdge = (s) => (s < 0.45 ? q2(d0, dc1, peak, s / 0.45) : q2(peak, dc2, d1, (s - 0.45) / 0.55));
  const rays = new Path2D();
  for (let i = 0; i < 5; i++) {
    const f = i / 4;
    const b = koiOff(0.25 + f * 0.34, 1, 0);
    const e = finEdge(0.10 + f * 0.80);
    rays.moveTo(b[0], b[1]);
    rays.lineTo(e[0], e[1]);
  }
  neonPath(g, rays, WH, 1.8, { glow: 0.6 });

  // pectoral fin, just behind the gill
  const pec0 = koiOff(0.12, -1, 0), pec1 = koiOff(0.23, -1, 0);
  const pt = koiTan(0.26);
  const pecTip = koiOff(0.30, -1, -34);
  const pecT = [pecTip[0] + pt[0] * 18, pecTip[1] + pt[1] * 18];
  const pn = koiNrm(0.17);
  const pec = new Path2D();
  pec.moveTo(pec0[0], pec0[1]);
  pec.quadraticCurveTo((pec0[0] + pecT[0]) * 0.5 - pn[0] * 12, (pec0[1] + pecT[1]) * 0.5 - pn[1] * 12, pecT[0], pecT[1]);
  pec.quadraticCurveTo((pecT[0] + pec1[0]) * 0.5 + pt[0] * 10, (pecT[1] + pec1[1]) * 0.5 + pt[1] * 10, pec1[0], pec1[1]);
  neonPath(g, pec, WH, 2.8, { glow: 0.8 });

  // ventral fin, further back and smaller
  const ven0 = koiOff(0.52, -1, 0), ven1 = koiOff(0.62, -1, 0);
  const vt = koiTan(0.58);
  const venTip = koiOff(0.60, -1, -30);
  const venT = [venTip[0] + vt[0] * 12, venTip[1] + vt[1] * 12];
  const vn = koiNrm(0.57);
  const ven = new Path2D();
  ven.moveTo(ven0[0], ven0[1]);
  ven.quadraticCurveTo((ven0[0] + venT[0]) * 0.5 - vn[0] * 10, (ven0[1] + venT[1]) * 0.5 - vn[1] * 10, venT[0], venT[1]);
  ven.quadraticCurveTo((venT[0] + ven1[0]) * 0.5 + vt[0] * 8, (venT[1] + ven1[1]) * 0.5 + vt[1] * 8, ven1[0], ven1[1]);
  neonPath(g, ven, WH, 2.6, { glow: 0.8 });

  // tail: narrow stem, large forked flowing fin
  const S = koiSp(1), TT = koiTan(1), NN = koiNrm(1);
  const st = koiOff(1, 1, 0), sb = koiOff(1, -1, 0);
  const up = [S[0] + TT[0] * 92 + NN[0] * 52, S[1] + TT[1] * 92 + NN[1] * 52];
  const lo = [S[0] + TT[0] * 80 - NN[0] * 64, S[1] + TT[1] * 80 - NN[1] * 64];
  const notch = [S[0] + TT[0] * 44, S[1] + TT[1] * 44];
  const c1 = [S[0] + TT[0] * 40 + NN[0] * 46, S[1] + TT[1] * 40 + NN[1] * 46];
  const c2 = [(up[0] + notch[0]) * 0.5 + 19.3, (up[1] + notch[1]) * 0.5 - 5.2];
  const c3 = [(notch[0] + lo[0]) * 0.5 + 9.8, (notch[1] + lo[1]) * 0.5 + 15.1];
  const c4 = [(lo[0] + sb[0]) * 0.5, (lo[1] + sb[1]) * 0.5 + 18];
  const tail = new Path2D();
  tail.moveTo(st[0], st[1]);
  tail.quadraticCurveTo(c1[0], c1[1], up[0], up[1]);
  tail.quadraticCurveTo(c2[0], c2[1], notch[0], notch[1]);
  tail.quadraticCurveTo(c3[0], c3[1], lo[0], lo[1]);
  tail.quadraticCurveTo(c4[0], c4[1], sb[0], sb[1]);
  neonPath(g, tail, WH, 3.0, { glow: 0.85 });
  const tr = new Path2D();
  const ends = [q2(st, c1, up, 0.55), up, lo, q2(lo, c4, sb, 0.5)];
  for (let i = 0; i < ends.length; i++) {
    tr.moveTo(S[0], S[1]);
    tr.lineTo(ends[i][0], ends[i][1]);
  }
  neonPath(g, tr, WH, 1.8, { glow: 0.6 });

  // head: gill arc, eye, mouth, two barbels
  const g0 = koiOff(0.15, 1, 0), g1 = koiOff(0.15, -1, 0);
  const gc = koiSp(0.09);
  const gill = new Path2D();
  gill.moveTo(g0[0], g0[1]);
  gill.quadraticCurveTo(gc[0], gc[1], g1[0], g1[1]);
  neonPath(g, gill, OR, 2.6, { glow: 0.7 });
  const eye = koiOff(0.06, 0.35, 0);
  neonCircle(g, eye[0], eye[1], 8, WH, 2.4, { glow: 0.8 });
  neonCircle(g, eye[0], eye[1], 3.2, OR, 3.0, { glow: 0.6 });
  const m0 = koiOff(0.03, 1, 0), m1 = koiOff(0.03, -1, 0);
  const sn = koiSp(0);
  const mouth = new Path2D();
  mouth.moveTo(m0[0], m0[1]);
  mouth.quadraticCurveTo(sn[0] + 6, sn[1] - 2, m1[0], m1[1]);
  neonPath(g, mouth, OR, 2.6, { glow: 0.7 });
  const bar = new Path2D();
  bar.moveTo(sn[0] - 4, sn[1] + 8);
  bar.quadraticCurveTo(sn[0] + 10, sn[1] + 20, sn[0] + 4, sn[1] + 40);
  bar.moveTo(sn[0] - 8, sn[1] - 2);
  bar.quadraticCurveTo(sn[0] + 6, sn[1] + 2, sn[0] + 6, sn[1] + 20);
  neonPath(g, bar, WH, 2.2, { glow: 0.7 });

  // three rows of regular scale arcs, rear half only, clipped to the body
  const scales = new Path2D();
  const rowF = [0.55, 0.05, -0.45];
  const cols = 13;
  for (let j = 0; j < 3; j++) {
    for (let i = 0; i < cols; i++) {
      const t = 0.42 + 0.48 * (i + 0.5 * j) / cols;
      if (t > 0.90) continue;
      const wv = koiW(t);
      const R = Math.max(2.4, Math.min(6.0, wv * 0.16));
      if (Math.abs(rowF[j]) * wv + R * 0.85 > wv) continue;
      const sp = koiSp(t), nn = koiNrm(t), tg = koiTan(t);
      const qx = sp[0] + nn[0] * rowF[j] * wv, qy = sp[1] + nn[1] * rowF[j] * wv;
      for (let k = 0; k <= 8; k++) {
        const a = -Math.PI / 2 + Math.PI * k / 8;
        const x = qx + nn[0] * R * Math.cos(a) + tg[0] * R * Math.sin(a);
        const y = qy + nn[1] * R * Math.cos(a) + tg[1] * R * Math.sin(a);
        if (k === 0) scales.moveTo(x, y); else scales.lineTo(x, y);
      }
    }
  }
  neonPath(g, scales, OR, 1.9, { clip: body, glow: 0.5 });

  // two seigaiha crests with foam curls
  const arcs = new Path2D();
  const crest = (cx, cy, R, nr) => {
    for (let i = 0; i < nr; i++) {
      const rr = R * (1 - i * 0.21);
      arcs.moveTo(cx - rr, cy);
      arcs.arc(cx, cy, rr, Math.PI, Math.PI * 2);
    }
  };
  crest(150, 400, 92, 4);
  crest(540, 404, 76, 4);
  neonPath(g, arcs, CY, 3.2, { glow: 0.9 });
  const foam = new Path2D();
  const curl = (cx, cy, r0, turns, dir) => {
    const n = 22;
    foam.moveTo(cx + r0, cy);
    for (let i = 1; i <= n; i++) {
      const a = dir * turns * Math.PI * 2 * i / n;
      const rr = r0 * (1 - 0.82 * i / n);
      foam.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
  };
  curl(112, 314, 13, 1.1, 1);
  curl(188, 314, 13, 1.1, -1);
  curl(150, 298, 8, 1.0, 1);
  curl(508, 330, 11, 1.1, 1);
  curl(572, 330, 11, 1.1, -1);
  curl(540, 316, 7, 1.0, -1);
  neonPath(g, foam, CY, 2.4, { glow: 0.8 });

  // four splash drops
  const drops = new Path2D();
  const drop = (x, y, s) => {
    drops.moveTo(x, y - s * 2.0);
    drops.quadraticCurveTo(x + s * 0.95, y - s * 0.7, x + s * 0.7, y);
    drops.arc(x, y, s * 0.7, 0, Math.PI * 2);
  };
  drop(86, 300, 7);
  drop(262, 336, 6);
  drop(430, 318, 6.5);
  drop(628, 330, 5.5);
  neonPath(g, drops, CY, 2.4, { glow: 0.8 });
}

export const NEON = [
  {
    name: 'n_izakaya', w: 220, h: 720,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#08060c', frame: '#2a2430' });
      neonRect(g, 16, 16, w - 32, h - 32, '#27d7ff', 3.2, { radius: 8, glow: 0.9, gaps: 4, r });
      neonText(g, '居酒屋', w / 2, h / 2 + 6, '900 168px NotoSansJP, sans-serif', '#ff2e7e', { vertical: true, cell: 200, tube: 8.5 });
    },
  },
  {
    name: 'n_karaoke', w: 220, h: 900,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#06080c', frame: '#222a30' });
      neonRect(g, 16, 16, w - 32, h - 32, '#ff2e7e', 3.2, { radius: 8, glow: 0.9, gaps: 4, r });
      neonText(g, 'カラオケ', w / 2, h / 2 - 25, '900 150px NotoSansJP, sans-serif', '#27d7ff', { vertical: true, cell: 178, tube: 7.5 });
      neonText(g, '♪', w / 2, h - 62, '400 54px NotoSansJP, sans-serif', '#27d7ff', { tube: 3 });
    },
  },
  {
    name: 'n_kusuri', w: 320, h: 320,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#060a08', frame: '#22302a' });
      neonCircle(g, w / 2, h / 2, 138, '#39ff88', 3.4, { glow: 0.95 });
      neonCircle(g, w / 2, h / 2, 122, '#39ff88', 2.2, { glow: 0.7 });
      neonText(g, '薬', w / 2, h / 2, '900 170px NotoSansJP, sans-serif', '#39ff88', { tube: 8 });
    },
  },
  {
    name: 'n_mahjong', w: 220, h: 520,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#0a0806', frame: '#2e2a22' });
      neonRect(g, 14, 14, w - 28, h - 28, '#ffd23f', 3, { radius: 6, glow: 0.9 });
      neonText(g, '麻雀', w / 2, h / 2, '900 170px NotoSansJP, sans-serif', '#ff3b30', { vertical: true, cell: 200, tube: 8 });
    },
  },
  {
    name: 'n_kissa', w: 240, h: 960,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#0a0806', frame: '#2e2822' });
      const cx = w / 2, cy = 110, R = 60, r2 = 48, dx = 22;
      neonPath(g, (gg) => {
        gg.beginPath();
        gg.arc(cx, cy, R, Math.PI * 0.5, Math.PI * 1.5, false);
        gg.arc(cx + dx, cy, r2, Math.PI * 1.5, Math.PI * 0.5, true);
        gg.closePath();
      }, '#b06bff', 3.6, { glow: 0.9 });
      neonText(g, '喫茶月光', w / 2, h / 2 + 60, '900 150px NotoSerifJP, serif', '#ffb066', { vertical: true, cell: 175, tube: 7.5 });
    },
  },
  {
    name: 'n_hotel', w: 240, h: 1000,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#0a060c', frame: '#2a2230' });
      neonRect(g, 14, 14, w - 28, h - 28, '#2f6bff', 3, { radius: 6, glow: 0.9, gaps: 4, r });
      neonText(g, 'ホテル夢', w / 2, h / 2 - 40, '900 150px NotoSansJP, sans-serif', '#ff2e7e', { vertical: true, cell: 185, tube: 7.5 });
      neonText(g, 'ご休憩', w / 2, h - 70, '400 40px NotoSansJP, sans-serif', '#ff2e7e', { tube: 2.2 });
    },
  },
  {
    name: 'n_sushi', w: 300, h: 560,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#06080c', frame: '#222830' });
      neonRect(g, 14, 14, w - 28, h - 28, '#ff3b30', 3, { radius: 6, glow: 0.9 });
      neonText(g, '寿司', w / 2, h / 2, '900 180px NotoSansJP, sans-serif', '#cfe8ff', { vertical: true, cell: 210, tube: 8 });
    },
  },
  {
    name: 'n_yakitori', w: 260, h: 560,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#0a0706', frame: '#2e2622' });
      neonText(g, '焼鳥', w / 2, h / 2 - 20, '900 180px NotoSansJP, sans-serif', '#ff6a2a', { vertical: true, cell: 210, tube: 8 });
      neonPath(g, (gg) => { gg.beginPath(); gg.moveTo(70, h - 60); gg.lineTo(190, h - 60); }, '#ffb066', 2.4, { glow: 0.7 });
      for (let i = 0; i < 3; i++) neonCircle(g, 100 + i * 30, h - 60, 11, '#ff6a2a', 2.2, { glow: 0.8 });
    },
  },
  {
    name: 'n_sake', w: 380, h: 380,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#0a0606', frame: '#2e2222' });
      neonCircle(g, w / 2, h / 2, 160, '#ff3b30', 4, { glow: 0.95, gaps: 3, r: null });
      neonText(g, '酒', w / 2, h / 2, '900 190px NotoSansJP, sans-serif', '#ff3b30', { tube: 9 });
    },
  },
  {
    name: 'n_yokocho', w: 240, h: 940,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#07060c', frame: '#26242e' });
      neonRect(g, 14, 14, w - 28, h - 28, '#6a4a9a', 2.4, { radius: 6, glow: 0.7 });
      neonText(g, '電脳', w / 2, h / 2 - 190, '900 150px NotoSansJP, sans-serif', '#27d7ff', { vertical: true, cell: 185, tube: 7.5 });
      neonText(g, '横丁', w / 2, h / 2 + 190, '900 150px NotoSansJP, sans-serif', '#ff2e7e', { vertical: true, cell: 185, tube: 7.5 });
      neonPath(g, (gg) => { gg.beginPath(); gg.moveTo(w / 2 - 60, h / 2); gg.lineTo(w / 2 + 60, h / 2); }, '#b06bff', 2.2, { glow: 0.7 });
    },
  },
  {
    name: 'n_koi', w: 720, h: 420,
    draw(g, w, h, r) {
      return drawKoiSign(g, w, h, r);
      metalBoard(g, w, h, r, { base: '#06080c', frame: '#20242c' });
      const body = new Path2D();
      body.moveTo(140, 310);
      body.bezierCurveTo(190, 200, 300, 120, 440, 115);
      body.bezierCurveTo(520, 112, 580, 150, 590, 200);
      body.bezierCurveTo(596, 240, 560, 265, 515, 265);
      body.bezierCurveTo(430, 265, 340, 300, 255, 330);
      body.bezierCurveTo(210, 345, 165, 340, 140, 310);
      body.closePath();
      neonPath(g, body, '#ff8a2a', 5, { glow: 0.95 });
      const P0 = [170, 305], P1 = [300, 215], P2 = [430, 175], P3 = [545, 205];
      for (let i = 0; i < 10; i++) {
        const t = 0.10 + i * 0.082;
        const p = bez(P0, P1, P2, P3, t);
        const d = bezT(P0, P1, P2, P3, t);
        const ang = Math.atan2(d[1], d[0]);
        const nl = Math.hypot(d[0], d[1]) || 1;
        const nx = -d[1] / nl, ny = d[0] / nl;
        for (let row = 0; row < 2; row++) {
          const off = row === 0 ? -8 : 8;
          const rad = row === 0 ? 17 : 14;
          neonArc(g, p[0] + nx * off, p[1] + ny * off, rad, ang + Math.PI - 1.15, ang + Math.PI + 1.15, '#ffb066', 2.0, { glow: 0.65, clip: body });
        }
      }
      neonPath(g, (gg) => {
        gg.beginPath();
        gg.moveTo(155, 295);
        gg.quadraticCurveTo(90, 250, 60, 270);
        gg.quadraticCurveTo(95, 300, 60, 340);
        gg.quadraticCurveTo(95, 330, 155, 310);
        gg.closePath();
      }, '#fff4e0', 3, { glow: 0.8 });
      neonPath(g, (gg) => {
        gg.beginPath();
        gg.moveTo(320, 150);
        gg.quadraticCurveTo(350, 90, 390, 130);
        gg.closePath();
      }, '#fff4e0', 2.6, { glow: 0.8 });
      neonPath(g, (gg) => {
        gg.beginPath();
        gg.moveTo(440, 255);
        gg.quadraticCurveTo(480, 300, 450, 330);
        gg.quadraticCurveTo(420, 300, 420, 265);
        gg.closePath();
      }, '#fff4e0', 2.6, { glow: 0.8 });
      neonCircle(g, 540, 185, 9, '#fff4e0', 2.4, { glow: 0.8 });
      for (let row = 0; row < 2; row++) {
        const y0 = 365 + row * 22;
        neonPath(g, (gg) => {
          gg.beginPath();
          for (let k = 0; k <= 60; k++) {
            const x = 40 + k * 11;
            const y = y0 + Math.sin(k * 0.5 + row * 1.7) * 9;
            if (k === 0) gg.moveTo(x, y); else gg.lineTo(x, y);
          }
        }, '#27d7ff', 2.6, { glow: 0.8 });
      }
      for (let i = 0; i < 5; i++) {
        neonCircle(g, r.range(120, 620), r.range(40, 120), r.range(3, 7), '#cfe8ff', 1.6, { glow: 0.7 });
      }
    },
  },
  {
    name: 'n_ramen', w: 940, h: 260,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#0a0708', frame: '#2e2622' });
      neonRect(g, 12, 12, w - 24, h - 24, '#ffd23f', 3.4, { radius: 10, glow: 0.9, gaps: 5, r });
      const bx = 150, by = 150;
      neonPath(g, (gg) => { gg.beginPath(); gg.arc(bx, by, 78, 0, Math.PI, false); }, '#ffd23f', 4, { glow: 0.9 });
      neonPath(g, (gg) => { gg.beginPath(); gg.moveTo(bx - 82, by); gg.lineTo(bx + 82, by); }, '#ffd23f', 3.4, { glow: 0.9 });
      for (let i = 0; i < 3; i++) {
        const yy = by - 12 - i * 14;
        neonPath(g, (gg) => {
          gg.beginPath();
          for (let k = 0; k <= 20; k++) {
            const x = bx - 60 + k * 6;
            const y = yy + Math.sin(k * 0.9 + i) * 5;
            if (k === 0) gg.moveTo(x, y); else gg.lineTo(x, y);
          }
        }, '#fff2c0', 2.2, { glow: 0.7 });
      }
      for (let i = 0; i < 3; i++) {
        const sx = bx - 40 + i * 40;
        neonPath(g, (gg) => {
          gg.beginPath();
          for (let k = 0; k <= 16; k++) {
            const t = k / 16;
            const x = sx + Math.sin(t * 6 + i) * 10;
            const y = by - 40 - t * 70;
            if (k === 0) gg.moveTo(x, y); else gg.lineTo(x, y);
          }
        }, '#cfe8ff', 2.4, { glow: 0.8 });
      }
      neonText(g, 'ラーメン', 560, h / 2, '900 150px NotoSansJP, sans-serif', '#ff3b30', { maxW: 620, tube: 8 });
    },
  },
  {
    name: 'n_open', w: 380, h: 170,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#060a08', frame: '#22302a' });
      neonRect(g, 10, 10, w - 20, h - 20, '#39ff88', 2.6, { radius: 8, glow: 0.9 });
      neonText(g, '営業中', w / 2, h / 2, '900 110px NotoSansJP, sans-serif', '#39ff88', { maxW: 320, tube: 6 });
    },
  },
  {
    name: 'n_24', w: 300, h: 200,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#0a0806', frame: '#2e2a22' });
      neonText(g, '24', w / 2, 66, '400 112px DelaGothic, sans-serif', '#ffd23f', { tube: 7 });
      neonText(g, '時間', w / 2, 158, '900 58px NotoSansJP, sans-serif', '#ffd23f', { tube: 3.6 });
    },
  },
  {
    name: 'n_bar', w: 420, h: 240,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#08060c', frame: '#2a2430' });
      const ux = 108, uy = 108, ur = 66;
      neonPath(g, (gg) => {
        gg.beginPath();
        gg.arc(ux, uy, ur, Math.PI, 0, false);
        gg.moveTo(ux - ur, uy); gg.lineTo(ux + ur, uy);
        for (let i = 1; i < 4; i++) {
          const x = ux - ur + i * (2 * ur / 4);
          gg.moveTo(ux, uy - ur);
          gg.lineTo(x, uy);
        }
        gg.moveTo(ux, uy); gg.lineTo(ux, uy + ur * 1.15);
        gg.arc(ux + ur * 0.16, uy + ur * 1.15, ur * 0.16, Math.PI, 0, true);
      }, '#b06bff', 3.2, { glow: 0.9 });
      neonText(g, 'BAR', 300, 88, '400 78px DelaGothic, sans-serif', '#b06bff', { tube: 5 });
      neonText(g, '雨', 300, 178, '900 82px NotoSansJP, sans-serif', '#b06bff', { tube: 5 });
    },
  },
  {
    name: 'n_rain', w: 300, h: 620,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#06080c', frame: '#222830' });
      neonText(g, '雨音', w / 2, h / 2, '900 170px NotoSansJP, sans-serif', '#9fe8ff', { vertical: true, cell: 200, tube: 8 });
      for (let i = 0; i < 10; i++) {
        const left = r.chance(0.5);
        const x = left ? r.range(22, 62) : r.range(w - 62, w - 22);
        const y = r.range(30, h - 30);
        const s = r.range(6, 12);
        neonPath(g, (gg) => {
          gg.beginPath();
          gg.moveTo(x, y - s * 1.6);
          gg.quadraticCurveTo(x + s, y - s * 0.2, x, y + s * 0.6);
          gg.quadraticCurveTo(x - s, y - s * 0.2, x, y - s * 1.6);
          gg.closePath();
        }, '#9fe8ff', 1.8, { glow: 0.7 });
      }
    },
  },
  {
    name: 'n_onsen', w: 320, h: 320,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#0a0708', frame: '#2a2422' });
      neonCircle(g, w / 2, h / 2, 140, '#ff3b30', 3.2, { glow: 0.85 });
      neonPath(g, (gg) => { gg.beginPath(); gg.arc(w / 2, 205, 92, 0, Math.PI, false); }, '#ff3b30', 4.5, {});
      neonPath(g, (gg) => { gg.beginPath(); gg.moveTo(w / 2 - 96, 205); gg.lineTo(w / 2 + 96, 205); }, '#ff3b30', 3.6, {});
      for (let i = 0; i < 3; i++) {
        const sx = w / 2 - 55 + i * 55;
        neonPath(g, (gg) => {
          gg.beginPath();
          for (let k = 0; k <= 18; k++) {
            const t = k / 18;
            const x = sx + Math.sin(t * 5 + i * 1.3) * 14;
            const y = 190 - t * 110;
            if (k === 0) gg.moveTo(x, y); else gg.lineTo(x, y);
          }
        }, '#ff3b30', 3.6, { glow: 0.9 });
      }
    },
  },
  {
    name: 'n_arrow', w: 420, h: 150,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#0a0806', frame: '#2e2a22' });
      const y = h / 2;
      bulbPath(g, [[30, y - 18], [250, y - 18], [250, y - 55], [390, y], [250, y + 55], [250, y + 18], [30, y + 18], [30, y - 18]], '#ffd23f', 6.5, { spacing: 16 });
    },
  },
  {
    name: 'n_dango', w: 260, h: 520,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#0a0808', frame: '#2e2626' });
      const cx = w / 2, cy = 110;
      neonPath(g, (gg) => { gg.beginPath(); gg.moveTo(cx - 70, cy + 70); gg.lineTo(cx + 70, cy - 70); }, '#e8e0d0', 2.4, { glow: 0.6 });
      const cols = ['#ff9ec4', '#fff4f8', '#9ef0b0'];
      for (let i = 0; i < 3; i++) {
        const t = i / 2;
        neonCircle(g, cx - 45 + t * 90, cy + 45 - t * 90, 30, cols[i], 3.2, { glow: 0.9 });
      }
      neonText(g, '団', w / 2, 300, '900 130px NotoSansJP, sans-serif', '#ff9ec4', { tube: 6.5 });
      neonText(g, '子', w / 2, 440, '900 130px NotoSansJP, sans-serif', '#9ef0b0', { tube: 6.5 });
    },
  },
  {
    name: 'n_gokuraku', w: 240, h: 900,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#0a0706', frame: '#2e2622' });
      neonRect(g, 14, 14, w - 28, h - 28, '#ffd23f', 2.6, { radius: 6, glow: 0.8 });
      neonText(g, '極楽飯店', w / 2, h / 2, '900 150px NotoSerifJP, serif', '#ff3b30', { vertical: true, cell: 190, tube: 7.5, coreCol: '#ffd23f' });
    },
  },
  {
    name: 'n_gate', w: 1500, h: 330,
    draw(g, w, h, r) {
      metalBoard(g, w, h, r, { base: '#07060c', frame: '#26242e' });
      neonRect(g, 16, 16, w - 32, h - 32, '#27d7ff', 2.6, { radius: 20, glow: 0.9, gaps: 3, r });
      // amber crescent moon, left end
      const mx = 150, my = h / 2, R = 56, d = 22, rr = 49;
      neonPath(g, (gg) => {
        gg.beginPath();
        gg.arc(mx, my, R, Math.PI * 0.5, Math.PI * 1.5, false);
        gg.arc(mx + d, my, rr, Math.PI * 1.5, Math.PI * 0.5, true);
        gg.closePath();
      }, '#ffb066', 3.6, { glow: 0.95 });
      // main name: large magenta-pink double-contour tubes, evenly spaced
      neonText(g, '月見小路', 780, h / 2, '900 190px NotoSansJP, sans-serif', '#ff2e7e', { maxW: 860, tube: 9, allTube: true, glow: 1 });
      // small cyan stars, right end
      const star = (cx, cy, R2, tw) => {
        neonPath(g, (gg) => {
          gg.beginPath();
          for (let i = 0; i < 8; i++) {
            const a = -Math.PI / 2 + i * Math.PI / 4;
            const rad = i % 2 === 0 ? R2 : R2 * 0.36;
            const px = cx + Math.cos(a) * rad, py = cy + Math.sin(a) * rad;
            if (i === 0) gg.moveTo(px, py); else gg.lineTo(px, py);
          }
          gg.closePath();
        }, '#27d7ff', tw, { glow: 0.9 });
      };
      star(1300, 105, 34, 2.6);
      star(1395, 175, 24, 2.2);
      star(1265, 235, 18, 2.0);
      star(1420, 90, 14, 1.8);
      for (let i = 0; i < 5; i++) {
        neonCircle(g, r.range(1230, 1440), r.range(60, 270), r.range(2.5, 5), '#9fe8ff', 1.4, { glow: 0.7 });
      }
    },
  },
  {
    name: 'b_dental', w: 240, h: 560,
    draw(g, w, h, r) {
      lightbox(g, w, h, r, { panel: '#f4f6f8', rim: '#3a3f4a', tubes: 3 });
      flatText(g, '歯科', w / 2, h / 2, '900 170px NotoSansJP, sans-serif', '#1a4fd6', { vertical: true, cell: 200 });
    },
  },
  {
    name: 'b_manga', w: 260, h: 860,
    draw(g, w, h, r) {
      lightbox(g, w, h, r, { panel: '#ffd84d', rim: '#c0202a', tubes: 3 });
      flatText(g, 'まんが喫茶', w / 2, h / 2, '900 130px NotoSansJP, sans-serif', '#14100c', { vertical: true, cell: 150 });
    },
  },
  {
    name: 'b_shichi', w: 260, h: 420,
    draw(g, w, h, r) {
      lightbox(g, w, h, r, { panel: '#c0202a', rim: '#2a2a30', tubes: 2 });
      g.save();
      g.strokeStyle = '#ffe9a8';
      g.lineWidth = 7;
      g.beginPath();
      g.arc(w / 2, 150, 95, 0, Math.PI * 2);
      g.stroke();
      g.restore();
      flatText(g, '質', w / 2, 150, '900 130px NotoSansJP, sans-serif', '#ffe9a8');
      flatText(g, '屋', w / 2, 330, '900 110px NotoSansJP, sans-serif', '#ffe9a8');
    },
  },
  {
    name: 'b_books', w: 520, h: 200,
    draw(g, w, h, r) {
      lightbox(g, w, h, r, { panel: '#f2f0e6', rim: '#3a3f3a', tubes: 2 });
      flatText(g, '古書買取', w / 2, h / 2, '900 120px NotoSerifJP, serif', '#1f4a2a', { maxW: 460 });
    },
  },
  {
    name: 'b_hair', w: 240, h: 640,
    draw(g, w, h, r) {
      lightbox(g, w, h, r, { panel: '#f6f4ee', rim: '#3a3f4a', tubes: 3 });
      const stripe = (x0, x1) => {
        g.save();
        g.beginPath();
        g.rect(x0, 0, x1 - x0, h);
        g.clip();
        const ww = x1 - x0;
        for (let i = -3; i < 24; i++) {
          const y = i * 36;
          g.fillStyle = (i & 1) ? '#c0202a' : '#1a4fd6';
          g.beginPath();
          g.moveTo(x0, y);
          g.lineTo(x1, y - ww * 0.6);
          g.lineTo(x1, y - ww * 0.6 + 18);
          g.lineTo(x0, y + 18);
          g.closePath();
          g.fill();
        }
        g.restore();
      };
      stripe(0, 34);
      stripe(w - 34, w);
      flatText(g, '理容いちば', w / 2, h / 2, '900 95px NotoSansJP, sans-serif', '#14100c', { vertical: true, cell: 110 });
    },
  },
  {
    name: 'b_denki', w: 620, h: 220,
    draw(g, w, h, r) {
      lightbox(g, w, h, r, { panel: '#d8f4ff', rim: '#2a3a44', tubes: 3 });
      flatText(g, '未来電機', w / 2, h / 2, '900 130px NotoSansJP, sans-serif', '#101418', { maxW: 560 });
    },
  },
  {
    name: 'b_photo', w: 240, h: 560,
    draw(g, w, h, r) {
      lightbox(g, w, h, r, { panel: '#f0e6d2', rim: '#4a3a2a', tubes: 3 });
      flatText(g, '写真館', w / 2, h / 2, '900 140px NotoSerifJP, serif', '#5a3a1a', { vertical: true, cell: 160 });
    },
  },
  {
    name: 'b_curry', w: 460, h: 200,
    draw(g, w, h, r) {
      lightbox(g, w, h, r, { panel: '#ffd84d', rim: '#3a3a2a', tubes: 2 });
      flatText(g, 'カレー', w / 2, h / 2, '900 120px NotoSansJP, sans-serif', '#c0202a', { maxW: 400 });
    },
  },
  {
    name: 'b_gyoza', w: 240, h: 420,
    draw(g, w, h, r) {
      lightbox(g, w, h, r, { panel: '#c0202a', rim: '#2a2a30', tubes: 2 });
      flatText(g, '餃子', w / 2, h / 2, '900 150px NotoSansJP, sans-serif', '#fff4e8', { vertical: true, cell: 170 });
    },
  },
  {
    name: 'b_soba', w: 260, h: 700,
    draw(g, w, h, r) {
      lightbox(g, w, h, r, { panel: '#f2ead6', rim: '#3a3226', tubes: 3 });
      flatText(g, '手打そば', w / 2, h / 2, '400 150px YujiBoku, serif', '#1a1410', { vertical: true, cell: 150 });
    },
  },
  {
    name: 'b_tobacco', w: 420, h: 170,
    draw(g, w, h, r) {
      lightbox(g, w, h, r, { panel: '#c0202a', rim: '#2a2a30', tubes: 2 });
      flatText(g, 'たばこ', w / 2, h / 2, '400 110px YuseiMagic, sans-serif', '#fff4e8', { maxW: 360 });
    },
  },
  {
    name: 'b_parking', w: 260, h: 420,
    draw(g, w, h, r) {
      lightbox(g, w, h, r, { panel: '#1a3a8a', rim: '#2a2a30', tubes: 2 });
      flatText(g, 'P', w / 2, 110, '400 150px DelaGothic, sans-serif', '#ffffff');
      flatText(g, '駐車場', w / 2, 250, '900 70px NotoSansJP, sans-serif', '#ffffff', { maxW: 220 });
      flatText(g, '空車', w / 2, 350, '400 64px DotGothic, monospace', '#39ff88', { glow: 14 });
    },
  },
  {
    name: 'b_floors', w: 280, h: 760,
    draw(g, w, h, r) {
      g.fillStyle = '#0a0a0e';
      g.fillRect(0, 0, w, h);
      const panels = [
        { f: '5F', n: 'スナック灯', c: '#6b3fa0' },
        { f: '4F', n: '占いの館', c: '#1f6f6b' },
        { f: '3F', n: '雀荘みどり', c: '#2f6b3a' },
        { f: '2F', n: '居酒屋かもめ', c: '#8a2b3a' },
        { f: '1F', n: '薬局', c: '#2b4a8a' },
      ];
      const m = 12, gap = 8;
      const ph = (h - 2 * m - 4 * gap) / 5;
      for (let i = 0; i < 5; i++) {
        const y = m + i * (ph + gap);
        g.fillStyle = panels[i].c;
        g.fillRect(m, y, w - 2 * m, ph);
        const bg = g.createLinearGradient(0, y, 0, y + ph);
        bg.addColorStop(0, 'rgba(255,255,255,0.18)');
        bg.addColorStop(0.5, 'rgba(255,255,255,0.04)');
        bg.addColorStop(1, 'rgba(0,0,0,0.18)');
        g.fillStyle = bg;
        g.fillRect(m, y, w - 2 * m, ph);
        g.strokeStyle = 'rgba(0,0,0,0.5)';
        g.lineWidth = 2;
        g.strokeRect(m + 1, y + 1, w - 2 * m - 2, ph - 2);
        flatText(g, panels[i].f, m + 40, y + ph * 0.32, '400 44px DelaGothic, sans-serif', '#fff6e0');
        flatText(g, panels[i].n, w / 2, y + ph * 0.72, '900 46px NotoSansJP, sans-serif', '#fff6e0', { maxW: w - 2 * m - 24 });
      }
      g.strokeStyle = 'rgba(255,255,255,0.10)';
      g.lineWidth = 2;
      g.strokeRect(1, 1, w - 2, h - 2);
      const ins = 10, sr = 4;
      screw(g, ins, ins, sr, r);
      screw(g, w - ins, ins, sr, r);
      screw(g, ins, h - ins, sr, r);
      screw(g, w - ins, h - ins, sr, r);
    },
  },
  {
    name: 'b_snack', w: 420, h: 220,
    draw(g, w, h, r) {
      lightbox(g, w, h, r, { grad: ['#6b3fa0', '#ff2e7e'], rim: '#2a2a30', tubes: 2 });
      flatText(g, 'スナック灯', w / 2, h / 2, '400 90px YujiBoku, serif', '#ffffff', { maxW: 380, glow: 12 });
    },
  },
  {
    name: 'b_coin', w: 260, h: 620,
    draw(g, w, h, r) {
      lightbox(g, w, h, r, { panel: '#cfe8f4', rim: '#2a3a44', tubes: 3 });
      flatText(g, 'コインランドリー', w / 2, h / 2, '900 58px NotoSansJP, sans-serif', '#1a3a6a', { vertical: true, cell: 66 });
    },
  },
];
