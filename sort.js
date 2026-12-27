/* Sorts close-up photos of head film: finds which way each photo looks, where in the head it was cut, and cuts out just that slice.
   The small network was trained on simulated film photos made from openly licensed head scans (see CREDITS.md). */
let net = null;
export async function loadNet() {
  if (net) return net; const r = await fetch(new URL("./sort.bin", import.meta.url)); if (!r.ok) throw new Error("The sorting data could not be opened."); const buf = await r.arrayBuffer(), n = new DataView(buf).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))); let o = 4 + n;
  const L = head.layers.map(l => { const w = new Int8Array(buf, o, l.n); o += l.n; const f = new Float32Array(l.n); for (let i = 0; i < l.n; i++) f[i] = w[i] * l.scale[i / (l.n / l.scale.length) | 0]; return { ...l, w: f }; });
  return net = { L, mask: new Uint8Array(buf, o, head.mask) };
}
function forward(x) {                                             // x: 128 x 96 picture, already levelled
  let h = 128, w = 96, c = 1;
  for (const l of net.L) {
    if (l.conv) {
      const [a, b, f, s] = l.conv, p = f >> 1, H = Math.floor((h + 2 * p - f) / s) + 1, W = Math.floor((w + 2 * p - f) / s) + 1, y = new Float32Array(H * W * b);
      for (let i = 0; i < H; i++) for (let j = 0; j < W; j++) { const o = (i * W + j) * b; for (let k = 0; k < b; k++) y[o + k] = l.bias[k];
        for (let u = 0; u < f; u++) { const Y = i * s + u - p; if (Y < 0 || Y >= h) continue; for (let v = 0; v < f; v++) { const X = j * s + v - p; if (X < 0 || X >= w) continue; const q = (Y * w + X) * a, e = (u * f + v) * a; for (let k = 0; k < b; k++) { let t = 0; const z = k * f * f * a + e; for (let m = 0; m < a; m++) t += x[q + m] * l.w[z + m]; y[o + k] += t; } } }
        for (let k = 0; k < b; k++) if (y[o + k] < 0) y[o + k] = 0; }
      x = y; h = H; w = W; c = b;
    } else { const [a, b, relu] = l.dense, y = new Float32Array(b); for (let k = 0; k < b; k++) { let t = l.bias[k]; for (let i = 0; i < a; i++) t += x[i] * l.w[k * a + i]; y[k] = relu && t < 0 ? 0 : t; } x = y; }
  }
  return x;
}
/* shrink with averaging to 96 x 128, black beside pictures of another shape */
function small(p) {
  const k = Math.min(96 / p.w, 128 / p.h), ox = (96 - p.w * k) / 2, oy = (128 - p.h * k) / 2, o = new Float32Array(96 * 128), n = Math.max(1, Math.ceil(1 / k)); let s = 0, q = 0, lo = 255;
  for (let y = 0; y < 128; y++) for (let x = 0; x < 96; x++) { let t = 0, c = 0; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const X = ((x + (i + .5) / n - ox) / k) | 0, Y = ((y + (j + .5) / n - oy) / k) | 0; if (X >= 0 && Y >= 0 && X < p.w && Y < p.h) { t += p.g[Y * p.w + X]; c++; } } o[y * 96 + x] = c ? t / c : -1; if (c && t / c < lo) lo = t / c; }
  for (let i = 0; i < o.length; i++) { if (o[i] < 0) o[i] = lo; s += o[i]; } s /= o.length; for (const v of o) q += (v - s) ** 2; q = Math.sqrt(q / o.length); for (let i = 0; i < o.length; i++) o[i] = (o[i] - s) / (q + 8);
  return { x: o, k, ox, oy };
}
const soft = a => { const m = Math.max(...a), e = a.map(v => Math.exp(v - m)), t = e.reduce((s, v) => s + v, 0); return e.map(v => v / t); };
export function look(p) {
  const s = small(p), o = [...forward(s.x)], c = soft(o.slice(0, 4)), d = soft(o.slice(4, 7)), cls = c.indexOf(Math.max(...c));
  return { cls, sure: c[cls], con: d.indexOf(Math.max(...d)), prob: d, pos: o[7] * 100, x: ((o[8] + .5) * 96 - s.ox) / s.k, y: ((o[9] + .5) * 128 - s.oy) / s.k, s: .35 * Math.exp(o[10]) / s.k, tilt: o[12] / 5, flip: o[11] > 0 };
}
/* ---------- cut out one slice, in millimetres of an average head ---------- */
export const FRAME = [{ w: 176, h: 232, cx: 88, cy: 122 }, { w: 176, h: 216, cx: 88, cy: 114 }, { w: 232, h: 216, cx: 110, cy: 114 }];      // top, front, side
/* how likely this spot lies inside an average head, 0 to 255 (3 mm steps) */
const inHead = (cls, u, v, p) => { const [x, y, z] = cls === 0 ? [-u, -v, p] : cls === 1 ? [-u, p, -v] : [p, -u, -v], a = Math.floor((x / 1.5 + 64) / 2), b = Math.floor((y / 1.5 + 80) / 2), c = Math.floor((z / 1.5 + 88) / 2); return a >= 0 && b >= 0 && c >= 0 && a < 64 && b < 80 && c < 80 ? net.mask[(a * 80 + b) * 80 + c] : 0; };
export function cut(p, r, adj = [0, 0, 0, 1]) {                    // adj: extra shift in mm, tilt, size
  const F = FRAME[r.cls], o = new Float32Array(F.w * F.h), s = r.s * adj[3], t = r.tilt + adj[2], c = Math.cos(t) * s, n = Math.sin(t) * s, f = r.flip && r.cls === 2 ? -1 : 1;
  for (let y = 0; y < F.h; y++) for (let x = 0; x < F.w; x++) { const u = (x - F.cx + adj[0]) * f, v = y - F.cy + adj[1], X = r.x + c * u - n * v, Y = r.y + n * u + c * v, i = Math.floor(X), j = Math.floor(Y); if (i < 0 || j < 0 || i >= p.w - 1 || j >= p.h - 1) { o[y * F.w + x] = -1; continue; } const a = X - i, b = Y - j, q = j * p.w + i; o[y * F.w + x] = (p.g[q] * (1 - a) + p.g[q + 1] * a) * (1 - b) + (p.g[q + p.w] * (1 - a) + p.g[q + p.w + 1] * a) * b; }
  return o;
}
const pct = (a, q) => { a.sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, a.length * q | 0)] : 0; };
export function clean(o, r, pos) {                                // even out light, drop writing and neighbours
  const F = FRAME[r.cls], n = F.w * F.h, near = new Float32Array(n), S = 6; const M = new Uint8Array(n); for (let y = 0; y < F.h; y++) for (let x = 0; x < F.w; x++) M[y * F.w + x] = inHead(r.cls, x - F.cx, y - F.cy, pos) > 20 ? 1 : 0;
  // soft edge a little outside the average outline
  let a = Float32Array.from(M); for (let k = 0; k < 2; k++) { const b = new Float32Array(n); for (let y = 0; y < F.h; y++) for (let x = 0, t = 0; x < F.w; x++) { if (!x) { t = 0; for (let i = 0; i <= S; i++) t += a[y * F.w + i]; } else t += (x + S < F.w ? a[y * F.w + x + S] : 0) - (x - S - 1 >= 0 ? a[y * F.w + x - S - 1] : 0); b[y * F.w + x] = t / (2 * S + 1); } a = new Float32Array(n); for (let x = 0; x < F.w; x++) { let t = 0; for (let i = 0; i <= S; i++) t += b[i * F.w + x]; for (let y = 0; y < F.h; y++) { if (y) t += (y + S < F.h ? b[(y + S) * F.w + x] : 0) - (y - S - 1 >= 0 ? b[(y - S - 1) * F.w + x] : 0); a[y * F.w + x] = t / (2 * S + 1); } } }
  for (let i = 0; i < n; i++) near[i] = Math.min(1, a[i] * 5);
  // film black level: dark spots per block, then a flat slope through them
  let A = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]; const B = 24; for (let y = 0; y + B <= F.h; y += B) for (let x = 0; x + B <= F.w; x += B) { const l = []; for (let j = 0; j < B; j += 2) for (let i = 0; i < B; i += 2) { const q = (y + j) * F.w + x + i; if (o[q] >= 0 && !M[q]) l.push(o[q]); } if (l.length < 40) continue; const v = pct(l, .3), P = [1, (x + 12) / F.w - .5, (y + 12) / F.h - .5]; for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) A[i][j] += P[i] * P[j]; A[i][3] += P[i] * v; } }
  const all = []; for (let i = 0; i < n; i += 5) if (o[i] >= 0) all.push(o[i]); const dark = pct(all, .04); let k = [dark, 0, 0];
  if (A[0][0] > 7) { for (let i = 0; i < 3; i++) { A[i][i] += .02; for (let j = 0; j < 3; j++) if (j !== i) { const f = A[j][i] / A[i][i]; for (let c = i; c < 4; c++) A[j][c] -= f * A[i][c]; } } k = [0, 1, 2].map(i => A[i][3] / A[i][i]); }
  const v = []; for (let y = 0, q = 0; y < F.h; y++) for (let x = 0; x < F.w; x++, q++) { const base = Math.max(dark * .8, Math.min(dark + 70, k[0] + k[1] * (x / F.w - .5) + k[2] * (y / F.h - .5))); o[q] = o[q] < 0 ? 0 : Math.max(0, o[q] - base - 6) * near[q]; if (M[q] && o[q] > 4 && q % 3 === 0) v.push(o[q]); }
  const g = 150 / Math.max(12, pct(v, .7)); for (let q = 0; q < n; q++) o[q] = Math.min(255, o[q] * g); return o;
}
/* ---------- groups, order, line up ---------- */
/* how well a run of photos fits "moving steadily through the head": returns the cost and the fitted places */
const lim = (d, m) => d < m ? d : m;
function steady(v, side) {
  const test = u => { let best = null; for (const down of side ? [true] : [false, true]) { const f = iso(u, down); let c = 0; for (let i = 0; i < u.length; i++) c += lim(Math.abs(u[i] - f[i]), 22); if (!best || c < best.c) best = { c, f }; } return best; };
  if (!side) return test(v); let best = null; const n = v.length, st = n > 40 ? 2 : 1; for (let k = 0; k <= n; k += st) { const t = test(v.map((x, i) => i < k ? x : -x)); if (!best || t.c < best.c) best = t; } return best;   // side pictures: left and right look alike, so allow one crossing of the middle
}
export function groups(R) {                                       // R: results in photo order -> sets of photos that belong together
  const ok = R.map((r, i) => ({ ...r, i })).filter(r => r.cls < 3 && r.sure > .5), sets = [];
  for (let cls = 0; cls < 3; cls++) {
    const l = ok.filter(r => r.cls === cls), n = l.length; if (n < 4) continue; const v = l.map(r => r.pos), best = [0], from = [0], fit = [null];
    for (let j = 1; j <= n; j++) { best[j] = Infinity; for (let i = Math.max(0, j - 60); i < j; i++) { if (best[i] + 45 >= best[j]) continue; const t = steady(v.slice(i, j), cls === 2), gaps = 0, c = best[i] + 45 + t.c; if (c < best[j]) { best[j] = c; from[j] = i; fit[j] = t.f; } } }
    let segs = []; for (let j = n; j > 0; j = from[j]) segs.push({ l: l.slice(from[j], j), f: fit[j] }); segs.reverse();
    if (segs.length > 1 && n / segs.length < 5) { const o = l.slice().sort((a, b) => a.pos - b.pos); segs = [{ l: o, f: o.map(r => r.pos), loose: true }]; }                                                       // photos in no particular order
    for (const q of segs) if (q.l.length >= 4) { const c = [0, 0, 0]; for (const r of q.l) r.prob.forEach((p, i) => c[i] += p); q.l.forEach((r, i) => r.at = q.f[i]); sets.push({ cls, con: c.indexOf(Math.max(...c)), l: q.l, span: Math.abs(q.f.at(-1) - q.f[0]), loose: q.loose }); }
  }
  const worth = s => s.l.length * Math.min(1, s.span / 90 + .2) * [1, .9, .75][s.cls]; return sets.sort((a, b) => worth(b) - worth(a));
}
const med = a => { const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1]; };
function iso(v, down) { const s = down ? -1 : 1, b = []; for (const x of v) { b.push([x * s, 1]); while (b.length > 1 && b.at(-2)[0] > b.at(-1)[0]) { const q = b.pop(), p = b.pop(); b.push([(p[0] * p[1] + q[0] * q[1]) / (p[1] + q[1]), p[1] + q[1]]); } } return b.flatMap(([x, n]) => Array(n).fill(x * s)); }
const tiny = (o, F) => { const w = F.w >> 2, h = F.h >> 2, t = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) s += o[(y * 4 + j) * F.w + x * 4 + i]; t[y * w + x] = s / 16; } return t; };
export function like(a, b) { let sa = 0, sb = 0, ab = 0, aa = 0, bb = 0, n = 0; for (let i = 0; i < a.length; i++) if (a[i] > 6 || b[i] > 6) { sa += a[i]; sb += b[i]; ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; n++; } return n < 20 ? 0 : (n * ab - sa * sb) / Math.sqrt(Math.max(1, (n * aa - sa * sa) * (n * bb - sb * sb))); }
export function assemble(photos, set, say) {
  const F = FRAME[set.cls]; let l = set.l.map(r => ({ ...r, adj: [0, 0, 0, 1] })); if (l[0].at > l.at(-1).at) l.reverse(); for (const r of l) { r.img = clean(cut(photos[r.i], r), r, r.at); r.t = tiny(r.img, F); let c = 0; for (const v of r.t) if (v > 45) c++; r.full = c / r.t.length; }
  while (l.length > 3 && l[0].full < .012) l.shift(); while (l.length > 3 && l.at(-1).full < .012) l.pop();
  const D = 3, w = F.w / D | 0, h = F.h / D | 0, o = new Float32Array(w * h), ref = new Float32Array(w * h);
  const move = (t, a) => { const c = Math.cos(a[2]) * a[3], n = Math.sin(a[2]) * a[3], X0 = F.cx / D, Y0 = F.cy / D; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const u = x - X0, v = y - Y0, X = X0 + a[0] / D + c * u - n * v, Y = Y0 + a[1] / D + n * u + c * v, i = Math.floor(X), j = Math.floor(Y); if (i < 0 || j < 0 || i >= w - 1 || j >= h - 1) { o[y * w + x] = 0; continue; } const p = X - i, q = Y - j, k = j * w + i; o[y * w + x] = (t[k] * (1 - p) + t[k + 1] * p) * (1 - q) + (t[k + w] * (1 - p) + t[k + w + 1] * p) * q; } return o; };
  // find the shift, tilt and size that agree best with ref, without straying far from the first estimate
  const agree = (t, a, step, sil, head) => { const cost = a => { move(t, a); let s = 0; for (let i = 0; i < o.length; i++) { const d = Math.min(70, Math.abs(o[i] - ref[i])); s += d * d; } s /= o.length; if (sil) { move(sil, a); let e = 0, n = 0, low = h - 1; for (let y = h - 1; y > h / 2 && low === h - 1; y--) for (let x = 0; x < w; x++) if (o[y * w + x] > 60) { low = y; break; } for (let i = 0; i < (low - 1) * w; i++) { const d = o[i] - head[i]; e += d * d; n++; } s = s * .5 + e / n * (set.cls ? .6 : 1.2); } return s * .06 + (a[0] ** 2 + a[1] ** 2) / 12 + (a[2] * 57) ** 2 / .5 + ((a[3] - 1) * 100) ** 2 / 36; };
    let best = cost(a); for (let st = step; st > .2; st /= 2) { let go = true, n = 0; while (go && n++ < 8) { go = false; for (let d = 0; d < 4; d++) for (const s of [-1, 1]) { const b = a.slice(); b[d] += s * st * [2, 2, .012, .015][d]; const c = cost(b); if (c < best) { best = c; a = b; go = true; } } } } return a; };
  const outline = t => { const s = new Float32Array(w * h), T = 42, L = new Int16Array(h).fill(-1), Q = new Int16Array(h).fill(-1), up = new Int16Array(w).fill(h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (t[y * w + x] > T) { if (L[y] < 0) L[y] = x; Q[y] = x; if (y < up[x]) up[x] = y; } for (let y = 0; y < h; y++) for (let x = Math.max(0, L[y]); L[y] >= 0 && x <= Q[y]; x++) if (up[x] <= y) s[y * w + x] = 120; return s; };
  const shrink = r => { const t = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let j = 0; j < D; j++) for (let i = 0; i < D; i++) s += r.img[(y * D + j) * F.w + x * D + i]; t[y * w + x] = s / D / D; } r.t = t; r.sil = outline(t); r.head = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) r.head[y * w + x] = inHead(set.cls, (x + .5) * D - F.cx, (y + .5) * D - F.cy, r.at) * .47; }; l.forEach(shrink);
  // the same slice photographed twice: keep the one nearer the middle of its photo
  const mid = r => Math.hypot(r.x / photos[r.i].w - .5, r.y / photos[r.i].h - .5), same = (a, b) => { ref.set(a.t); return like(ref, move(b.t, agree(b.t, [0, 0, 0, 1], 2))); };
  if (!set.loose || l.length < 60) { const c = []; for (let k = 0; k < l.length - 1; k++) c.push(same(l[k], l[k + 1])); const twice = c.map((v, k) => { const n = [c[k - 2], c[k - 1], c[k + 1], c[k + 2]].filter(x => x !== undefined), near = [c[k - 1], c[k + 1]].filter(x => x !== undefined); return v > .97 || v > .65 && Math.abs(l[k].pos - l[k + 1].pos) < 14 && v > near.reduce((a, b) => a + b, 0) / near.length + .15 && v > Math.max(...n) - .02; }); for (let k = l.length - 2; k >= 0; k--) if (twice[k] && l.length > 3) l.splice(mid(l[k]) < mid(l[k + 1]) ? k + 1 : k, 1); }
  if (l.length < 3) return null;
  if (!set.loose) { const n = l.length, at = l.map(r => r.at), sl = []; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (j - i >= n / 3) sl.push((at[j] - at[i]) / (j - i)); const m = Math.max(1.5, med(sl)), c = med(at.map((v, i) => v - m * i)); l.forEach((r, i) => { r.at = .85 * (c + m * i) + .15 * at[i]; }); }      // film shows its slices at even steps
  for (const r of l) { r.img = clean(cut(photos[r.i], r), r, r.at); shrink(r); }
  const cur = l.map(r => r.t.slice());
  for (let pass = 0; pass < 6; pass++) { say?.(pass / 6); for (let q = 0; q < l.length; q++) {
    const k = pass % 2 ? l.length - 1 - q : q, r = l[k], A = cur[k - 1], C = cur[k + 1]; if (A && C) { const g = (r.at - l[k - 1].at) / (l[k + 1].at - l[k - 1].at || 1); for (let i = 0; i < ref.length; i++) ref[i] = A[i] * (1 - g) + C[i] * g; } else ref.set(A || C);
    r.adj = agree(r.t, r.adj, pass ? 1 : 2.5, r.sil, r.head); cur[k].set(move(r.t, r.adj));
  } }
  const slices = l.map(r => { const a = r.adj, fl = r.flip && r.cls === 2 ? -1 : 1, C = Math.cos(r.tilt), N = Math.sin(r.tilt); return clean(cut(photos[r.i], { ...r, x: r.x + r.s * (C * a[0] * fl - N * a[1]), y: r.y + r.s * (N * a[0] * fl + C * a[1]) }, [0, 0, a[2] * fl, a[3]]), r, r.at); });
  // places along the head: keep them apart
  const z = l.map(r => r.at), g = (z.at(-1) - z[0]) / (z.length - 1); for (let k = 1; k < z.length; k++) if (z[k] - z[k - 1] < g * .5) z[k] = z[k - 1] + g * .5;
  return { w: F.w, h: F.h, slices: slices.map(s => Uint8Array.from(s, v => v + .5)), z, from: l.map(r => r.i), pose: l.map(r => { const a = r.adj, f = r.flip && r.cls === 2 ? -1 : 1, C = Math.cos(r.tilt) * r.s, N = Math.sin(r.tilt) * r.s; return [r.x + C * a[0] * f - N * a[1], r.y + N * a[0] * f + C * a[1], r.s * a[3], r.tilt + a[2] * f]; }) };
}
