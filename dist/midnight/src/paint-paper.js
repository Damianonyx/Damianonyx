// Painted albedo / emissive atlases: wood, cloth, paper, lanterns, menus,
// vending machines, posters, road paint and small enamel signs.
// Every entry paints its whole rectangle opaque. No imports.

const TAU = Math.PI * 2;
const F = (weight, size, family) => `${weight} ${size}px ${family}, sans-serif`;
const VROT = new Set(['ー', '〜', '−', '・', '゠']);

// ---------- colour ----------
function rgba(hex, a) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function shade(hex, amt) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  if (amt >= 0) { r += (255 - r) * amt; g += (255 - g) * amt; b += (255 - b) * amt; }
  else { r *= 1 + amt; g *= 1 + amt; b *= 1 + amt; }
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}
function roundRect(g, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.closePath();
}
function base(g, w, h, c) {
  g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  g.fillStyle = c; g.fillRect(0, 0, w, h);
}

// ---------- weathering ----------
function blobs(g, w, h, r, color, n, rad, alpha = 0.2) {
  for (let i = 0; i < n; i++) {
    const x = r() * w, y = r() * h, rr = rad * (0.35 + r());
    const gr = g.createRadialGradient(x, y, 0, x, y, rr);
    gr.addColorStop(0, rgba(color, 1)); gr.addColorStop(1, rgba(color, 0));
    g.globalAlpha = alpha * (0.3 + r() * 0.7);
    g.fillStyle = gr; g.fillRect(x - rr, y - rr, rr * 2, rr * 2);
  }
  g.globalAlpha = 1;
}
function speckle(g, w, h, r, color, n, size = 1.5, alpha = 0.3) {
  g.fillStyle = color;
  for (let i = 0; i < n; i++) {
    g.globalAlpha = alpha * (0.3 + r() * 0.7);
    const s = size * (0.3 + r());
    g.fillRect(r() * w, r() * h, s, s);
  }
  g.globalAlpha = 1;
}
function streaks(g, w, h, r, color, n, alpha = 0.2, fromTop = true) {
  for (let i = 0; i < n; i++) {
    const x = r() * w, wd = 1 + r() * 6, len = h * (0.2 + r() * 0.8);
    const y0 = fromTop ? 0 : h - len;
    const gr = g.createLinearGradient(0, y0, 0, y0 + len);
    gr.addColorStop(0, rgba(color, 0)); gr.addColorStop(0.3, rgba(color, 1)); gr.addColorStop(1, rgba(color, 0));
    g.globalAlpha = alpha * (0.3 + r() * 0.7);
    g.fillStyle = gr; g.fillRect(x, y0, wd, len);
  }
  g.globalAlpha = 1;
}
function scratches(g, w, h, r, color, n, alpha = 0.2) {
  g.strokeStyle = color; g.lineWidth = 0.7;
  for (let i = 0; i < n; i++) {
    const x = r() * w, y = r() * h, a = r() * TAU, l = 4 + r() * 40;
    g.globalAlpha = alpha * (0.3 + r() * 0.7);
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  g.globalAlpha = 1;
}
function edgeDirt(g, w, h, color, alpha = 0.35) {
  let gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, rgba(color, alpha)); gr.addColorStop(0.12, rgba(color, 0));
  gr.addColorStop(0.88, rgba(color, 0)); gr.addColorStop(1, rgba(color, alpha));
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  gr = g.createLinearGradient(0, 0, w, 0);
  gr.addColorStop(0, rgba(color, alpha)); gr.addColorStop(0.08, rgba(color, 0));
  gr.addColorStop(0.92, rgba(color, 0)); gr.addColorStop(1, rgba(color, alpha));
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
}
function vignette(g, w, h, amount = 0.4, color = '#000000') {
  const gr = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.72);
  gr.addColorStop(0, rgba(color, 0)); gr.addColorStop(1, rgba(color, amount));
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
}
function age(g, w, h, r, o = {}) {
  const dirt = o.dirt ?? 0.25, dc = o.dirtColor || '#2a2018';
  blobs(g, w, h, r, dc, Math.round(10 + dirt * 40), Math.max(w, h) * 0.18, 0.10 + dirt * 0.15);
  streaks(g, w, h, r, dc, Math.round(6 + dirt * 30), 0.08 + dirt * 0.12, true);
  speckle(g, w, h, r, dc, Math.round((w * h) / 1400), 1.4, 0.10 + dirt * 0.1);
  scratches(g, w, h, r, o.scratchColor || '#c8c0b0', Math.round(20 + dirt * 60), 0.06);
  edgeDirt(g, w, h, '#000000', 0.2 + dirt * 0.2);
  vignette(g, w, h, 0.15 + dirt * 0.2);
}
function tape(g, x, y, w, h, angle = 0, color = '#d8cfa8') {
  g.save(); g.translate(x, y); g.rotate(angle);
  g.globalAlpha = 0.75; g.fillStyle = color;
  g.beginPath();
  g.moveTo(-w / 2, -h / 2 + 2); g.lineTo(w / 2 - 3, -h / 2); g.lineTo(w / 2, h / 2 - 2); g.lineTo(-w / 2 + 2, h / 2);
  g.closePath(); g.fill();
  g.globalAlpha = 0.25; g.fillStyle = '#ffffff'; g.fillRect(-w / 2, -h / 2, w, h * 0.35);
  g.globalAlpha = 0.2; g.fillStyle = '#000000'; g.fillRect(-w / 2, h * 0.2, w, h * 0.3);
  g.restore(); g.globalAlpha = 1;
}
function screw(g, x, y, rad = 5, metal = '#8a8f96') {
  const gr = g.createRadialGradient(x - rad * 0.3, y - rad * 0.3, 0, x, y, rad);
  gr.addColorStop(0, '#e8ecf0'); gr.addColorStop(0.6, metal); gr.addColorStop(1, '#2a2d33');
  g.fillStyle = gr; g.beginPath(); g.arc(x, y, rad, 0, TAU); g.fill();
  g.strokeStyle = 'rgba(0,0,0,0.6)'; g.lineWidth = 1; g.stroke();
  g.strokeStyle = 'rgba(20,20,25,0.8)'; g.lineWidth = rad * 0.22;
  g.beginPath(); g.moveTo(x - rad * 0.5, y); g.lineTo(x + rad * 0.5, y); g.stroke();
}
function peel(g, x, y, s, angle = 0, back = '#cfc7b4') {
  g.save(); g.translate(x, y); g.rotate(angle);
  g.save();
  g.shadowColor = 'rgba(0,0,0,0.5)'; g.shadowBlur = s * 0.25; g.shadowOffsetX = s * 0.08; g.shadowOffsetY = s * 0.12;
  g.fillStyle = back;
  g.beginPath(); g.moveTo(0, 0); g.lineTo(s, 0); g.lineTo(0, s); g.closePath(); g.fill();
  g.restore();
  g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, 0); g.lineTo(s, 0); g.lineTo(0, s); g.closePath(); g.stroke();
  g.restore();
}
function weave(g, w, h, r, alpha = 0.06) {
  g.strokeStyle = '#000'; g.lineWidth = 0.6;
  for (let x = 0; x < w; x += 3) { g.globalAlpha = alpha * (0.4 + r() * 0.6); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
  for (let y = 0; y < h; y += 3) { g.globalAlpha = alpha * (0.4 + r() * 0.6); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  g.globalAlpha = 1;
}
function stitch(g, x, y, w, color = '#c8b898', dash = 8) {
  g.strokeStyle = color; g.lineWidth = 2; g.setLineDash([dash, dash * 0.8]);
  g.beginPath(); g.moveTo(x, y); g.lineTo(x + w, y); g.stroke(); g.setLineDash([]);
}

// ---------- materials ----------
function wood(g, w, h, r, o = {}) {
  const horiz = o.horiz !== false;
  const baseC = o.base || '#3a2a1c', dark = o.dark || '#1b110a', light = o.light || '#5d4630';
  base(g, w, h, baseC);
  for (let i = 0; i < 26; i++) {
    const p = r() * (horiz ? h : w), wd = (horiz ? w : h) * (0.05 + r() * 0.2);
    const gr = horiz ? g.createLinearGradient(0, p - wd, 0, p + wd) : g.createLinearGradient(p - wd, 0, p + wd, 0);
    const c = r.chance(0.5) ? dark : light;
    gr.addColorStop(0, rgba(c, 0)); gr.addColorStop(0.5, rgba(c, 0.25 + r() * 0.3)); gr.addColorStop(1, rgba(c, 0));
    g.fillStyle = gr;
    if (horiz) g.fillRect(0, p - wd, w, wd * 2); else g.fillRect(p - wd, 0, wd * 2, h);
  }
  const n = Math.round((horiz ? h : w) / 2.2);
  for (let i = 0; i < n; i++) {
    const p = r() * (horiz ? h : w);
    g.strokeStyle = r.chance(0.55) ? dark : light;
    g.globalAlpha = 0.06 + r() * 0.2; g.lineWidth = 0.5 + r() * 2.0;
    g.beginPath();
    const len = horiz ? w : h, amp = 1 + r() * 4, ph = r() * TAU, fr = 0.004 + r() * 0.02;
    for (let s = 0; s <= len; s += 8) {
      const q = p + Math.sin(s * fr + ph) * amp + Math.sin(s * fr * 3.7 + ph * 2) * amp * 0.4;
      if (s === 0) { if (horiz) g.moveTo(s, q); else g.moveTo(q, s); }
      else { if (horiz) g.lineTo(s, q); else g.lineTo(q, s); }
    }
    g.stroke();
  }
  g.globalAlpha = 1;
  const nk = o.knots ?? 2;
  for (let i = 0; i < nk; i++) {
    const x = r() * w, y = r() * h, rr = 4 + r() * 10;
    for (let k = 5; k >= 1; k--) {
      g.strokeStyle = rgba(dark, 0.25); g.lineWidth = 1;
      g.beginPath(); g.ellipse(x, y, rr * k * 0.5, rr * k * 0.32, 0, 0, TAU); g.stroke();
    }
    g.fillStyle = rgba(dark, 0.7);
    g.beginPath(); g.ellipse(x, y, rr * 0.5, rr * 0.3, 0, 0, TAU); g.fill();
  }
  if (o.planks) {
    const step = (horiz ? h : w) / o.planks;
    for (let i = 1; i < o.planks; i++) {
      const p = i * step;
      g.fillStyle = rgba(dark, 0.8);
      if (horiz) g.fillRect(0, p - 1.5, w, 3); else g.fillRect(p - 1.5, 0, 3, h);
      g.fillStyle = rgba(light, 0.25);
      if (horiz) g.fillRect(0, p + 1.5, w, 1.5); else g.fillRect(p + 1.5, 0, 1.5, h);
    }
  }
}
function lacquer(g, w, h, r, baseC = '#0b0b10') {
  base(g, w, h, baseC);
  for (let i = 0; i < 8; i++) {
    const y = r() * h, hh = h * (0.05 + r() * 0.2);
    const gr = g.createLinearGradient(0, y, 0, y + hh);
    gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, `rgba(180,200,255,${0.03 + r() * 0.05})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, y, w, hh);
  }
  scratches(g, w, h, r, '#9fb4d8', 60, 0.05);
  edgeDirt(g, w, h, '#000000', 0.4);
}
function cloth(g, w, h, r, baseC = '#e8e2d2') {
  base(g, w, h, baseC);
  blobs(g, w, h, r, '#b8a888', 30, Math.max(w, h) * 0.15, 0.12);
  weave(g, w, h, r, 0.05);
  const n = 6;
  for (let i = 0; i < n; i++) {
    const x = (i + 0.5) * (w / n) + (r() - 0.5) * 10;
    const gr = g.createLinearGradient(x - w / n / 2, 0, x + w / n / 2, 0);
    gr.addColorStop(0, 'rgba(0,0,0,0.12)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.08)'); gr.addColorStop(1, 'rgba(0,0,0,0.12)');
    g.fillStyle = gr; g.fillRect(x - w / n / 2, 0, w / n, h);
  }
}
function paperBase(g, w, h, r, baseC = '#e6dcc4') {
  base(g, w, h, baseC);
  blobs(g, w, h, r, '#a89468', 26, Math.max(w, h) * 0.2, 0.10);
  blobs(g, w, h, r, '#fff8e0', 18, Math.max(w, h) * 0.15, 0.10);
  speckle(g, w, h, r, '#6a5a3a', Math.round((w * h) / 900), 1.2, 0.10);
  edgeDirt(g, w, h, '#4a3a20', 0.25);
}

// ---------- text ----------
function fitText(g, text, x, y, maxW, size, weight, family, o = {}) {
  let s = size;
  g.font = F(weight, s, family);
  const w = g.measureText(text).width;
  if (w > maxW && w > 0) s = Math.max(o.min ?? 6, (s * maxW) / w);
  g.font = F(weight, s, family);
  g.fillText(text, x, y);
  return s;
}
function vtext(g, text, cx, yTop, size, gap, o = {}) {
  const chars = Array.from(text);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  let y = yTop + size * 0.5;
  for (const ch of chars) {
    g.save();
    g.translate(cx + (o.r ? (o.r() - 0.5) * (o.jitter || 0) : 0), y);
    if (o.rot !== false && VROT.has(ch)) g.rotate(Math.PI / 2);
    g.font = F(o.weight ?? 900, size, o.family || 'YujiBoku');
    if (o.stroke) { g.lineWidth = o.strokeW || size * 0.06; g.strokeStyle = o.stroke; g.strokeText(ch, 0, 0); }
    g.fillStyle = o.color || '#fff';
    g.fillText(ch, 0, 0);
    g.restore();
    y += size + gap;
  }
  return y - gap;
}
function vfit(g, text, cx, yTop, maxH, size, gapRatio, o = {}) {
  const n = Array.from(text).length;
  let s = size, gap = s * (gapRatio ?? 0.12);
  const total = n * s + (n - 1) * gap;
  if (total > maxH) { const k = maxH / total; s *= k; gap *= k; }
  return vtext(g, text, cx, yTop, s, gap, o);
}
function wearLayer(q, W, H, r, n) {
  q.save();
  q.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < n; i++) {
    q.globalAlpha = 0.3 + r() * 0.7; q.fillStyle = '#000';
    q.beginPath(); q.ellipse(r() * W, r() * H, 0.5 + r() * 2.2, 0.4 + r() * 1.4, r() * TAU, 0, TAU); q.fill();
  }
  q.globalAlpha = 0.7; q.strokeStyle = '#000'; q.lineWidth = 1;
  for (let i = 0; i < 10; i++) {
    const x = r() * W, y = r() * H;
    q.beginPath(); q.moveTo(x, y); q.lineTo(x + r() * 16 - 8, y + r() * 6 - 3); q.stroke();
  }
  q.restore();
}
function textLayer(g, text, size, weight, family, paint, o = {}) {
  g.font = F(weight, size, family);
  const tw = g.measureText(text).width, pad = size * 0.5;
  const W = Math.ceil(tw + pad * 2), H = Math.ceil(size * 1.8);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const q = c.getContext('2d');
  q.textAlign = 'center'; q.textBaseline = 'middle'; q.font = F(weight, size, family);
  const cx = W / 2, cy = H / 2;
  if (o.groove) {
    q.save();
    q.shadowColor = 'rgba(0,0,0,0.9)'; q.shadowBlur = size * 0.14; q.shadowOffsetX = size * 0.02; q.shadowOffsetY = size * 0.06;
    q.fillStyle = o.groove; q.fillText(text, cx, cy);
    q.restore();
  }
  q.fillStyle = o.gradient ? o.gradient(q, W, H) : paint;
  q.fillText(text, cx, cy);
  if (o.bevel) {
    q.save(); q.globalCompositeOperation = 'source-atop';
    const gr = q.createLinearGradient(0, cy - size * 0.5, 0, cy + size * 0.5);
    gr.addColorStop(0, 'rgba(255,255,255,0.35)'); gr.addColorStop(0.5, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.35)');
    q.fillStyle = gr; q.fillRect(0, 0, W, H); q.restore();
  }
  if (o.wear && o.r) wearLayer(q, W, H, o.r, o.wearN || 300);
  return { c, W, H };
}
function vtextLayer(g, text, size, weight, family, paint, o = {}) {
  const chars = Array.from(text), gap = o.gap ?? size * 0.12;
  const W = Math.ceil(size * 1.7), H = Math.ceil(chars.length * (size + gap) + size * 0.7);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const q = c.getContext('2d');
  q.textAlign = 'center'; q.textBaseline = 'middle';
  let y = size * 0.85;
  for (const ch of chars) {
    q.save(); q.translate(W / 2, y);
    if (VROT.has(ch)) q.rotate(Math.PI / 2);
    q.font = F(weight, size, family);
    if (o.groove) {
      q.save();
      q.shadowColor = 'rgba(0,0,0,0.9)'; q.shadowBlur = size * 0.14; q.shadowOffsetY = size * 0.05;
      q.fillStyle = o.groove; q.fillText(ch, 0, 0);
      q.restore();
    }
    q.fillStyle = paint; q.fillText(ch, 0, 0);
    q.restore();
    y += size + gap;
  }
  if (o.wear && o.r) wearLayer(q, W, H, o.r, o.wearN || 200);
  return { c, W, H };
}
function seal(g, x, y, s, ch, r, color = '#b3231c') {
  const c = document.createElement('canvas'); c.width = c.height = Math.ceil(s * 1.2);
  const q = c.getContext('2d');
  q.translate(c.width / 2, c.height / 2); q.rotate((r() - 0.5) * 0.06);
  q.fillStyle = color;
  const k = s * 0.06;
  q.beginPath();
  q.moveTo(-s / 2 + k, -s / 2); q.lineTo(s / 2 - k, -s / 2); q.lineTo(s / 2, -s / 2 + k); q.lineTo(s / 2, s / 2 - k);
  q.lineTo(s / 2 - k, s / 2); q.lineTo(-s / 2 + k, s / 2); q.lineTo(-s / 2, s / 2 - k); q.lineTo(-s / 2, -s / 2 + k);
  q.closePath(); q.fill();
  q.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 40; i++) { q.globalAlpha = 0.3 + r() * 0.5; q.fillStyle = '#000'; q.beginPath(); q.arc((r() - 0.5) * s, (r() - 0.5) * s, 0.5 + r() * 2, 0, TAU); q.fill(); }
  q.globalCompositeOperation = 'source-over'; q.globalAlpha = 1;
  q.fillStyle = '#f2e8d8'; q.textAlign = 'center'; q.textBaseline = 'middle';
  q.font = F(900, s * 0.72, 'NotoSerifJP'); q.fillText(ch, 0, s * 0.03);
  g.drawImage(c, x - c.width / 2, y - c.height / 2);
}
function sevenSeg(g, x, y, s, digit, color = '#7dff9a') {
  const segs = ({ 0: [1,1,1,1,1,1,0], 1: [0,1,1,0,0,0,0], 2: [1,1,0,1,1,0,1], 3: [1,1,1,1,0,0,1], 4: [0,1,1,0,0,1,1], 5: [1,0,1,1,0,1,1], 6: [1,0,1,1,1,1,1], 7: [1,1,1,0,0,0,0], 8: [1,1,1,1,1,1,1], 9: [1,1,1,1,0,1,1] })[digit] || [0,0,0,0,0,0,0];
  const t = s * 0.18, h = s * 0.5;
  const rects = [
    [x + t * 0.5, y, s - t, t], [x + s - t, y + t * 0.5, t, h - t], [x + s - t, y + h + t * 0.5, t, h - t],
    [x + t * 0.5, y + 2 * h, s - t, t], [x, y + h + t * 0.5, t, h - t], [x, y + t * 0.5, t, h - t], [x + t * 0.5, y + h, s - t, t],
  ];
  g.fillStyle = color;
  for (let i = 0; i < 7; i++) if (segs[i]) g.fillRect(rects[i][0], rects[i][1], rects[i][2], rects[i][3]);
}

// ---------- products ----------
function can(g, x, y, w, h, r, o = {}) {
  const body = o.body || '#c8ccd2', label = o.label || '#2a4a8a', top = o.top || '#d8dce2';
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.beginPath(); g.ellipse(x + w / 2, y + h + 2, w * 0.55, h * 0.06, 0, 0, TAU); g.fill();
  const gr = g.createLinearGradient(x, 0, x + w, 0);
  gr.addColorStop(0, shade(body, -0.35)); gr.addColorStop(0.25, body); gr.addColorStop(0.5, shade(body, 0.25)); gr.addColorStop(0.8, body); gr.addColorStop(1, shade(body, -0.4));
  g.fillStyle = gr; roundRect(g, x, y + h * 0.06, w, h * 0.88, w * 0.12); g.fill();
  g.fillStyle = top; g.beginPath(); g.ellipse(x + w / 2, y + h * 0.06, w / 2, h * 0.05, 0, 0, TAU); g.fill();
  g.fillStyle = shade(top, -0.3); g.beginPath(); g.ellipse(x + w / 2, y + h * 0.94, w / 2, h * 0.05, 0, 0, TAU); g.fill();
  g.fillStyle = label; g.fillRect(x + w * 0.05, y + h * 0.28, w * 0.9, h * 0.42);
  if (o.text) {
    g.fillStyle = o.textColor || '#f2f4f8'; g.textAlign = 'center'; g.textBaseline = 'middle';
    fitText(g, o.text, x + w / 2, y + h * 0.46, w * 0.8, h * 0.12, 700, 'NotoSansJP');
    if (o.sub) fitText(g, o.sub, x + w / 2, y + h * 0.60, w * 0.8, h * 0.07, 400, 'NotoSansJP');
  }
  const hg = g.createLinearGradient(x, 0, x + w, 0);
  hg.addColorStop(0, 'rgba(255,255,255,0)'); hg.addColorStop(0.18, 'rgba(255,255,255,0.55)'); hg.addColorStop(0.3, 'rgba(255,255,255,0.05)'); hg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = hg; roundRect(g, x, y + h * 0.06, w, h * 0.88, w * 0.12); g.fill();
  if (o.cold) for (let i = 0; i < 14; i++) {
    g.fillStyle = 'rgba(255,255,255,0.5)';
    g.beginPath(); g.arc(x + r() * w, y + h * 0.15 + r() * h * 0.7, 0.6 + r() * 1.4, 0, TAU); g.fill();
  }
}
function pet(g, x, y, w, h, r, o = {}) {
  const body = o.body || '#2a6a3a', cap = o.cap || '#e8e8e8', label = o.label || '#e8d8a8';
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.beginPath(); g.ellipse(x + w / 2, y + h + 2, w * 0.55, h * 0.05, 0, 0, TAU); g.fill();
  g.fillStyle = cap; roundRect(g, x + w * 0.32, y, w * 0.36, h * 0.08, 2); g.fill();
  g.fillStyle = shade(body, -0.1);
  g.beginPath();
  g.moveTo(x + w * 0.36, y + h * 0.08); g.lineTo(x + w * 0.36, y + h * 0.2); g.lineTo(x + w * 0.12, y + h * 0.3);
  g.lineTo(x + w * 0.12, y + h * 0.9); g.lineTo(x + w * 0.88, y + h * 0.9); g.lineTo(x + w * 0.88, y + h * 0.3);
  g.lineTo(x + w * 0.64, y + h * 0.2); g.lineTo(x + w * 0.64, y + h * 0.08); g.closePath(); g.fill();
  g.fillStyle = label; g.fillRect(x + w * 0.12, y + h * 0.38, w * 0.76, h * 0.34);
  if (o.text) { g.fillStyle = o.textColor || '#1a2a1a'; g.textAlign = 'center'; g.textBaseline = 'middle'; fitText(g, o.text, x + w / 2, y + h * 0.52, w * 0.7, h * 0.1, 700, 'NotoSansJP'); }
  const hg = g.createLinearGradient(x, 0, x + w, 0);
  hg.addColorStop(0, 'rgba(255,255,255,0)'); hg.addColorStop(0.2, 'rgba(255,255,255,0.4)'); hg.addColorStop(0.35, 'rgba(255,255,255,0.05)'); hg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = hg; g.fill();
  g.strokeStyle = 'rgba(0,0,0,0.3)'; g.lineWidth = 1; g.stroke();
}
function cup(g, x, y, w, h, r, o = {}) {
  const body = o.body || '#f0ece0', band = o.band || '#c8202a';
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.beginPath(); g.ellipse(x + w / 2, y + h + 2, w * 0.55, h * 0.05, 0, 0, TAU); g.fill();
  const bodyPath = () => { g.beginPath(); g.moveTo(x + w * 0.1, y + h * 0.12); g.lineTo(x + w * 0.9, y + h * 0.12); g.lineTo(x + w * 0.78, y + h * 0.95); g.lineTo(x + w * 0.22, y + h * 0.95); g.closePath(); };
  g.fillStyle = body; bodyPath(); g.fill();
  g.fillStyle = band;
  g.beginPath(); g.moveTo(x + w * 0.14, y + h * 0.3); g.lineTo(x + w * 0.86, y + h * 0.3); g.lineTo(x + w * 0.82, y + h * 0.62); g.lineTo(x + w * 0.18, y + h * 0.62); g.closePath(); g.fill();
  if (o.text) { g.fillStyle = o.textColor || '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; fitText(g, o.text, x + w / 2, y + h * 0.46, w * 0.6, h * 0.12, 900, 'NotoSansJP'); }
  g.fillStyle = shade(body, 0.1); g.beginPath(); g.ellipse(x + w / 2, y + h * 0.12, w * 0.42, h * 0.05, 0, 0, TAU); g.fill();
  g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 1; g.stroke();
  const hg = g.createLinearGradient(x, 0, x + w, 0);
  hg.addColorStop(0, 'rgba(255,255,255,0)'); hg.addColorStop(0.25, 'rgba(255,255,255,0.35)'); hg.addColorStop(0.4, 'rgba(255,255,255,0)'); hg.addColorStop(1, 'rgba(0,0,0,0.1)');
  g.fillStyle = hg; bodyPath(); g.fill();
  g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 1; g.stroke();
}
function paintProduct(g, x, y, w, h, r, p) {
  if (p.kind === 'can') can(g, x, y, w, h, r, p);
  else if (p.kind === 'pet') pet(g, x, y, w, h, r, p);
  else if (p.kind === 'cup') cup(g, x, y, w, h, r, p);
}

// ---------- drawings ----------
function bowl(g, cx, cy, R, r, o = {}) {
  g.fillStyle = 'rgba(0,0,0,0.4)';
  g.beginPath(); g.ellipse(cx + R * 0.06, cy + R * 0.1, R * 1.02, R * 0.98, 0, 0, TAU); g.fill();
  const rim = o.rim || '#2a2a30';
  const og = g.createRadialGradient(cx - R * 0.3, cy - R * 0.3, R * 0.1, cx, cy, R);
  og.addColorStop(0, rim); og.addColorStop(1, shade(rim, -0.4));
  g.fillStyle = og; g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.fill();
  const ir = R * 0.82;
  const bg = g.createRadialGradient(cx - ir * 0.25, cy - ir * 0.25, ir * 0.1, cx, cy, ir);
  bg.addColorStop(0, o.brothLight || '#c89040'); bg.addColorStop(0.6, o.broth || '#8a5a20'); bg.addColorStop(1, o.brothDark || '#4a2a10');
  g.fillStyle = bg; g.beginPath(); g.arc(cx, cy, ir, 0, TAU); g.fill();
  for (let i = 0; i < 40; i++) {
    const a = r() * TAU, d = Math.sqrt(r()) * ir * 0.9;
    g.fillStyle = `rgba(255,220,140,${0.15 + r() * 0.3})`;
    g.beginPath(); g.ellipse(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 1 + r() * 3, 1 + r() * 2, r() * TAU, 0, TAU); g.fill();
  }
  g.lineCap = 'round';
  for (let i = 0; i < 90; i++) {
    const a = r() * TAU, d = Math.sqrt(r()) * ir * 0.85;
    let px = cx + Math.cos(a) * d, py = cy + Math.sin(a) * d;
    g.strokeStyle = `rgba(${(230 + r() * 20) | 0},${(200 + r() * 30) | 0},${(120 + r() * 40) | 0},${0.5 + r() * 0.4})`;
    g.lineWidth = 1.2 + r() * 1.6;
    g.beginPath(); g.moveTo(px, py);
    const segs = 3 + ((r() * 4) | 0);
    for (let s = 0; s < segs; s++) {
      const nx = px + (r() - 0.5) * 14, ny = py + (r() - 0.5) * 14;
      g.quadraticCurveTo(px + (r() - 0.5) * 10, py + (r() - 0.5) * 10, nx, ny);
      px = nx; py = ny;
    }
    g.stroke();
  }
  const nch = o.chashu ?? 2;
  for (let i = 0; i < nch; i++) {
    const a = -0.6 + i * 0.9 + (r() - 0.5) * 0.3, d = ir * 0.45;
    const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d, cr = ir * 0.26;
    g.save(); g.translate(x, y); g.rotate(r() * TAU);
    g.fillStyle = '#e8c8b0'; g.beginPath(); g.arc(0, 0, cr, 0, TAU); g.fill();
    g.strokeStyle = '#a86848'; g.lineWidth = cr * 0.12; g.stroke();
    g.strokeStyle = 'rgba(255,240,220,0.8)'; g.lineWidth = cr * 0.08;
    g.beginPath();
    for (let t = 0; t < TAU * 1.6; t += 0.2) { const rr = cr * 0.7 * (1 - t / (TAU * 1.8)); const xx = Math.cos(t) * rr, yy = Math.sin(t) * rr; if (t === 0) g.moveTo(xx, yy); else g.lineTo(xx, yy); }
    g.stroke();
    g.fillStyle = 'rgba(180,120,90,0.5)'; g.beginPath(); g.arc(0, 0, cr * 0.35, 0, TAU); g.fill();
    g.restore();
  }
  const neg = o.egg ?? 1;
  for (let i = 0; i < neg; i++) {
    const a = 2.2 + i * 1.2, d = ir * 0.5;
    const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
    g.save(); g.translate(x, y); g.rotate(r() * TAU);
    g.fillStyle = '#f4f0e0'; g.beginPath(); g.ellipse(0, 0, ir * 0.2, ir * 0.14, 0, 0, TAU); g.fill();
    g.fillStyle = '#e89020'; g.beginPath(); g.ellipse(0, 0, ir * 0.1, ir * 0.07, 0, 0, TAU); g.fill();
    g.fillStyle = 'rgba(255,220,120,0.6)'; g.beginPath(); g.ellipse(-ir * 0.03, -ir * 0.02, ir * 0.04, ir * 0.025, 0, 0, TAU); g.fill();
    g.restore();
  }
  if (o.nori !== false) {
    g.save(); g.translate(cx - ir * 0.55, cy - ir * 0.45); g.rotate(-0.4);
    g.fillStyle = '#1a2a18'; g.fillRect(-ir * 0.18, -ir * 0.28, ir * 0.36, ir * 0.56);
    g.fillStyle = 'rgba(60,90,50,0.5)';
    for (let i = 0; i < 20; i++) g.fillRect(-ir * 0.18 + r() * ir * 0.36, -ir * 0.28 + r() * ir * 0.56, 2, 2);
    g.restore();
  }
  for (let i = 0; i < 40; i++) {
    const a = r() * TAU, d = Math.sqrt(r()) * ir * 0.8;
    g.strokeStyle = `rgba(${(80 + r() * 60) | 0},${(160 + r() * 60) | 0},${(60 + r() * 40) | 0},0.9)`;
    g.lineWidth = 1.5;
    g.beginPath(); g.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 1.5 + r() * 2, 0, TAU); g.stroke();
  }
  const hg = g.createRadialGradient(cx - ir * 0.3, cy - ir * 0.35, 0, cx - ir * 0.3, cy - ir * 0.35, ir * 0.7);
  hg.addColorStop(0, 'rgba(255,255,255,0.25)'); hg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = hg; g.beginPath(); g.arc(cx, cy, ir, 0, TAU); g.fill();
}
function koi(g, cx, cy, len, ang, r, o = {}) {
  g.save(); g.translate(cx, cy); g.rotate(ang);
  const body = o.body || '#e86020', patch = o.patch || '#f4f0e8';
  g.fillStyle = body;
  g.beginPath();
  g.moveTo(len * 0.5, 0);
  g.bezierCurveTo(len * 0.35, -len * 0.18, -len * 0.1, -len * 0.16, -len * 0.35, -len * 0.06);
  g.lineTo(-len * 0.5, -len * 0.16); g.lineTo(-len * 0.42, 0); g.lineTo(-len * 0.5, len * 0.16); g.lineTo(-len * 0.35, len * 0.06);
  g.bezierCurveTo(-len * 0.1, len * 0.16, len * 0.35, len * 0.18, len * 0.5, 0);
  g.closePath(); g.fill();
  g.fillStyle = patch;
  g.beginPath(); g.ellipse(len * 0.15, -len * 0.02, len * 0.12, len * 0.08, 0.3, 0, TAU); g.fill();
  g.beginPath(); g.ellipse(-len * 0.15, len * 0.03, len * 0.1, len * 0.07, -0.4, 0, TAU); g.fill();
  g.fillStyle = '#101014'; g.beginPath(); g.arc(len * 0.38, -len * 0.04, len * 0.025, 0, TAU); g.fill();
  g.fillStyle = shade(body, -0.15);
  g.beginPath(); g.ellipse(len * 0.05, -len * 0.14, len * 0.1, len * 0.05, -0.5, 0, TAU); g.fill();
  g.beginPath(); g.ellipse(len * 0.05, len * 0.14, len * 0.1, len * 0.05, 0.5, 0, TAU); g.fill();
  g.restore();
}
function firework(g, cx, cy, rad, r, color) {
  const n = 40 + ((r() * 30) | 0);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + r() * 0.05, l = rad * (0.6 + r() * 0.4);
    g.strokeStyle = color; g.globalAlpha = 0.5 + r() * 0.5; g.lineWidth = 1 + r() * 1.5;
    g.beginPath(); g.moveTo(cx + Math.cos(a) * rad * 0.1, cy + Math.sin(a) * rad * 0.1); g.lineTo(cx + Math.cos(a) * l, cy + Math.sin(a) * l); g.stroke();
    g.fillStyle = color; g.beginPath(); g.arc(cx + Math.cos(a) * l, cy + Math.sin(a) * l, 1 + r() * 2, 0, TAU); g.fill();
  }
  g.globalAlpha = 1;
}
function cat(g, cx, cy, s, r, color = '#1a1a20') {
  g.save(); g.translate(cx, cy); g.fillStyle = color;
  g.beginPath(); g.ellipse(0, s * 0.25, s * 0.32, s * 0.4, 0, 0, TAU); g.fill();
  g.beginPath(); g.arc(0, -s * 0.25, s * 0.24, 0, TAU); g.fill();
  g.beginPath(); g.moveTo(-s * 0.2, -s * 0.38); g.lineTo(-s * 0.14, -s * 0.62); g.lineTo(-s * 0.04, -s * 0.42); g.closePath(); g.fill();
  g.beginPath(); g.moveTo(s * 0.2, -s * 0.38); g.lineTo(s * 0.14, -s * 0.62); g.lineTo(s * 0.04, -s * 0.42); g.closePath(); g.fill();
  g.strokeStyle = color; g.lineWidth = s * 0.08; g.lineCap = 'round';
  g.beginPath(); g.moveTo(s * 0.28, s * 0.45); g.quadraticCurveTo(s * 0.6, s * 0.3, s * 0.5, -s * 0.1); g.stroke();
  g.restore();
}
function singer(g, cx, cy, s, r, color = '#12081a') {
  g.save(); g.translate(cx, cy); g.fillStyle = color;
  g.beginPath(); g.arc(0, -s * 0.55, s * 0.14, 0, TAU); g.fill();
  g.beginPath(); g.ellipse(0, -s * 0.62, s * 0.16, s * 0.1, 0, 0, TAU); g.fill();
  g.beginPath(); g.moveTo(-s * 0.1, -s * 0.42); g.lineTo(s * 0.1, -s * 0.42); g.lineTo(s * 0.28, s * 0.5); g.lineTo(-s * 0.28, s * 0.5); g.closePath(); g.fill();
  g.strokeStyle = color; g.lineWidth = s * 0.06; g.lineCap = 'round';
  g.beginPath(); g.moveTo(s * 0.08, -s * 0.35); g.quadraticCurveTo(s * 0.25, -s * 0.45, s * 0.22, -s * 0.6); g.stroke();
  g.beginPath(); g.arc(s * 0.22, -s * 0.62, s * 0.05, 0, TAU); g.fill();
  g.restore();
}
function mon(g, cx, cy, s, color = '#f0e8d8') {
  g.save(); g.translate(cx, cy);
  g.strokeStyle = color; g.lineWidth = s * 0.05;
  g.beginPath(); g.arc(0, 0, s * 0.48, 0, TAU); g.stroke();
  g.fillStyle = color;
  for (let i = 0; i < 3; i++) {
    g.save(); g.rotate((i * TAU) / 3 - Math.PI / 2);
    g.beginPath(); g.moveTo(0, -s * 0.05); g.quadraticCurveTo(s * 0.16, -s * 0.2, 0, -s * 0.4); g.quadraticCurveTo(-s * 0.16, -s * 0.2, 0, -s * 0.05); g.fill();
    g.restore();
  }
  g.beginPath(); g.arc(0, 0, s * 0.06, 0, TAU); g.fill();
  g.restore();
}
function bike(g, x, y, s, color = '#101014') {
  g.save(); g.translate(x, y); g.strokeStyle = color; g.fillStyle = color; g.lineWidth = s * 0.06; g.lineCap = 'round';
  g.beginPath(); g.arc(-s * 0.3, s * 0.2, s * 0.18, 0, TAU); g.stroke();
  g.beginPath(); g.arc(s * 0.3, s * 0.2, s * 0.18, 0, TAU); g.stroke();
  g.beginPath(); g.moveTo(-s * 0.3, s * 0.2); g.lineTo(-s * 0.05, -s * 0.1); g.lineTo(s * 0.15, s * 0.2); g.lineTo(-s * 0.3, s * 0.2);
  g.moveTo(-s * 0.05, -s * 0.1); g.lineTo(s * 0.3, s * 0.2); g.moveTo(s * 0.15, s * 0.2); g.lineTo(s * 0.05, -s * 0.25); g.stroke();
  g.beginPath(); g.moveTo(s * 0.05, -s * 0.25); g.lineTo(s * 0.18, -s * 0.3); g.stroke();
  g.restore();
}
function arrow(g, x, y, w, h, dir, color = '#fff') {
  g.save(); g.translate(x, y); if (dir < 0) g.scale(-1, 1);
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(-w / 2, -h * 0.18); g.lineTo(w * 0.1, -h * 0.18); g.lineTo(w * 0.1, -h * 0.4); g.lineTo(w / 2, 0);
  g.lineTo(w * 0.1, h * 0.4); g.lineTo(w * 0.1, h * 0.18); g.lineTo(-w / 2, h * 0.18); g.closePath(); g.fill();
  g.restore();
}
function bolt(g, x, y, s, color = '#101014') {
  g.save(); g.translate(x, y); g.fillStyle = color;
  g.beginPath(); g.moveTo(s * 0.1, -s * 0.5); g.lineTo(-s * 0.25, s * 0.05); g.lineTo(-s * 0.02, s * 0.05); g.lineTo(-s * 0.1, s * 0.5); g.lineTo(s * 0.25, -s * 0.05); g.lineTo(s * 0.02, -s * 0.05); g.closePath(); g.fill();
  g.restore();
}
function waves(g, x0, y0, w, h, color, r) {
  const rows = 3, cols = Math.ceil(w / 24);
  g.strokeStyle = color; g.lineWidth = 2;
  for (let row = 0; row < rows; row++) {
    const y = y0 + (row * h) / rows;
    for (let col = 0; col < cols; col++) {
      const x = x0 + col * 24 + (row % 2) * 12;
      g.beginPath(); g.arc(x, y, 12, Math.PI, TAU); g.stroke();
      g.beginPath(); g.arc(x, y, 8, Math.PI, TAU); g.stroke();
    }
  }
}

// ---------- composite painters ----------
function noren(g, w, h, r, o) {
  const panels = o.panels, gap = o.gap ?? 8;
  const pw = (w - gap * (panels - 1)) / panels;
  base(g, w, h, '#080608');
  for (let i = 0; i < panels; i++) {
    const x0 = i * (pw + gap);
    g.save(); g.beginPath(); g.rect(x0, 0, pw, h); g.clip();
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, shade(o.color, 0.12)); gr.addColorStop(0.5, o.color);
    gr.addColorStop(0.85, shade(o.color, -0.15)); gr.addColorStop(1, shade(o.color, -0.45));
    g.fillStyle = gr; g.fillRect(x0, 0, pw, h);
    const folds = 3;
    for (let f = 0; f < folds; f++) {
      const fx = x0 + ((f + 0.5) * pw) / folds, fw = pw / folds;
      const fg = g.createLinearGradient(fx - fw / 2, 0, fx + fw / 2, 0);
      fg.addColorStop(0, 'rgba(0,0,0,0.22)'); fg.addColorStop(0.5, 'rgba(255,255,255,0.07)'); fg.addColorStop(1, 'rgba(0,0,0,0.22)');
      g.fillStyle = fg; g.fillRect(fx - fw / 2, 0, fw, h);
    }
    weave(g, w, h, r, 0.04);
    blobs(g, w, h, r, '#ffffff', 5, pw * 0.4, 0.05);
    const dg = g.createLinearGradient(0, h * 0.82, 0, h);
    dg.addColorStop(0, 'rgba(20,14,10,0)'); dg.addColorStop(1, 'rgba(20,14,10,0.4)');
    g.fillStyle = dg; g.fillRect(x0, h * 0.82, pw, h * 0.18);
    stitch(g, x0 + 8, h - 14, pw - 16, o.thread || '#d8c8a8');
    stitch(g, x0 + 8, 12, pw - 16, o.thread || '#d8c8a8');
    if (o.waves) waves(g, x0, h * 0.78, pw, h * 0.2, o.waveColor || 'rgba(240,240,220,0.5)', r);
    const ch = o.char ? o.char(i) : null;
    if (ch) {
      const cxp = x0 + pw / 2, cyp = h * 0.48;
      if (o.circle && o.circle(i)) {
        g.fillStyle = o.circleColor || '#f0e8d8';
        g.beginPath(); g.arc(cxp, cyp, Math.min(pw, h) * 0.28, 0, TAU); g.fill();
        const tl = vtextLayer(g, ch, Math.min(pw, h) * 0.34, 900, o.family || 'YujiBoku', o.circleInk || o.color, { r, wear: true, wearN: 120 });
        g.drawImage(tl.c, cxp - tl.W / 2, cyp - tl.H / 2);
      } else {
        const tl = vtextLayer(g, ch, Math.min(pw * 0.55, h * 0.4), 900, o.family || 'YujiBoku', o.ink || '#f0e8d8', { r, wear: true, wearN: 160 });
        g.drawImage(tl.c, cxp - tl.W / 2, cyp - tl.H / 2);
      }
    }
    if (o.crest && o.crest(i)) mon(g, x0 + pw / 2, h * 0.48, Math.min(pw, h) * 0.5, o.ink || '#f0e8d8');
    g.restore();
  }
  const tg = g.createLinearGradient(0, 0, 0, h * 0.08);
  tg.addColorStop(0, 'rgba(0,0,0,0.5)'); tg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = tg; g.fillRect(0, 0, w, h * 0.08);
  age(g, w, h, r, { dirt: 0.3, dirtColor: '#1a120c' });
}
function lantern(g, w, h, r, o) {
  base(g, w, h, o.color);
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, shade(o.color, -0.35)); gr.addColorStop(0.25, shade(o.color, 0.05));
  gr.addColorStop(0.5, shade(o.color, 0.25)); gr.addColorStop(0.75, shade(o.color, 0.05)); gr.addColorStop(1, shade(o.color, -0.35));
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  speckle(g, w, h, r, '#ffffff', Math.round((w * h) / 600), 1, 0.05);
  blobs(g, w, h, r, '#000000', 20, w * 0.1, 0.06);
  const ribs = o.ribs ?? 14;
  for (let i = 1; i < ribs; i++) {
    const y = (i * h) / ribs;
    g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
    g.strokeStyle = 'rgba(255,255,255,0.15)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, y + 2); g.lineTo(w, y + 2); g.stroke();
  }
  const sg = g.createLinearGradient(0, 0, w, 0);
  sg.addColorStop(0, 'rgba(0,0,0,0.5)'); sg.addColorStop(0.04, 'rgba(0,0,0,0)'); sg.addColorStop(0.96, 'rgba(0,0,0,0)'); sg.addColorStop(1, 'rgba(0,0,0,0.5)');
  g.fillStyle = sg; g.fillRect(0, 0, w, h);
  if (o.text) {
    const size = o.size ?? h * 0.16;
    for (const cx of [w * 0.25, w * 0.75]) {
      const tl = vtextLayer(g, o.text, size, 900, o.family || 'YujiBoku', o.ink || '#101014', { r, wear: false, gap: size * 0.1 });
      g.drawImage(tl.c, cx - tl.W / 2, h * 0.5 - tl.H / 2);
    }
  }
  if (o.bands) {
    g.fillStyle = o.bandColor || '#a3120f';
    g.fillRect(0, 0, w, h * 0.1); g.fillRect(0, h * 0.9, w, h * 0.1);
    g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(0, h * 0.1, w, 3); g.fillRect(0, h * 0.9 - 3, w, 3);
  }
  blobs(g, w, h, r, '#3a2a18', 14, w * 0.08, 0.08);
  vignette(g, w, h, 0.2);
}
function vending(g, w, h, r, o) {
  base(g, w, h, o.body);
  const bg = g.createLinearGradient(0, 0, w, 0);
  bg.addColorStop(0, shade(o.body, -0.2)); bg.addColorStop(0.3, o.body); bg.addColorStop(0.7, shade(o.body, 0.08)); bg.addColorStop(1, shade(o.body, -0.25));
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(0,0,0,0.4)'; g.lineWidth = 2; g.strokeRect(10, 10, w - 20, h - 20);
  screw(g, 24, 24, 6); screw(g, w - 24, 24, 6); screw(g, 24, h - 24, 6); screw(g, w - 24, h - 24, 6);
  const hy = 150;
  const hg = g.createLinearGradient(0, 0, 0, hy);
  hg.addColorStop(0, shade(o.header, -0.1)); hg.addColorStop(1, shade(o.header, 0.15));
  g.fillStyle = hg; g.fillRect(0, 0, w, hy);
  g.fillStyle = o.headerInk || '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  fitText(g, o.title, w / 2, 55, w - 60, 52, 900, 'NotoSansJP');
  fitText(g, o.subtitle, w / 2, 110, w - 60, 30, 700, 'NotoSansJP');
  g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(0, hy, w, 4);
  const wx = 40, wy = 170, ww = w - 80, wh = 590;
  const wg = g.createLinearGradient(0, wy, 0, wy + wh);
  wg.addColorStop(0, shade(o.window, -0.1)); wg.addColorStop(0.5, o.window); wg.addColorStop(1, shade(o.window, -0.15));
  g.fillStyle = wg; g.fillRect(wx, wy, ww, wh);
  for (let i = 0; i < 3; i++) {
    const tx = wx + ww * (0.2 + i * 0.3);
    const tg = g.createLinearGradient(tx - 8, 0, tx + 8, 0);
    tg.addColorStop(0, 'rgba(255,255,255,0)'); tg.addColorStop(0.5, 'rgba(255,255,255,0.5)'); tg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = tg; g.fillRect(tx - 8, wy, 16, wh);
  }
  const rows = 3, cols = 9, cw = ww / cols, ch = wh / rows;
  for (let row = 0; row < rows; row++) {
    const sy = wy + row * ch;
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(wx, sy + ch - 8, ww, 8);
    g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(wx, sy + ch - 10, ww, 2);
    for (let col = 0; col < cols; col++) {
      const cx = wx + col * cw;
      const prod = o.products[(row * cols + col) % o.products.length];
      paintProduct(g, cx + cw * 0.12, sy + ch * 0.12, cw * 0.76, ch * 0.62, r, prod);
      g.fillStyle = o.tag || '#f0e8d0'; g.fillRect(cx + cw * 0.1, sy + ch * 0.76, cw * 0.8, ch * 0.1);
      g.fillStyle = '#101014'; g.textAlign = 'center'; g.textBaseline = 'middle';
      fitText(g, prod.price, cx + cw / 2, sy + ch * 0.81, cw * 0.7, ch * 0.07, 700, 'NotoSansJP');
      const by = sy + ch * 0.88;
      g.fillStyle = prod.warm ? o.warmBtn : o.coldBtn;
      roundRect(g, cx + cw * 0.2, by, cw * 0.6, ch * 0.08, 3); g.fill();
      g.fillStyle = '#fff';
      fitText(g, prod.warm ? 'あたたかい' : 'つめたい', cx + cw / 2, by + ch * 0.04, cw * 0.55, ch * 0.05, 700, 'NotoSansJP');
    }
  }
  g.strokeStyle = 'rgba(0,0,0,0.6)'; g.lineWidth = 6; g.strokeRect(wx, wy, ww, wh);
  g.strokeStyle = 'rgba(255,255,255,0.2)'; g.lineWidth = 2; g.strokeRect(wx + 4, wy + 4, ww - 8, wh - 8);
  const gg = g.createLinearGradient(wx, wy, wx + ww, wy + wh);
  gg.addColorStop(0, 'rgba(255,255,255,0.12)'); gg.addColorStop(0.4, 'rgba(255,255,255,0.02)'); gg.addColorStop(1, 'rgba(255,255,255,0.08)');
  g.fillStyle = gg; g.fillRect(wx, wy, ww, wh);
  const cy0 = 780, cy1 = 1000;
  g.fillStyle = shade(o.body, -0.15); g.fillRect(0, cy0, w, cy1 - cy0);
  g.strokeStyle = 'rgba(0,0,0,0.4)'; g.lineWidth = 2; g.beginPath(); g.moveTo(0, cy0); g.lineTo(w, cy0); g.stroke();
  g.fillStyle = '#2a2d33'; roundRect(g, 60, cy0 + 30, 120, 70, 6); g.fill();
  g.fillStyle = '#0a0a0c'; g.fillRect(80, cy0 + 50, 80, 8);
  g.fillStyle = '#c8c8c8'; g.textAlign = 'center'; fitText(g, '100円', 120, cy0 + 90, 100, 18, 700, 'NotoSansJP');
  g.fillStyle = '#2a2d33'; roundRect(g, 220, cy0 + 30, 140, 70, 6); g.fill();
  g.fillStyle = '#0a0a0c'; g.fillRect(240, cy0 + 50, 100, 10);
  g.fillStyle = '#c8c8c8'; fitText(g, '紙幣', 290, cy0 + 90, 100, 18, 700, 'NotoSansJP');
  g.fillStyle = '#0a140a'; roundRect(g, 400, cy0 + 30, 160, 70, 6); g.fill();
  g.strokeStyle = '#3a4a3a'; g.lineWidth = 2; g.stroke();
  sevenSeg(g, 430, cy0 + 45, 40, 0, '#7dff9a');
  g.fillStyle = '#7dff9a'; g.textAlign = 'left'; fitText(g, '円', 500, cy0 + 65, 40, 20, 700, 'NotoSansJP');
  g.fillStyle = '#8a8f96'; roundRect(g, 60, cy0 + 130, 60, 90, 8); g.fill();
  g.fillStyle = '#c8c8c8'; roundRect(g, 70, cy0 + 140, 40, 30, 4); g.fill();
  g.fillStyle = '#2a2d33'; fitText(g, 'おつり', 90, cy0 + 200, 80, 16, 700, 'NotoSansJP');
  g.fillStyle = 'rgba(255,255,255,0.7)'; g.textAlign = 'left';
  fitText(g, '1. 値段を選ぶ  2. 投入  3. 取り出す', 220, cy0 + 150, w - 260, 20, 400, 'NotoSansJP');
  fitText(g, '両替機は店員にお尋ねください', 220, cy0 + 185, w - 260, 18, 400, 'NotoSansJP');
  const fy = 1010, fh = 120;
  g.fillStyle = '#0a0a0c'; roundRect(g, 60, fy, w - 120, fh, 10); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.06)'; roundRect(g, 70, fy + 10, w - 140, fh - 20, 8); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.5)'; g.textAlign = 'center';
  fitText(g, '押す', w / 2, fy + fh / 2, 200, 28, 700, 'NotoSansJP');
  const st = [['#e8c840', '月見'], ['#40a0e8', '雨音'], ['#e860a0', '電脳']];
  for (let i = 0; i < st.length; i++) {
    g.save(); g.translate(w - 90 - i * 70, h - 40); g.rotate((r() - 0.5) * 0.3);
    g.fillStyle = st[i][0]; g.fillRect(-25, -15, 50, 30);
    g.fillStyle = '#101014'; g.textAlign = 'center'; fitText(g, st[i][1], 0, 0, 44, 14, 700, 'NotoSansJP');
    g.restore();
  }
  streaks(g, w, h, r, '#1a1410', 20, 0.1, true);
  scratches(g, w, h, r, '#c8c8c8', 40, 0.05);
  edgeDirt(g, w, h, '#000000', 0.3);
  vignette(g, w, h, 0.2);
}

const DRINKS = [
  { kind: 'can', body: '#c83030', label: '#f0e8d0', text: '月見コーラ', price: '130', cold: true },
  { kind: 'can', body: '#2a6ac8', label: '#f0e8d0', text: '雨音水', price: '130', cold: true },
  { kind: 'pet', body: '#2a8a4a', label: '#e8d8a8', text: 'みどり茶', price: '160', cold: true, cap: '#e8e8e8' },
  { kind: 'can', body: '#8a5a2a', label: '#f0e0c0', text: '霧島コーヒー', price: '160', warm: true },
  { kind: 'pet', body: '#c8a020', label: '#f0e8d0', text: '雪見ソーダ', price: '130', cold: true, cap: '#c8202a' },
  { kind: 'can', body: '#e8e8e8', label: '#2a6ac8', text: '夜光ビール', price: '160', cold: true },
  { kind: 'pet', body: '#e8e0d0', label: '#c8a0a0', text: '猫舌ミルク', price: '160', cold: true, cap: '#e8e8e8' },
  { kind: 'can', body: '#2ac8a0', label: '#101014', text: '電脳エナジー', price: '160', cold: true },
  { kind: 'pet', body: '#c86020', label: '#f0e8d0', text: '金時カフェオレ', price: '160', warm: true, cap: '#8a5a2a' },
];
const COFFEES = [
  { kind: 'can', body: '#3a2418', label: '#d8b070', text: '霧島珈琲', price: '130', warm: true },
  { kind: 'can', body: '#5a3a20', label: '#f0e0c0', text: '眠らない', price: '130', warm: true },
  { kind: 'can', body: '#2a1a10', label: '#c8a060', text: '深煎り', price: '160', warm: true },
  { kind: 'can', body: '#8a6a40', label: '#f0e8d0', text: 'ミルクコーヒー', price: '160', warm: true },
  { kind: 'can', body: '#1a1008', label: '#e8c880', text: 'ブラック', price: '130', warm: true },
  { kind: 'can', body: '#6a4a2a', label: '#f0e0c0', text: 'カフェオレ', price: '160', warm: true },
  { kind: 'can', body: '#4a2a18', label: '#d8b070', text: '微糖', price: '130', warm: true },
  { kind: 'can', body: '#2a1a10', label: '#c8a060', text: '濃い目', price: '160', warm: true },
  { kind: 'can', body: '#8a5a2a', label: '#f0e8d0', text: '霧島深煎', price: '160', warm: true },
];
const RAMEN = [
  { kind: 'cup', body: '#f0ece0', band: '#c8202a', text: '醤油ラーメン', price: '130' },
  { kind: 'cup', body: '#f0ece0', band: '#2a6ac8', text: '味噌ラーメン', price: '130' },
  { kind: 'can', body: '#c8a020', label: '#f0e8d0', text: 'ラーメン缶', price: '160', warm: true },
  { kind: 'cup', body: '#f0ece0', band: '#2a8a4a', text: '塩ラーメン', price: '130' },
  { kind: 'can', body: '#8a2a2a', label: '#f0e0c0', text: 'つけ麺缶', price: '160', warm: true },
  { kind: 'cup', body: '#f0ece0', band: '#c86020', text: '辛味噌', price: '130' },
  { kind: 'can', body: '#2a4a8a', label: '#f0e8d0', text: '餃子缶', price: '160', warm: true },
  { kind: 'cup', body: '#f0ece0', band: '#c8202a', text: '特製つけ麺', price: '160' },
  { kind: 'can', body: '#1a1a20', label: '#e8c840', text: '二十四時', price: '160', warm: true },
];

export const PAPER = [
  // ================= wood & shop signs =================
  {
    name: 'w_ramen', w: 1500, h: 300,
    draw(g, w, h, r) {
      wood(g, w, h, r, { base: '#2e2016', dark: '#150d08', light: '#4a3524', horiz: true, planks: 3, knots: 3 });
      g.strokeStyle = 'rgba(0,0,0,0.6)'; g.lineWidth = 8; g.strokeRect(4, 4, w - 8, h - 8);
      g.strokeStyle = 'rgba(180,140,90,0.15)'; g.lineWidth = 2; g.strokeRect(10, 10, w - 20, h - 20);
      const tl = textLayer(g, '麺処 雨音', 190, 900, 'YujiBoku', '#e8dcc0', { groove: '#0a0604', r, wear: true, wearN: 500 });
      g.drawImage(tl.c, w * 0.5 - tl.W / 2, h * 0.5 - tl.H / 2);
      seal(g, w * 0.5 + 470, h * 0.5 + 20, 110, '雨', r);
      screw(g, 30, 30, 7); screw(g, w - 30, 30, 7); screw(g, 30, h - 30, 7); screw(g, w - 30, h - 30, 7);
      age(g, w, h, r, { dirt: 0.35 });
    },
  },
  {
    name: 'w_cha', w: 700, h: 240,
    draw(g, w, h, r) {
      lacquer(g, w, h, r, '#0a0a0e');
      g.strokeStyle = '#b8923a'; g.lineWidth = 4; g.strokeRect(14, 14, w - 28, h - 28);
      g.strokeStyle = 'rgba(255,220,140,0.4)'; g.lineWidth = 1; g.strokeRect(20, 20, w - 40, h - 40);
      const tl = textLayer(g, '茶舗 みどり', 120, 900, 'NotoSerifJP', '#d8b050', {
        r, wear: true, wearN: 200, bevel: true,
        gradient: (q, W, H) => { const gr = q.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#f0d888'); gr.addColorStop(0.5, '#c89838'); gr.addColorStop(1, '#8a6020'); return gr; },
      });
      g.drawImage(tl.c, w / 2 - tl.W / 2, h / 2 - tl.H / 2);
      screw(g, 26, 26, 5); screw(g, w - 26, 26, 5); screw(g, 26, h - 26, 5); screw(g, w - 26, h - 26, 5);
      age(g, w, h, r, { dirt: 0.2, scratchColor: '#d8c080' });
    },
  },
  {
    name: 'w_wagashi', w: 760, h: 240,
    draw(g, w, h, r) {
      wood(g, w, h, r, { base: '#c8b48c', dark: '#8a744e', light: '#e0d0a8', horiz: true, planks: 2, knots: 2 });
      const tl = textLayer(g, '和菓子 つきよ', 110, 900, 'YujiBoku', '#1a1410', { r, wear: true, wearN: 150, groove: 'rgba(0,0,0,0.25)' });
      g.drawImage(tl.c, w / 2 - tl.W / 2, h / 2 - tl.H / 2);
      screw(g, 24, 24, 5); screw(g, w - 24, 24, 5); screw(g, 24, h - 24, 5); screw(g, w - 24, h - 24, 5);
      age(g, w, h, r, { dirt: 0.25 });
    },
  },
  {
    name: 'w_yu', w: 860, h: 260,
    draw(g, w, h, r) {
      wood(g, w, h, r, { base: '#1a2a4a', dark: '#0c1428', light: '#2e4470', horiz: true, planks: 3, knots: 2 });
      g.save(); g.translate(70, h / 2);
      g.strokeStyle = '#e8ecf0'; g.lineWidth = 5;
      g.beginPath(); g.arc(0, 0, 34, 0, TAU); g.stroke();
      for (let i = -1; i <= 1; i++) {
        g.beginPath();
        for (let t = 0; t <= 1; t += 0.05) { const y = -20 + t * 40, x = i * 14 + Math.sin(t * Math.PI * 2) * 4; if (t === 0) g.moveTo(x, y); else g.lineTo(x, y); }
        g.stroke();
      }
      g.restore();
      const tl = textLayer(g, '銭湯 松の湯', 130, 900, 'NotoSerifJP', '#e8ecf0', { r, wear: true, wearN: 260, groove: '#060a14' });
      g.drawImage(tl.c, w * 0.56 - tl.W / 2, h / 2 - tl.H / 2);
      screw(g, 24, 24, 5); screw(g, w - 24, 24, 5); screw(g, 24, h - 24, 5); screw(g, w - 24, h - 24, 5);
      age(g, w, h, r, { dirt: 0.3 });
    },
  },
  {
    name: 'w_kosho', w: 700, h: 220,
    draw(g, w, h, r) {
      wood(g, w, h, r, { base: '#241812', dark: '#100a06', light: '#3a2a1c', horiz: true, planks: 2, knots: 3 });
      const tl = textLayer(g, '古書店 燈火', 110, 900, 'YujiBoku', '#e0d8c8', { r, wear: true, wearN: 220, groove: '#080402' });
      g.drawImage(tl.c, w / 2 - tl.W / 2, h / 2 - tl.H / 2);
      screw(g, 22, 22, 5); screw(g, w - 22, 22, 5); screw(g, 22, h - 22, 5); screw(g, w - 22, h - 22, 5);
      age(g, w, h, r, { dirt: 0.4 });
    },
  },
  {
    name: 'w_kasa', w: 640, h: 220,
    draw(g, w, h, r) {
      lacquer(g, w, h, r, '#3a0a08');
      g.strokeStyle = 'rgba(240,220,180,0.35)'; g.lineWidth = 3; g.strokeRect(12, 12, w - 24, h - 24);
      const tl = textLayer(g, '和傘 しぐれ', 110, 900, 'YujiBoku', '#f0e0c0', { r, wear: true, wearN: 200, groove: '#1a0402' });
      g.drawImage(tl.c, w / 2 - tl.W / 2, h / 2 - tl.H / 2);
      screw(g, 22, 22, 5); screw(g, w - 22, 22, 5); screw(g, 22, h - 22, 5); screw(g, w - 22, h - 22, 5);
      age(g, w, h, r, { dirt: 0.25 });
    },
  },
  {
    name: 'w_sakagura', w: 760, h: 240,
    draw(g, w, h, r) {
      wood(g, w, h, r, { base: '#a8845a', dark: '#6a4e30', light: '#c8a878', horiz: true, planks: 3, knots: 3 });
      const tl = textLayer(g, '酒蔵 霧島屋', 120, 900, 'NotoSerifJP', '#14100c', { r, wear: true, wearN: 180, groove: 'rgba(0,0,0,0.3)' });
      g.drawImage(tl.c, w / 2 - tl.W / 2, h / 2 - tl.H / 2);
      screw(g, 24, 24, 5); screw(g, w - 24, 24, 5); screw(g, 24, h - 24, 5); screw(g, w - 24, h - 24, 5);
      age(g, w, h, r, { dirt: 0.3 });
    },
  },
  {
    name: 'w_tofu', w: 260, h: 620,
    draw(g, w, h, r) {
      cloth(g, w, h, r, '#e8e2d2');
      const tl = vtextLayer(g, '豆腐', 150, 900, 'NotoSerifJP', '#1a3a7a', { r, wear: true, wearN: 200, gap: 40 });
      g.drawImage(tl.c, w / 2 - tl.W / 2, 80);
      stitch(g, 20, 30, w - 40, '#b8a888'); stitch(g, 20, h - 30, w - 40, '#b8a888');
      const dg = g.createLinearGradient(0, h * 0.8, 0, h);
      dg.addColorStop(0, 'rgba(40,30,20,0)'); dg.addColorStop(1, 'rgba(40,30,20,0.35)');
      g.fillStyle = dg; g.fillRect(0, h * 0.8, w, h * 0.2);
      age(g, w, h, r, { dirt: 0.3 });
    },
  },

  // ================= noren =================
  {
    name: 'noren_ramen', w: 1500, h: 430,
    draw(g, w, h, r) {
      const chars = ['ら', 'ー', 'め', 'ん', '雨'];
      noren(g, w, h, r, {
        panels: 5, color: '#a3120f', thread: '#e8c8a8',
        char: (i) => chars[i], circle: (i) => i === 4, circleColor: '#f0e8d8', circleInk: '#a3120f',
      });
    },
  },
  {
    name: 'noren_yu', w: 900, h: 420,
    draw(g, w, h, r) {
      noren(g, w, h, r, { panels: 3, color: '#1a2a4a', thread: '#c8d0e0', char: () => 'ゆ', ink: '#f0f0e8' });
    },
  },
  {
    name: 'noren_cha', w: 900, h: 380,
    draw(g, w, h, r) {
      noren(g, w, h, r, {
        panels: 3, color: '#3a4a2a', thread: '#d8d8b8',
        char: (i) => (i === 1 ? '茶' : null), circle: (i) => i === 1, circleColor: '#f0e8d8', circleInk: '#3a4a2a',
      });
    },
  },
  {
    name: 'noren_sake', w: 900, h: 380,
    draw(g, w, h, r) {
      noren(g, w, h, r, {
        panels: 4, color: '#1a2440', thread: '#c8d0e0', char: () => '酒', ink: '#f0f0e8',
        waves: true, waveColor: 'rgba(200,215,240,0.45)',
      });
    },
  },
  {
    name: 'noren_plain', w: 700, h: 380,
    draw(g, w, h, r) {
      noren(g, w, h, r, { panels: 3, color: '#6a3a22', thread: '#d8c8a8', crest: () => true, ink: '#f0e8d8' });
    },
  },

  // ================= lantern skins =================
  {
    name: 'l_red', w: 900, h: 420,
    draw(g, w, h, r) { lantern(g, w, h, r, { color: '#c81e18', text: 'ラーメン', ink: '#140a08', size: h * 0.16 }); },
  },
  {
    name: 'l_white', w: 900, h: 420,
    draw(g, w, h, r) { lantern(g, w, h, r, { color: '#e8d8b0', text: '御神燈', ink: '#1a1410', size: h * 0.16 }); },
  },
  {
    name: 'l_sake', w: 900, h: 420,
    draw(g, w, h, r) { lantern(g, w, h, r, { color: '#d85a20', text: '酒', ink: '#140a08', size: h * 0.22 }); },
  },
  {
    name: 'l_plain', w: 512, h: 420,
    draw(g, w, h, r) { lantern(g, w, h, r, { color: '#e0c890', ribs: 12 }); },
  },
  {
    name: 'l_matsuri', w: 900, h: 420,
    draw(g, w, h, r) { lantern(g, w, h, r, { color: '#e8d8b0', text: '祭', ink: '#a3120f', size: h * 0.2, bands: true, bandColor: '#a3120f' }); },
  },

  // ================= menus =================
  {
    name: 'm_board', w: 640, h: 820,
    draw(g, w, h, r) {
      wood(g, w, h, r, { base: '#1a1410', dark: '#0a0604', light: '#2e241c', horiz: false, planks: 0, knots: 2 });
      const m = 40;
      g.fillStyle = '#12100e'; g.fillRect(m, m, w - 2 * m, h - 2 * m);
      blobs(g, w, h, r, '#3a3630', 20, w * 0.2, 0.15);
      g.strokeStyle = 'rgba(0,0,0,0.8)'; g.lineWidth = 6; g.strokeRect(m - 6, m - 6, w - 2 * m + 12, h - 2 * m + 12);
      g.strokeStyle = 'rgba(120,100,80,0.2)'; g.lineWidth = 2; g.strokeRect(m, m, w - 2 * m, h - 2 * m);
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#e8e2d0';
      fitText(g, '本日のおすすめ', w / 2, m + 70, w - 2 * m - 40, 54, 400, 'YuseiMagic');
      g.strokeStyle = '#e8e2d0'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(m + 40, m + 110); g.lineTo(w - m - 40, m + 110); g.stroke();
      const items = [
        ['醤油ラーメン', '八八〇円', '#e8c860'], ['味噌ラーメン', '九五〇円', '#e8c860'], ['塩ラーメン', '八八〇円', '#e8c860'],
        ['特製つけ麺', '一一〇〇円', '#e87060'], ['餃子(六ケ)', '四五〇円', '#e8c860'], ['チャーシュー丼', '四八〇円', '#e8c860'],
        ['味玉', '一五〇円', '#e8c860'], ['瓶ビール', '六〇〇円', '#e87060'],
      ];
      let y = m + 170;
      const rowH = (h - 2 * m - 220) / items.length;
      for (const [name, price, pc] of items) {
        g.textAlign = 'left'; g.fillStyle = '#e8e2d0';
        fitText(g, name, m + 30, y, w * 0.5, 34, 400, 'YuseiMagic');
        g.textAlign = 'right'; g.fillStyle = pc;
        fitText(g, price, w - m - 30, y, w * 0.3, 32, 400, 'YuseiMagic');
        g.strokeStyle = 'rgba(232,226,208,0.3)'; g.lineWidth = 1; g.setLineDash([2, 6]);
        g.beginPath(); g.moveTo(m + 30 + w * 0.52, y); g.lineTo(w - m - 30 - w * 0.32, y); g.stroke(); g.setLineDash([]);
        y += rowH;
      }
      const bx = w / 2, by = h - m - 90;
      g.strokeStyle = '#e8e2d0'; g.lineWidth = 3;
      g.beginPath(); g.arc(bx, by, 40, 0, Math.PI); g.stroke();
      g.beginPath(); g.moveTo(bx - 40, by); g.lineTo(bx + 40, by); g.stroke();
      for (let i = 0; i < 3; i++) { g.beginPath(); g.moveTo(bx - 20 + i * 20, by - 10); g.quadraticCurveTo(bx - 30 + i * 20, by - 30, bx - 20 + i * 20, by - 50); g.stroke(); }
      g.beginPath(); g.moveTo(bx + 50, by - 40); g.lineTo(bx + 80, by + 10); g.moveTo(bx + 60, by - 40); g.lineTo(bx + 90, by + 10); g.stroke();
      blobs(g, w, h, r, '#e8e2d0', 10, w * 0.1, 0.04);
      tape(g, m + 10, m + 10, 70, 26, -0.6); tape(g, w - m - 10, m + 10, 70, 26, 0.6);
      screw(g, m / 2, m / 2, 5); screw(g, w - m / 2, m / 2, 5); screw(g, m / 2, h - m / 2, 5); screw(g, w - m / 2, h - m / 2, 5);
      age(g, w, h, r, { dirt: 0.3 });
    },
  },
  {
    name: 'm_strips', w: 1500, h: 360,
    draw(g, w, h, r) {
      wood(g, w, h, r, { base: '#241812', dark: '#100a06', light: '#3a2a1c', horiz: true, planks: 2, knots: 2 });
      g.fillStyle = '#1a120c'; g.fillRect(0, 0, w, 26);
      g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(0, 4, w, 4);
      const n = 9, gap = 10, sw = (w - gap * (n - 1)) / n;
      const dishes = [['醤油ラーメン', '八八〇'], ['味噌ラーメン', '九五〇'], ['辛味噌', '一〇五〇'], ['塩ラーメン', '八八〇'], ['つけ麺', '一一〇〇'], ['餃子', '四五〇'], ['半チャーハン', '六五〇'], ['替玉', '一五〇'], ['冷奴', '三五〇']];
      const papers = ['#e8dcb8', '#e8d070', '#e8b0b0'];
      for (let i = 0; i < n; i++) {
        const x0 = i * (sw + gap);
        g.save(); g.translate(x0 + sw / 2, 30); g.rotate((r() - 0.5) * 0.06);
        const pw = sw - 8, ph = h - 50;
        const pg = g.createLinearGradient(0, 0, pw, 0);
        pg.addColorStop(0, shade(papers[i % 3], -0.15)); pg.addColorStop(0.3, papers[i % 3]); pg.addColorStop(0.7, shade(papers[i % 3], 0.08)); pg.addColorStop(1, shade(papers[i % 3], -0.2));
        g.fillStyle = pg; g.fillRect(-pw / 2, 0, pw, ph);
        blobs(g, pw, ph, r, '#8a6a30', 6, pw * 0.3, 0.12);
        g.textAlign = 'center'; g.textBaseline = 'middle';
        vfit(g, dishes[i][0], 0, 20, ph - 90, 40, 0.1, { family: 'YuseiMagic', weight: 400, color: '#1a1410', r, jitter: 1.5 });
        g.fillStyle = '#a3120f';
        fitText(g, dishes[i][1], 0, ph - 40, pw - 16, 30, 400, 'YuseiMagic');
        tape(g, 0, 6, pw * 0.5, 18, (r() - 0.5) * 0.2);
        g.restore();
      }
      age(g, w, h, r, { dirt: 0.35 });
    },
  },
  {
    name: 'm_photo', w: 620, h: 440,
    draw(g, w, h, r) {
      paperBase(g, w, h, r, '#e8e0cc');
      const m = 20;
      g.fillStyle = '#f4f0e4'; g.fillRect(m, m, w - 2 * m, h - 2 * m);
      const cw = (w - 2 * m) / 2, ch = (h - 2 * m) / 2;
      const names = [['醤油ラーメン', '八八〇円'], ['味噌ラーメン', '九五〇円'], ['塩ラーメン', '八八〇円'], ['特製つけ麺', '一一〇〇円']];
      for (let i = 0; i < 4; i++) {
        const row = (i / 2) | 0;
        const cx = m + (i % 2) * cw + cw / 2, cy = m + row * ch + ch * 0.42;
        bowl(g, cx, cy, Math.min(cw, ch) * 0.36, r, { broth: i === 3 ? '#3a2a18' : '#8a5a20', chashu: i === 3 ? 1 : 2, egg: 1 });
        g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#1a1410';
        fitText(g, names[i][0], cx, m + row * ch + ch * 0.82, cw - 20, 22, 700, 'NotoSansJP');
        g.fillStyle = '#a3120f';
        fitText(g, names[i][1], cx, m + row * ch + ch * 0.93, cw - 20, 20, 700, 'NotoSansJP');
      }
      const lg = g.createLinearGradient(0, 0, w, h);
      lg.addColorStop(0, 'rgba(255,255,255,0)'); lg.addColorStop(0.4, 'rgba(255,255,255,0.18)'); lg.addColorStop(0.5, 'rgba(255,255,255,0.05)'); lg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = lg; g.fillRect(0, 0, w, h);
      peel(g, w - 2, 2, 40, Math.PI / 2, '#c8c0a8');
      tape(g, 30, 10, 60, 20, -0.3); tape(g, w - 30, h - 10, 60, 20, 0.3);
      age(g, w, h, r, { dirt: 0.2 });
    },
  },
  {
    name: 'm_hours', w: 260, h: 360,
    draw(g, w, h, r) {
      paperBase(g, w, h, r, '#e8e0c8');
      g.strokeStyle = 'rgba(0,0,0,0.15)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(0, h * 0.5); g.lineTo(w, h * 0.5); g.stroke();
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#1a1410';
      fitText(g, '営業時間', w / 2, 70, w - 40, 40, 900, 'NotoSansJP');
      fitText(g, '午後六時〜午前三時', w / 2, 140, w - 30, 26, 700, 'NotoSansJP');
      fitText(g, '定休日', w / 2, 210, w - 40, 28, 900, 'NotoSansJP');
      fitText(g, '火曜', w / 2, 260, w - 40, 34, 900, 'NotoSansJP');
      seal(g, w - 50, h - 50, 50, '休', r);
      tape(g, w / 2, 8, w * 0.6, 22, 0);
      age(g, w, h, r, { dirt: 0.3 });
    },
  },
  {
    name: 'm_note', w: 300, h: 220,
    draw(g, w, h, r) {
      paperBase(g, w, h, r, '#e8e0c8');
      g.save(); g.translate(w / 2, h / 2); g.rotate(-0.03);
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#1a3a7a';
      fitText(g, '雨の日', 0, -30, w - 40, 44, 400, 'YuseiMagic');
      fitText(g, '替玉無料', 0, 30, w - 40, 44, 400, 'YuseiMagic');
      g.restore();
      tape(g, w / 2, 6, w * 0.5, 20, 0.05);
      age(g, w, h, r, { dirt: 0.25 });
    },
  },

  // ================= vending machines =================
  {
    name: 'v_drink1', w: 620, h: 1160,
    draw(g, w, h, r) {
      vending(g, w, h, r, {
        body: '#d8e4f0', header: '#2a6ac8', headerInk: '#ffffff', title: '自動販売機', subtitle: 'ひとやすみ',
        window: '#dff4ff', coldBtn: '#2a6ac8', warmBtn: '#c83030', tag: '#f0e8d0', products: DRINKS,
      });
    },
  },
  {
    name: 'v_drink2', w: 620, h: 1160,
    draw(g, w, h, r) {
      vending(g, w, h, r, {
        body: '#8a1a1a', header: '#5a0e0e', headerInk: '#f0e0c0', title: 'あたたかい珈琲', subtitle: '霧島屋',
        window: '#ffd8a0', coldBtn: '#2a6ac8', warmBtn: '#c83030', tag: '#f0e0c0', products: COFFEES,
      });
    },
  },
  {
    name: 'v_ramen', w: 620, h: 1160,
    draw(g, w, h, r) {
      vending(g, w, h, r, {
        body: '#14141a', header: '#0a0a0e', headerInk: '#e8e8e8', title: '二十四時間', subtitle: 'ラーメン缶',
        window: '#f0e8d8', coldBtn: '#2a6ac8', warmBtn: '#c83030', tag: '#f0e8d0', products: RAMEN,
      });
    },
  },

  // ================= posters =================
  {
    name: 'p_film', w: 300, h: 430,
    draw(g, w, h, r) {
      const bg = g.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#0a1020'); bg.addColorStop(0.6, '#101a30'); bg.addColorStop(1, '#060810');
      base(g, w, h, '#0a1020'); g.fillStyle = bg; g.fillRect(0, 0, w, h);
      speckle(g, w, h, r, '#c8d8f0', 120, 1, 0.5);
      const mx = w * 0.7, my = h * 0.22, mr = 40;
      const mg = g.createRadialGradient(mx, my, 0, mx, my, mr * 2);
      mg.addColorStop(0, 'rgba(240,235,210,0.9)'); mg.addColorStop(0.4, 'rgba(240,235,210,0.3)'); mg.addColorStop(1, 'rgba(240,235,210,0)');
      g.fillStyle = mg; g.fillRect(mx - mr * 2, my - mr * 2, mr * 4, mr * 4);
      g.fillStyle = '#f0ebd2'; g.beginPath(); g.arc(mx, my, mr, 0, TAU); g.fill();
      for (let i = 0; i < 8; i++) { g.fillStyle = 'rgba(180,175,150,0.4)'; g.beginPath(); g.arc(mx + (r() - 0.5) * mr * 1.4, my + (r() - 0.5) * mr * 1.4, 2 + r() * 5, 0, TAU); g.fill(); }
      g.fillStyle = '#0a1420'; g.fillRect(0, h * 0.6, w, h * 0.4);
      koi(g, w * 0.45, h * 0.72, 140, 0.3, r, { body: '#e86020', patch: '#f4f0e8' });
      g.strokeStyle = 'rgba(120,160,200,0.3)'; g.lineWidth = 1;
      for (let i = 0; i < 10; i++) { g.beginPath(); g.ellipse(w * 0.45, h * 0.72, 20 + i * 12, 6 + i * 4, 0, 0, TAU); g.stroke(); }
      g.textAlign = 'center'; g.textBaseline = 'middle';
      vfit(g, '真夜中の鯉', w * 0.2, h * 0.08, h * 0.5, 44, 0.1, { family: 'YujiBoku', weight: 900, color: '#f0e8d8' });
      g.fillStyle = 'rgba(240,232,216,0.7)'; g.textAlign = 'left';
      fitText(g, '月見町映画祭', 40, h * 0.85, w - 80, 18, 400, 'NotoSansJP');
      fitText(g, '出演 月見町住民', 40, h * 0.9, w - 80, 14, 400, 'NotoSansJP');
      age(g, w, h, r, { dirt: 0.4 });
      peel(g, w - 2, 2, 36, Math.PI / 2, '#c8c0a8');
      tape(g, w / 2, 8, w * 0.5, 20, 0.02);
    },
  },
  {
    name: 'p_matsuri', w: 300, h: 430,
    draw(g, w, h, r) {
      const bg = g.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#0a0a20'); bg.addColorStop(0.7, '#1a1440'); bg.addColorStop(1, '#0a0818');
      base(g, w, h, '#0a0a20'); g.fillStyle = bg; g.fillRect(0, 0, w, h);
      firework(g, w * 0.3, h * 0.25, 70, r, '#ffd860');
      firework(g, w * 0.7, h * 0.18, 50, r, '#ff60a0');
      firework(g, w * 0.55, h * 0.4, 40, r, '#60d8ff');
      for (let i = 0; i < 5; i++) {
        const lx = w * (0.1 + i * 0.2), ly = h * 0.78;
        const lg = g.createRadialGradient(lx, ly, 0, lx, ly, 26);
        lg.addColorStop(0, 'rgba(255,180,80,0.9)'); lg.addColorStop(1, 'rgba(255,120,40,0)');
        g.fillStyle = lg; g.fillRect(lx - 26, ly - 26, 52, 52);
        g.fillStyle = '#e84020'; g.beginPath(); g.ellipse(lx, ly, 14, 18, 0, 0, TAU); g.fill();
        g.fillStyle = '#1a0a08'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.font = F(900, 14, 'YujiBoku'); g.fillText('祭', lx, ly);
      }
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = '#f0e8d8'; fitText(g, '夏祭り', w / 2, h * 0.55, w - 40, 72, 900, 'YujiBoku');
      g.fillStyle = '#ffd860';
      fitText(g, '月見町 夏祭り', w / 2, h * 0.66, w - 40, 22, 700, 'NotoSansJP');
      fitText(g, '8月15日 18時〜', w / 2, h * 0.71, w - 40, 18, 400, 'NotoSansJP');
      age(g, w, h, r, { dirt: 0.35 });
      tape(g, w / 2, 8, w * 0.5, 20, 0.02);
      peel(g, w - 2, h - 2, 30, Math.PI, '#c8c0a8');
    },
  },
  {
    name: 'p_missing', w: 220, h: 310,
    draw(g, w, h, r) {
      paperBase(g, w, h, r, '#e8e0c8');
      g.strokeStyle = 'rgba(0,0,0,0.08)'; g.lineWidth = 1;
      for (let i = 0; i < 12; i++) { g.beginPath(); g.moveTo(r() * w, 0); g.lineTo(r() * w, h); g.stroke(); }
      cat(g, w / 2, h * 0.42, 120, r, '#1a1a20');
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#1a1410';
      fitText(g, '迷い猫', w / 2, h * 0.12, w - 30, 44, 900, 'NotoSansJP');
      fitText(g, 'さがしています', w / 2, h * 0.2, w - 30, 26, 700, 'NotoSansJP');
      g.fillStyle = '#a3120f';
      fitText(g, '月見町二丁目', w / 2, h * 0.72, w - 30, 18, 700, 'NotoSansJP');
      g.fillStyle = '#1a1410';
      fitText(g, '見つけたらお知らせください', w / 2, h * 0.8, w - 30, 13, 400, 'NotoSansJP');
      fitText(g, '連絡先 03-1234-5678', w / 2, h * 0.87, w - 30, 13, 400, 'NotoSansJP');
      tape(g, w / 2, 8, w * 0.5, 20, 0.02);
      age(g, w, h, r, { dirt: 0.35 });
    },
  },
  {
    name: 'p_music', w: 300, h: 430,
    draw(g, w, h, r) {
      base(g, w, h, '#1a0a20');
      const cx = w / 2, cy = h * 0.45;
      for (let i = 0; i < 24; i++) {
        const a0 = (i / 24) * TAU, a1 = ((i + 1) / 24) * TAU;
        g.fillStyle = i % 2 ? '#e8208a' : '#20c8e8'; g.globalAlpha = 0.25;
        g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, w, a0, a1); g.closePath(); g.fill();
      }
      g.globalAlpha = 1;
      singer(g, cx, cy, 220, r, '#0a0410');
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = '#f0e8d8'; fitText(g, '電脳歌謡ショー', w / 2, h * 0.82, w - 30, 40, 900, 'DelaGothic');
      g.fillStyle = '#20c8e8'; fitText(g, '月見町公会堂', w / 2, h * 0.9, w - 30, 20, 700, 'NotoSansJP');
      age(g, w, h, r, { dirt: 0.35 });
      tape(g, w / 2, 8, w * 0.5, 20, 0.02);
    },
  },
  {
    name: 'p_sale', w: 300, h: 210,
    draw(g, w, h, r) {
      base(g, w, h, '#e8c820');
      g.fillStyle = '#c8202a';
      g.save(); g.translate(w / 2, h / 2);
      g.beginPath();
      for (let i = 0; i < 24; i++) { const a = (i / 24) * TAU, rr = i % 2 ? w * 0.3 : w * 0.45; g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
      g.closePath(); g.fill(); g.restore();
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = '#f0e8d8';
      fitText(g, '激安', w / 2, h * 0.4, w - 40, 64, 900, 'DelaGothic');
      fitText(g, '特価', w / 2, h * 0.62, w - 40, 52, 900, 'DelaGothic');
      g.fillStyle = '#101014'; fitText(g, '本日限り', w / 2, h * 0.85, w - 40, 22, 700, 'NotoSansJP');
      age(g, w, h, r, { dirt: 0.3 });
    },
  },
  {
    name: 'p_stickers', w: 400, h: 300,
    draw(g, w, h, r) {
      base(g, w, h, '#6a6e74');
      scratches(g, w, h, r, '#9aa0a8', 200, 0.15);
      scratches(g, w, h, r, '#3a3e44', 150, 0.15);
      blobs(g, w, h, r, '#2a2e34', 20, w * 0.2, 0.2);
      const cols = ['#e84020', '#20c8e8', '#e8c820', '#40c860', '#e860a0', '#f0e8d0', '#2a2a30'];
      for (let i = 0; i < 26; i++) {
        const x = r() * w, y = r() * h, sw = 30 + r() * 70, sh = 20 + r() * 50;
        g.save(); g.translate(x, y); g.rotate((r() - 0.5) * 0.6);
        g.fillStyle = cols[(r() * cols.length) | 0]; g.globalAlpha = 0.9;
        roundRect(g, -sw / 2, -sh / 2, sw, sh, 3); g.fill();
        g.globalAlpha = 1;
        g.fillStyle = 'rgba(0,0,0,0.7)'; g.textAlign = 'center'; g.textBaseline = 'middle';
        if (r.chance(0.5)) fitText(g, r.pick(['月見', '雨音', '電脳', '夜光', '霧島', '猫', '祭', '酒']), 0, 0, sw - 8, 12, 700, 'NotoSansJP');
        else { g.beginPath(); g.arc(0, 0, (Math.min(sw, sh) * 0.25), 0, TAU); g.fill(); }
        if (r.chance(0.4)) peel(g, sw / 2, -sh / 2, 10, Math.PI / 2, '#c8c0a8');
        g.restore();
      }
      g.fillStyle = '#d8d0b8'; g.save(); g.translate(w * 0.7, h * 0.7); g.rotate(0.2);
      g.beginPath(); g.moveTo(-40, -30); g.lineTo(40, -28); g.lineTo(38, 30); g.lineTo(-42, 28); g.closePath(); g.fill();
      g.fillStyle = '#1a1410'; g.textAlign = 'center'; g.textBaseline = 'middle';
      fitText(g, '立入禁止', 0, 0, 70, 16, 900, 'NotoSansJP'); g.restore();
      age(g, w, h, r, { dirt: 0.4 });
    },
  },
  {
    name: 'p_moving', w: 220, h: 310,
    draw(g, w, h, r) {
      paperBase(g, w, h, r, '#e8e0c8');
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#1a1410';
      fitText(g, '引越し', w / 2, h * 0.18, w - 30, 52, 900, 'NotoSansJP');
      g.fillStyle = '#c8202a'; fitText(g, '格安', w / 2, h * 0.34, w - 30, 44, 900, 'NotoSansJP');
      g.fillStyle = '#1a1410';
      fitText(g, '月見引越センター', w / 2, h * 0.46, w - 30, 18, 700, 'NotoSansJP');
      fitText(g, '03-1234-5678', w / 2, h * 0.54, w - 30, 20, 700, 'NotoSansJP');
      const n = 6, sw = (w - 20) / n;
      g.strokeStyle = 'rgba(0,0,0,0.4)'; g.lineWidth = 1; g.setLineDash([3, 3]);
      for (let i = 0; i < n; i++) {
        const x = 10 + i * sw;
        g.beginPath(); g.moveTo(x, h * 0.62); g.lineTo(x, h - 10); g.stroke();
        g.save(); g.translate(x + sw / 2, h * 0.8); g.rotate(-Math.PI / 2);
        g.fillStyle = '#1a1410'; g.textAlign = 'center'; fitText(g, '03-1234-5678', 0, 0, h * 0.3, 12, 700, 'NotoSansJP');
        g.restore();
      }
      g.setLineDash([]);
      g.beginPath(); g.moveTo(10, h * 0.62); g.lineTo(w - 10, h * 0.62); g.stroke();
      tape(g, w / 2, 8, w * 0.5, 20, 0.02);
      age(g, w, h, r, { dirt: 0.3 });
    },
  },

  // ================= road =================
  {
    name: 'r_stop', w: 420, h: 760,
    draw(g, w, h, r) {
      base(g, w, h, '#000000');
      g.fillStyle = '#e8e8e0'; g.textAlign = 'center'; g.textBaseline = 'middle';
      const chars = ['止', 'ま', 'れ'], ch = h / 3;
      for (let i = 0; i < 3; i++) {
        g.save(); g.translate(w / 2, ch * (i + 0.5)); g.scale(1, 1.6);
        fitText(g, chars[i], 0, 0, w * 0.7, ch * 0.55, 900, 'NotoSansJP');
        g.restore();
      }
      speckle(g, w, h, r, '#000000', 1200, 2.5, 0.7);
      scratches(g, w, h, r, '#000000', 80, 0.6);
      g.strokeStyle = '#000'; g.lineWidth = 2;
      for (let i = 0; i < 16; i++) {
        let x = r() * w, y = r() * h;
        g.beginPath(); g.moveTo(x, y);
        for (let s = 0; s < 5; s++) { x += (r() - 0.5) * 40; y += (r() - 0.5) * 40; g.lineTo(x, y); }
        g.stroke();
      }
    },
  },
  {
    name: 'r_manhole', w: 512, h: 512,
    draw(g, w, h, r) {
      base(g, w, h, '#808080');
      const cx = w / 2, cy = h / 2;
      for (let i = 0; i < 12; i++) {
        const rr = 20 + i * 18;
        g.strokeStyle = i % 2 ? '#c8c8c8' : '#404040'; g.lineWidth = 4;
        g.beginPath(); g.arc(cx, cy, rr, 0, TAU); g.stroke();
      }
      for (let ring = 0; ring < 4; ring++) {
        const rr = 60 + ring * 40, n = 24 + ring * 8;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * TAU;
          g.strokeStyle = '#d0d0d0'; g.lineWidth = 3;
          g.beginPath(); g.arc(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 12, a + Math.PI * 0.6, a + Math.PI * 1.4); g.stroke();
        }
      }
      koi(g, cx, cy, 180, 0.5, r, { body: '#e8e8e8', patch: '#b0b0b0' });
      speckle(g, w, h, r, '#606060', 3000, 1.5, 0.3);
      speckle(g, w, h, r, '#a0a0a0', 2000, 1, 0.3);
      g.strokeStyle = '#e0e0e0'; g.lineWidth = 10; g.beginPath(); g.arc(cx, cy, w * 0.46, 0, TAU); g.stroke();
      g.strokeStyle = '#303030'; g.lineWidth = 4; g.beginPath(); g.arc(cx, cy, w * 0.42, 0, TAU); g.stroke();
    },
  },

  // ================= small signs =================
  {
    name: 's_no_parking', w: 240, h: 240,
    draw(g, w, h, r) {
      base(g, w, h, '#e8e8e0');
      g.strokeStyle = '#c8202a'; g.lineWidth = 18;
      g.beginPath(); g.arc(w / 2, h * 0.42, w * 0.34, 0, TAU); g.stroke();
      bike(g, w / 2, h * 0.42, w * 0.5, '#101014');
      g.strokeStyle = '#c8202a'; g.lineWidth = 14;
      g.beginPath(); g.moveTo(w * 0.2, h * 0.62); g.lineTo(w * 0.8, h * 0.22); g.stroke();
      g.fillStyle = '#c8202a'; g.textAlign = 'center'; g.textBaseline = 'middle';
      fitText(g, '駐輪禁止', w / 2, h * 0.86, w - 30, 36, 900, 'NotoSansJP');
      age(g, w, h, r, { dirt: 0.3 });
    },
  },
  {
    name: 's_address', w: 300, h: 90,
    draw(g, w, h, r) {
      base(g, w, h, '#1a3f8f');
      g.strokeStyle = '#e8e8e0'; g.lineWidth = 4; g.strokeRect(6, 6, w - 12, h - 12);
      g.fillStyle = '#f0f0e8'; g.textAlign = 'center'; g.textBaseline = 'middle';
      fitText(g, '月見町二丁目', w / 2, h / 2, w - 40, 44, 900, 'NotoSansJP');
      const rg = g.createLinearGradient(0, 0, w, h);
      rg.addColorStop(0, 'rgba(255,255,255,0.2)'); rg.addColorStop(0.5, 'rgba(255,255,255,0)'); rg.addColorStop(1, 'rgba(255,255,255,0.1)');
      g.fillStyle = rg; g.fillRect(0, 0, w, h);
      screw(g, 14, 14, 4); screw(g, w - 14, 14, 4); screw(g, 14, h - 14, 4); screw(g, w - 14, h - 14, 4);
      age(g, w, h, r, { dirt: 0.2 });
    },
  },
  {
    name: 's_warning', w: 260, h: 180,
    draw(g, w, h, r) {
      base(g, w, h, '#e8c820');
      g.strokeStyle = '#101014'; g.lineWidth = 8; g.strokeRect(8, 8, w - 16, h - 16);
      bolt(g, w / 2, h * 0.35, 50, '#101014');
      g.fillStyle = '#101014'; g.textAlign = 'center'; g.textBaseline = 'middle';
      fitText(g, '高電圧', w / 2, h * 0.62, w - 30, 36, 900, 'NotoSansJP');
      fitText(g, '危険', w / 2, h * 0.82, w - 30, 30, 900, 'NotoSansJP');
      age(g, w, h, r, { dirt: 0.3 });
    },
  },
  {
    name: 's_arrow_bridge', w: 420, h: 130,
    draw(g, w, h, r) {
      base(g, w, h, '#1a6a3a');
      g.strokeStyle = '#f0f0e8'; g.lineWidth = 5; g.strokeRect(6, 6, w - 12, h - 12);
      g.fillStyle = '#f0f0e8'; g.textAlign = 'center'; g.textBaseline = 'middle';
      fitText(g, '月見橋', w * 0.4, h / 2, w * 0.5, 52, 900, 'NotoSansJP');
      arrow(g, w * 0.8, h / 2, 80, 50, 1, '#f0f0e8');
      const rg = g.createLinearGradient(0, 0, w, h);
      rg.addColorStop(0, 'rgba(255,255,255,0.18)'); rg.addColorStop(0.5, 'rgba(255,255,255,0)'); rg.addColorStop(1, 'rgba(255,255,255,0.08)');
      g.fillStyle = rg; g.fillRect(0, 0, w, h);
      screw(g, 16, 16, 4); screw(g, w - 16, 16, 4); screw(g, 16, h - 16, 4); screw(g, w - 16, h - 16, 4);
      age(g, w, h, r, { dirt: 0.25 });
    },
  },
];
