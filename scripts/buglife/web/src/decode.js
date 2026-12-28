// Worker: fetches a shot's motion, unpacks its byte planes and deltas, and hands back ready arrays.
const half = x => { const s = x >> 15, e = x >> 10 & 31, m = x & 1023, v = e ? e === 31 ? 65504 : 2 ** (e - 15) * (1 + m / 1024) : m * 2 ** -24; return s ? -v : v; };
function track(B, at, frames, width, signed) {             // byte planes + deltas -> 16-bit samples
  const n = frames * width, b = new Uint8Array(B, at, n * 2), o = signed ? new Int16Array(n) : new Uint16Array(n); for (let i = 0; i < n; i++) o[i] = b[i] | b[n + i] << 8; for (let i = width; i < n; i++) o[i] = o[i] + o[i - width]; return o;
}
onmessage = async ({ data: { id, url } }) => {
  try {
    const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); const B = await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(), hl = new DataView(B).getUint32(0, true), H = JSON.parse(new TextDecoder().decode(new Uint8Array(B, 4, hl))), at = 4 + hl, move = [], keep = a => (move.push(a.buffer), a);
    const cam = keep(new Float32Array(B.slice(at + H.cam, at + H.cam + H.T * 40))), ins = H.ins.map(d => ({ pos: keep(track(B, at + d.pos[0], d.pos[1], d.n * 3, false)), rot: keep(track(B, at + d.rot[0], d.rot[1], d.n * 4, true)), scl: keep(track(B, at + d.scl[0], d.scl[1], d.n * 3, false)), idx: keep(new Uint8Array(B.slice(at + d.idx[0], at + d.idx[0] + d.idx[1] * d.n))), tint: keep(new Uint8Array(B.slice(at + d.tint, at + d.tint + d.n * 4))) }));
    const lights = H.lights.map(l => keep(new Float32Array(B.slice(at + l.at, at + l.at + l.n * 32)))), dust = H.dust.map(d => { const h = new Uint16Array(B, at + d.at, d.n * 16), a = new Float32Array(h.length); for (let i = 0; i < h.length; i++) a[i] = half(h[i]); return keep(a); });
    postMessage({ id, H, cam, ins, lights, dust }, move);
  } catch (e) { postMessage({ id, error: String(e) }); }
};
