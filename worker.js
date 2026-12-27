/* Background work: reads scan files, stacks the slices into a solid block, finds the body, picks parts, makes the 3D print file. */
import { unzipSync, gunzipSync, inflateSync, dicomParser as dp, LosslessDecoder } from "./vendor/decoders.js";
import { loadNet, look, groups, assemble } from "./sort.js";

const say = (text, part) => postMessage({ progress: text, part });
let series = [];                    // scans found in the opened files
let V = null;                       // the current volume: { nx, ny, nz, vox, tex, work }

onmessage = async e => {
  const { id, job, ...a } = e.data;
  try { const [out, move] = await JOBS[job](a); postMessage({ id, out }, move || []); }
  catch (err) { postMessage({ id, error: err?.message || String(err) }); }
};

/* ================= scan files (DICOM) ================= */
const isZip = b => b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5);
const isPic = b => (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b[1] === 0x50) || (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57) || (b[0] === 0x42 && b[1] === 0x4d);
const isDicom = b => b.length > 132 && b[128] === 68 && b[129] === 73 && b[130] === 67 && b[131] === 77;

function* unpack(name, b, deep = 0) {
  if (isZip(b)) {
    if (deep > 2) return;
    let z; try { z = unzipSync(b, { filter: f => f.originalSize > 0 && !/__MACOSX|\.(exe|dll|pdf|html?|js|css|jar|inf|xml|txt)$/i.test(f.name) }); } catch { throw new Error("The ZIP file is damaged or locked with a password."); }
    for (const k of Object.keys(z)) { yield* unpack(k, z[k], deep + 1); delete z[k]; }
  } else yield [name, b];
}

const str = (d, t) => { try { return (d.string(t) || "").trim(); } catch { return ""; } };
const nums = (d, t) => { const s = str(d, t); if (!s) return null; const v = s.split("\\").map(Number); return v.every(Number.isFinite) ? v : null; };
const sub = (d, t) => d?.elements[t]?.items?.[0]?.dataSet;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };

function readHeader(name, bytes) {
  let d;
  const opt = { inflater: (arr, pos) => { const r = inflateSync(arr.subarray(pos)), o = new Uint8Array(pos + r.length); o.set(arr.subarray(0, pos)); o.set(r, pos); return o; } };
  if (isDicom(bytes)) d = dp.parseDicom(bytes, opt);
  else {                                                       // old files without the usual start
    const g = bytes[0] | bytes[1] << 8; if (g !== 8 && g !== 2) return null;
    const ex = bytes[4] >= 65 && bytes[4] <= 90 && bytes[5] >= 65 && bytes[5] <= 90;
    d = dp.parseDicom(bytes, { ...opt, TransferSyntaxUID: ex ? "1.2.840.10008.1.2.1" : "1.2.840.10008.1.2" });
  }
  const px = d.elements.x7fe00010; if (!px) return null;
  const h = d.uint16("x00280010"), w = d.uint16("x00280011"); if (!w || !h) return null;
  const ts = str(d, "x00020010") || "1.2.840.10008.1.2", frames = Math.max(1, parseInt(str(d, "x00280008")) || 1);
  const base = { d, px, w, h, ts, bits: d.uint16("x00280100") || 16, stored: d.uint16("x00280101") || 16, signed: d.uint16("x00280103") === 1, spp: d.uint16("x00280002") || 1, planar: d.uint16("x00280006") || 0,
    photo: str(d, "x00280004").toUpperCase(), uid: str(d, "x0020000e") || name.replace(/[^/]*$/, ""), desc: str(d, "x0008103e") || str(d, "x00181030"), mod: str(d, "x00080060"), num: parseInt(str(d, "x00200013")) || 0, echo: str(d, "x00180086"), type: str(d, "x00080008"), frames, name };
  const sh = sub(d, "x52009229"), per = d.elements.x52009230?.items, out = [];
  const one = v => (v && v.length ? v[0] : undefined);
  for (let f = 0; f < frames; f++) {
    const p = per?.[f]?.dataSet;
    const get = (seq, tag) => { const s = sub(p, seq) || sub(sh, seq); return s && nums(s, tag); };
    const ori = get("x00209116", "x00200037") || nums(d, "x00200037"), pos = get("x00209113", "x00200032") || (frames === 1 ? nums(d, "x00200032") : null);
    const ps = get("x00289110", "x00280030") || nums(d, "x00280030") || nums(d, "x00181164");
    const gap = one(nums(d, "x00180088")) || one(get("x00289110", "x00180050")) || one(nums(d, "x00180050"));
    out.push({ ...base, f, ori: ori?.length === 6 ? ori : null, pos: pos?.length === 3 ? pos : null, ps: ps?.length === 2 && ps[0] > 0 ? ps : null, gap: Math.abs(gap) || 0,
      slope: one(get("x00289145", "x00281053")) ?? one(nums(d, "x00281053")) ?? 1, icpt: one(get("x00289145", "x00281052")) ?? one(nums(d, "x00281052")) ?? 0, order: base.num * 1e4 + f });
  }
  return out;
}

const J2K = {}, JLS = {};
async function wasm(store, file, wasmFile, cls) {
  if (!store.m) store.m = await (await import(`./vendor/${file}`)).default({ locateFile: () => new URL(`./vendor/${wasmFile}`, import.meta.url).href });
  return new store.m[cls]();
}
function frameBytes(s) {
  const { d, px, f, frames } = s;
  if (!px.encapsulatedPixelData) return null;
  if (frames === 1) { const fr = px.fragments; return fr.length === 1 ? d.byteArray.subarray(fr[0].position, fr[0].position + fr[0].length) : dp.readEncapsulatedPixelDataFromFragments(d, px, 0, fr.length); }
  if (px.basicOffsetTable?.length) return dp.readEncapsulatedImageFrame(d, px, f);
  if (px.fragments.length === frames) return dp.readEncapsulatedPixelDataFromFragments(d, px, f, 1);
  px.bot ||= dp.createJPEGBasicOffsetTable(d, px); return dp.readEncapsulatedImageFrame(d, px, f, px.bot);
}
function unRLE(b, n, bpp) {                                     // run-length: one byte plane after another, high byte first
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), seg = v.getUint32(0, true), out = new Uint8Array(n * bpp);
  for (let s = 0; s < seg && s < bpp; s++) {
    let i = v.getUint32(4 + s * 4, true); const end = s + 1 < seg ? v.getUint32(8 + s * 4, true) : b.length; let o = bpp === 2 ? 1 - s : s, k = 0;
    while (i < end && k < n) { let c = b[i++]; if (c < 128) { for (c++; c-- && k < n; k++, o += bpp) out[o] = b[i++]; } else if (c > 128) { const x = b[i++]; for (c = 257 - c; c-- && k < n; k++, o += bpp) out[o] = x; } }
  }
  return out;
}
async function pixels(s) {                                      // one slice as plain numbers
  const n = s.w * s.h, bpp = s.bits / 8 * s.spp, raw = frameBytes(s); let b, bits = s.bits, spp = s.spp, planar = s.planar, t = s.ts.replace("1.2.840.10008.1.2.", "");
  if (!raw) {
    const o = s.px.dataOffset + s.f * n * bpp; b = s.d.byteArray.slice(o, o + n * bpp); if (b.length < n * bpp) throw new Error("cut short");
    if (t === "2" && bits === 16) for (let i = 0; i < b.length; i += 2) { const x = b[i]; b[i] = b[i + 1]; b[i + 1] = x; }
  } else if (t === "5") { b = unRLE(raw, n, bpp); planar = 0; }
  else if (t === "4.57" || t === "4.70") { const c = raw.slice(); b = new Uint8Array(new LosslessDecoder().decompress(c.buffer, 0, c.length)); planar = 0; if (b.length < n * bpp) bits = 8; }
  else if (t === "4.80" || t === "4.81" || t === "4.90" || t === "4.91") {
    const ls = t[2] === "8", dec = ls ? await wasm(JLS, "jpegls.js", "charlswasm_decode.wasm", "JpegLSDecoder") : await wasm(J2K, "jpeg2000.js", "openjpegwasm_decode.wasm", "J2KDecoder");
    dec.getEncodedBuffer(raw.length).set(raw); dec.decode(); b = dec.getDecodedBuffer().slice(); const fi = dec.getFrameInfo(); bits = fi.bitsPerSample > 8 ? 16 : 8; spp = fi.componentCount; planar = 0; dec.delete();
  } else if (t === "4.50" || t === "4.51") {
    const bm = await createImageBitmap(new Blob([raw], { type: "image/jpeg" })), c = new OffscreenCanvas(s.w, s.h).getContext("2d"); c.drawImage(bm, 0, 0); const p = c.getImageData(0, 0, s.w, s.h).data; b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = p[i * 4]; bits = 8; spp = 1;
  } else throw new Error("unknown compression");
  const out = new Float32Array(n);
  if (spp >= 3) { const st = planar ? 1 : spp, g = planar ? n : 1; for (let i = 0; i < n; i++) out[i] = .3 * b[i * st] + .59 * b[i * st + g] + .11 * b[i * st + 2 * g]; }
  else {
    const a = bits === 16 ? new Uint16Array(b.buffer, b.byteOffset, n) : b, sh = s.stored < bits ? 32 - s.stored : 32 - bits;
    for (let i = 0; i < n; i++) { const v = s.signed ? a[i] << sh >> sh : (a[i] << sh) >>> sh; out[i] = v * s.slope + s.icpt; }
  }
  if (s.photo === "MONOCHROME1") for (let i = 0; i < n; i++) out[i] = -out[i];
  return out;
}

const PLANES = ["side", "front", "top"];                        // which way the slices face: normal closest to left, back or up
async function openFiles({ files }) {
  series = []; const all = [], pics = []; let n = 0, bad = 0;
  for (const f of files) for (const [name, b] of unpack(f.name, new Uint8Array(f.buf))) {
    if (n++ % 20 === 0) say(`Reading file ${n}`);
    if (isPic(b)) { pics.push({ name, bytes: b.slice() }); continue; }
    let h = null; try { h = readHeader(name, b); } catch { bad++; } if (h) all.push(...h);
  }
  const g = new Map();
  for (const s of all) { const o = s.ori ? s.ori.map(v => Math.round(v * 20) / 20 + 0).join() : ""; const k = [s.uid, s.w, s.h, o, s.echo].join("|"); (g.get(k) || g.set(k, []).get(k)).push(s); }
  for (const list of g.values()) {
    list.sort((a, b) => a.order - b.order); let sets = [list];
    const has = list[0].ori && list.every(s => s.pos);
    if (has) {                                                  // same place scanned more than once: split into separate scans
      const nrm = cross(list[0].ori.slice(0, 3), list[0].ori.slice(3)), seen = new Map(); sets = [];
      for (const s of list) { s.z = dot(unit(nrm), s.pos); const k = Math.round(s.z * 20), i = seen.get(k) || 0; seen.set(k, i + 1); (sets[i] ||= []).push(s); }
      sets.forEach(x => x.sort((a, b) => a.z - b.z));
    }
    sets.slice(0, 6).forEach((x, i) => { if (x.length > 2) series.push({ list: x, has, desc: x[0].desc + (sets.length > 1 ? ` (set ${i + 1})` : "") }); });
  }
  const info = [];
  for (const [i, s] of series.entries()) {
    say(`Looking at scan ${i + 1} of ${series.length}`, i / series.length);
    const m = s.list[s.list.length >> 1]; let thumb = null; try { thumb = small(await pixels(m), m.w, m.h); } catch (e) { s.fail = true; }
    const nrm = m.ori && cross(m.ori.slice(0, 3), m.ori.slice(3)).map(Math.abs), ps = m.ps || [1, 1];
    s.gap = s.has ? (s.list.at(-1).z - s.list[0].z) / (s.list.length - 1) : (m.gap || 4);
    info.push({ i, desc: s.desc, mod: m.mod, n: s.list.length, gap: s.gap, plane: nrm ? PLANES[nrm.indexOf(Math.max(...nrm))] : "", thumb, fail: !!s.fail, scaled: !!m.ps,
      score: s.fail ? -1 : Math.min(s.list.length, 200) / (1 + Math.max(0, s.gap / ps[0] - 1) * .15) });
  }
  info.sort((a, b) => b.score - a.score);
  return [{ info, pics, found: all.length, bad }, [...info.filter(x => x.thumb).map(x => x.thumb.data.buffer), ...pics.map(p => p.bytes.buffer)]];
}
function range(arrs, a = .005, b = .997) {                       // darkest and brightest useful values
  let lo = Infinity, hi = -Infinity; for (const d of arrs) for (let i = 0; i < d.length; i += 3) { const v = d[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
  if (!(hi > lo)) return [lo, lo + 1]; const N = 4096, h = new Uint32Array(N), k = (N - 1) / (hi - lo); let n = 0;
  for (const d of arrs) for (let i = 0; i < d.length; i += 3) { h[(d[i] - lo) * k | 0]++; n++; }
  let c = 0, L = 0, H = N - 1; for (let i = 0; i < N; i++) { c += h[i]; if (c <= n * a) L = i; if (c >= n * b) { H = i; break; } } if (H <= L) H = N - 1; return [lo + L / k, lo + H / k];
}
function small(d, w, h) {
  const s = Math.min(1, 180 / Math.max(w, h)), W = Math.max(1, w * s | 0), H = Math.max(1, h * s | 0), [lo, hi] = range([d]), o = new Uint8ClampedArray(W * H * 4);
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i += 4) { o[i] = o[i + 1] = o[i + 2] = (d[(y / s | 0) * w + (x / s | 0)] - lo) / (hi - lo) * 255; o[i + 3] = 255; }
  return { data: o, w: W, h: H };
}

/* ================= slices -> solid block ================= */
async function fromSeries({ i }) {
  const s = series[i], L = s.list, m = L[0], data = [], z = [], skip = [];
  for (const [k, x] of L.entries()) { if (k % 4 === 0) say(`Opening slice ${k + 1} of ${L.length}`, k / L.length * .5); try { data.push(await pixels(x)); z.push(s.has ? x.z : k * (x.gap || 4)); } catch { skip.push(k); } }
  if (data.length < 3) throw new Error("The slices in this scan could not be read.");
  const ps = m.ps || [1, 1], ori = m.ori || [1, 0, 0, 0, 1, 0], r = unit(ori.slice(0, 3)), c = unit(ori.slice(3)), o = build({ data, w: m.w, h: m.h, sx: ps[1], sy: ps[0], z, axes: [r, c, cross(r, c)] });
  o[0].known = !!m.ori; o[0].scaled = !!m.ps; o[0].skipped = skip.length; return o;
}
const AXES = { top: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], front: [[1, 0, 0], [0, 0, -1], [0, 1, 0]], side: [[0, 1, 0], [0, 0, -1], [-1, 0, 0]] };
async function fromPictures({ slices, w, h, width, gap, plane, reverse, align, at }) {
  let data = slices.map(b => new Uint8Array(b)); if (reverse) data.reverse(); if (align) data = lineUp(data, w, h);
  const o = build({ data, w, h, sx: width / w, sy: width / w, z: at ? at.map(v => (v - at[0]) * gap) : data.map((_, i) => i * gap), axes: AXES[plane], rough: !!at }); o[0].known = false; return o;
}
async function fromSaved({ gz, buf, nx, ny, nz, vox, axes, known, gapVox }) { const R = buf ? new Uint8Array(buf) : gunzipSync(new Uint8Array(gz)); const o = finish(R, nx, ny, nz, vox, axes, gapVox); o[0].known = known; return o; }

function lineUp(data, w, h) {                                    // removes small jumps between pictures cut from a photo, keeps the natural curve of the body
  say("Lining up the pictures", .1);
  const f = Math.max(1, Math.round(Math.max(w, h) / 90)), W = w / f | 0, H = h / f | 0;
  const S = data.map(d => { const o = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0; for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) s += d[(y * f + j) * w + x * f + i]; o[y * W + x] = s / f / f; } return o; });
  const M = Math.max(2, Math.round(Math.max(W, H) * .06)), cx = [0], cy = [0];
  const cost = (a, b, dx, dy) => { let s = 0; for (let y = M; y < H - M; y++) for (let x = M; x < W - M; x++) { const e = a[y * W + x] - b[(y + dy) * W + x + dx]; s += e * e; } return s; };
  const peak = (l, c, r) => { const q = l - 2 * c + r; return q > 0 ? Math.max(-.5, Math.min(.5, (l - r) / 2 / q)) : 0; };
  for (let k = 1; k < S.length; k++) {
    let best = Infinity, bx = 0, by = 0; for (let dy = -M; dy <= M; dy++) for (let dx = -M; dx <= M; dx++) { const c = cost(S[k - 1], S[k], dx, dy); if (c < best) { best = c; bx = dx; by = dy; } }
    const fx = Math.abs(bx) < M ? peak(cost(S[k - 1], S[k], bx - 1, by), best, cost(S[k - 1], S[k], bx + 1, by)) : 0, fy = Math.abs(by) < M ? peak(cost(S[k - 1], S[k], bx, by - 1), best, cost(S[k - 1], S[k], bx, by + 1)) : 0;
    cx.push(cx[k - 1] + bx + fx); cy.push(cy[k - 1] + by + fy);
  }
  const jump = c => c.map((v, i) => { let s = 0, n = 0; for (let j = -4; j <= 4; j++) { const q = i + j; if (q < 0 || q >= c.length || i - j < 0 || i - j >= c.length) continue; s += c[q]; n++; } return (v - s / n) * f; }), jx = jump(cx), jy = jump(cy);
  return data.map((d, k) => { const dx = Math.round(jx[k]), dy = Math.round(jy[k]); if (!dx && !dy) return d; const o = new Uint8Array(w * h); for (let y = 0; y < h; y++) { const Y = y + dy; if (Y < 0 || Y >= h) continue; for (let x = 0; x < w; x++) { const X = x + dx; if (X >= 0 && X < w) o[y * w + x] = d[Y * w + X]; } } return o; });
}

function build({ data, w, h, sx, sy, z, axes, rough }) {
  say("Building the 3D block", .52);
  const [lo, hi] = range(data), k = 255 / (hi - lo), N = data.length;
  // crop to where there is something to see
  const col = new Float32Array(w), row = new Float32Array(h), T = 26;
  for (const d of data) for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if ((d[y * w + x] - lo) * k > T) { col[x]++; row[y]++; }
  const ends = (a, need) => { let p = 0, q = a.length - 1; const s = (i) => a[i] + (a[i + 1] || 0) >= need; while (p < q && !s(p)) p++; while (q > p && !s(q - 1)) q--; const m = a.length * .03 + 2 | 0; return [Math.max(0, p - m), Math.min(a.length - 1, q + m)]; };
  let [x0, x1] = ends(col, Math.max(2, N * .15)), [y0, y1] = ends(row, Math.max(2, N * .15)); if (x1 - x0 < w * .15) [x0, x1] = [0, w - 1]; if (y1 - y0 < h * .15) [y0, y1] = [0, h - 1];
  const ex = (x1 - x0) * sx, ey = (y1 - y0) * sy, ez = Math.max(z[N - 1] - z[0], sx);
  const vox = Math.max(Math.min(sx, sy), Math.max(ex, ey, ez) / 255, Math.cbrt(ex * ey * ez / 11e6));
  const nx = Math.floor(ex / vox) + 1, ny = Math.floor(ey / vox) + 1, nz = Math.max(2, Math.floor(ez / vox) + 1);
  // shrink every slice
  const fx = vox / sx, fy = vox / sy, tx = Math.max(1, Math.round(fx * 1.2)), ty = Math.max(1, Math.round(fy * 1.2));
  const flat = data.map((d, n) => {
    const o = new Float32Array(nx * ny);
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      let s = 0; for (let j = 0; j < ty; j++) for (let i = 0; i < tx; i++) {
        const X = Math.min(w - 1.001, Math.max(0, x0 + (x + (tx > 1 ? (i + .5) / tx - .5 : 0)) * fx)), Y = Math.min(h - 1.001, Math.max(0, y0 + (y + (ty > 1 ? (j + .5) / ty - .5 : 0)) * fy)), a = X | 0, b = Y | 0, u = X - a, v = Y - b, q = b * w + a;
        s += (d[q] * (1 - u) + d[q + 1] * u) * (1 - v) + (d[q + w] * (1 - u) + d[q + w + 1] * u) * v;
      }
      o[y * nx + x] = Math.max(0, Math.min(255, (s / tx / ty - lo) * k));
    }
    if (n % 10 === 0) say("Building the 3D block", .52 + .18 * n / N); return o;
  });
  // fill the gaps between slices by following how the shapes move from one slice to the next
  const R = new Uint8Array(nx * ny * nz), far = ez / (N - 1) / vox > 1.7; let g = 0, made = -1, mv = null;
  const get = (a, X, Y) => { X = X < 0 ? 0 : X > nx - 1.001 ? nx - 1.001 : X; Y = Y < 0 ? 0 : Y > ny - 1.001 ? ny - 1.001 : Y; const i = X | 0, j = Y | 0, u = X - i, v = Y - j, q = j * nx + i; return (a[q] * (1 - u) + a[q + 1] * u) * (1 - v) + (a[q + nx] * (1 - u) + a[q + nx + 1] * u) * v; };
  for (let i = 0; i < nz; i++) {
    const p = Math.min(z[N - 1], z[0] + i * vox); while (g < N - 2 && p > z[g + 1]) g++;
    const t = Math.min(1, (p - z[g]) / (z[g + 1] - z[g] || 1)), a = flat[g], b = flat[g + 1], o = i * nx * ny;
    if (far && made !== g) { mv = motion(a, b, nx, ny); made = g; say("Joining the slices", .7 + .08 * g / N); }
    for (let y = 0, q = 0; y < ny; y++) for (let x = 0; x < nx; x++, q++) { const u = mv ? mv.x[q] : 0, v = mv ? mv.y[q] : 0; R[o + q] = (mv ? get(a, x - t * u, y - t * v) * (1 - t) + get(b, x + (1 - t) * u, y + (1 - t) * v) * t : a[q] * (1 - t) + b[q] * t) + .5; }
  }
  return finish(R, nx, ny, nz, vox, axes, ez / (N - 1) / vox * (rough ? 1.8 : 1));
}

function motion(a, b, nx, ny) {                                   // how far each spot moves between two neighbouring slices (demons registration, coarse to fine)
  const down = (s, w, h) => { const W = w >> 1, H = h >> 1, o = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = y * 2 * w + x * 2; o[y * W + x] = (s[q] + s[q + 1] + s[q + w] + s[q + w + 1]) / 4; } return [o, W, H]; };
  const soft = (s, w, h, n) => { const t = new Float32Array(s.length); while (n--) { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = y * w + x; t[q] = (s[x ? q - 1 : q] + 2 * s[q] + s[x < w - 1 ? q + 1 : q]) / 4; } for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = y * w + x; s[q] = (t[y ? q - w : q] + 2 * t[q] + t[y < h - 1 ? q + w : q]) / 4; } } };
  const L = [[a.slice(), b.slice(), nx, ny]]; while (Math.min(L.at(-1)[2], L.at(-1)[3]) > 36 && L.length < 5) { const [p, q, w, h] = L.at(-1), [x, W, H] = down(p, w, h); L.push([x, down(q, w, h)[0], W, H]); }
  let ux = null, uy = null, pw = 0, ph = 0;
  for (let l = L.length - 1; l >= (Math.max(nx, ny) > 150 ? 1 : 0); l--) {
    const [A, B, w, h] = L[l], n = w * h; soft(A, w, h, 1); soft(B, w, h, 1); let X = new Float32Array(n), Y = new Float32Array(n);
    if (ux) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = Math.min(ph - 1, y >> 1) * pw + Math.min(pw - 1, x >> 1); X[y * w + x] = ux[q] * 2; Y[y * w + x] = uy[q] * 2; }
    if (ux) { soft(X, w, h, 1); soft(Y, w, h, 1); }
    for (let k = 0; k < 14; k++) {
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const q = y * w + x, sx = Math.max(0, Math.min(w - 1.001, x + X[q])), sy = Math.max(0, Math.min(h - 1.001, y + Y[q])), i = sx | 0, j = sy | 0, u = sx - i, v = sy - j, o = j * w + i, c = o + w;
        const m = (B[o] * (1 - u) + B[o + 1] * u) * (1 - v) + (B[c] * (1 - u) + B[c + 1] * u) * v, d = m - A[q]; if (d < 2 && d > -2) continue;
        const gx = ((B[o + 1] - B[o]) * (1 - v) + (B[c + 1] - B[c]) * v + (A[q + 1] - A[q - 1]) / 2) / 2, gy = ((B[c] - B[o]) * (1 - u) + (B[c + 1] - B[o + 1]) * u + (A[q + w] - A[q - w]) / 2) / 2, e = gx * gx + gy * gy + d * d * .4 + 6; X[q] -= d * gx / e; Y[q] -= d * gy / e;
      }
      soft(X, w, h, 2); soft(Y, w, h, 2);
    }
    ux = X; uy = Y; pw = w; ph = h;
  }
  if (pw === nx) return { x: ux, y: uy };
  const ox = new Float32Array(nx * ny), oy = new Float32Array(nx * ny), f = nx / pw; for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) { const X = Math.max(0, Math.min(pw - 1.001, (x + .5) / f - .5)), Y = Math.max(0, Math.min(ph - 1.001, (y + .5) / f - .5)), i = X | 0, j = Y | 0, u = X - i, v = Y - j, q = j * pw + i, m = s => ((s[q] * (1 - u) + s[q + 1] * u) * (1 - v) + (s[q + pw] * (1 - u) + s[q + pw + 1] * u) * v) * f; ox[y * nx + x] = m(ux); oy[y * nx + x] = m(uy); }
  return { x: ox, y: oy };
}
function blur(src, nx, ny, nz, s, sz) {                          // smooth in all three directions
  const kern = q => { const r = Math.max(1, Math.ceil(q * 2.2)), a = []; let t = 0; for (let i = -r; i <= r; i++) { const v = Math.exp(-i * i / 2 / q / q); a.push(v); t += v; } return a.map(v => v / t); };
  let a = src, b; const nn = nx * ny;
  const pass = (n, st, K, each) => { b = new Uint8Array(a.length); const r = K.length >> 1, L = new Float32Array(n + 2 * r); each(o => { for (let i = -r; i < n + r; i++) L[i + r] = a[o + Math.max(0, Math.min(n - 1, i)) * st]; for (let i = 0; i < n; i++) { let t = .5; for (let j = 0; j < K.length; j++) t += K[j] * L[i + j]; b[o + i * st] = t; } }); a = b; };
  if (s > .2) { const K = kern(s); pass(nx, 1, K, f => { for (let i = 0; i < ny * nz; i++) f(i * nx); }); pass(ny, nx, K, f => { for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) f(z * nn + x); }); }
  if (sz > .2) pass(nz, nn, kern(sz), f => { for (let i = 0; i < nn; i++) f(i); });
  return a;
}
function edt(solid, nx, ny, nz) {                                // distance (in voxels) from each solid voxel to the nearest empty one
  const F = new Float32Array(nx * ny * nz), INF = 1e9, m = Math.max(nx, ny, nz), f = new Float32Array(m), v = new Int32Array(m), z = new Float32Array(m + 1);
  for (let i = 0; i < F.length; i++) F[i] = solid[i] ? INF : 0;
  const line = (o, st, n) => {
    let any = false; for (let i = 0; i < n; i++) { f[i] = F[o + i * st]; if (f[i] > 0) any = true; } if (!any) return;
    let k = -1; for (let q = 0; q < n; q++) { if (f[q] >= INF) continue; let s = -Infinity; while (k >= 0) { const p = v[k]; s = (f[q] + q * q - f[p] - p * p) / (2 * q - 2 * p); if (s <= z[k]) k--; else break; } if (k < 0) s = -Infinity; k++; v[k] = q; z[k] = s; z[k + 1] = Infinity; }
    if (k < 0) return; let j = 0; for (let q = 0; q < n; q++) { while (z[j + 1] < q) j++; const d = q - v[j]; F[o + q * st] = d * d + f[v[j]]; }
  };
  const nn = nx * ny; for (let i = 0; i < ny * nz; i++) line(i * nx, 1, nx); for (let k = 0; k < nz; k++) for (let x = 0; x < nx; x++) line(k * nn + x, nx, ny); for (let i = 0; i < nn; i++) line(i, nn, nz);
  for (let i = 0; i < F.length; i++) F[i] = Math.sqrt(Math.min(F[i], 1e6)); return F;
}
function pieces(M, nx, ny, nz) {                                 // splits a mask into connected pieces
  const lab = new Int32Array(M.length), size = [0], Q = new Int32Array(M.length), nn = nx * ny;
  for (let s = 0; s < M.length; s++) {
    if (!M[s] || lab[s]) continue; const L = size.length; let a = 0, b = 0; Q[b++] = s; lab[s] = L;
    while (a < b) { const p = Q[a++], z = p / nn | 0, r = p - z * nn, y = r / nx | 0, x = r - y * nx, go = q => { if (M[q] && !lab[q]) { lab[q] = L; Q[b++] = q; } }; if (x) go(p - 1); if (x < nx - 1) go(p + 1); if (y) go(p - nx); if (y < ny - 1) go(p + nx); if (z) go(p - nn); if (z < nz - 1) go(p + nn); }
    size.push(b);
  }
  return { lab, size };
}
function otsu(a) {
  const h = new Float64Array(256); for (const v of a) h[v]++; let n = a.length, s = 0; for (let i = 0; i < 256; i++) s += i * h[i]; let w = 0, m = 0, best = 0, t = 60;
  for (let i = 0; i < 255; i++) { w += h[i]; if (!w) continue; const f = n - w; if (!f) break; m += i * h[i]; const d = m / w - (s - m) / f, q = w * f * d * d; if (q > best) { best = q; t = i; } } return t;
}

function finish(R, nx, ny, nz, vox, axes, gapVox = 1) {
  say("Smoothing", .79); const n = nx * ny * nz, G = blur(R, nx, ny, nz, .75, Math.max(.75, gapVox * .38));
  say("Finding the body", .83);
  const f = n > 2.6e6 ? 2 : 1, wx = Math.ceil(nx / f), wy = Math.ceil(ny / f), wz = Math.ceil(nz / f), wn = wx * wy * wz; let W = G;
  if (f > 1) { W = new Uint8Array(wn); for (let z = 0, i = 0; z < wz; z++) for (let y = 0; y < wy; y++) for (let x = 0; x < wx; x++, i++) { const X = Math.min(nx - 2, x * 2), Y = Math.min(ny - 2, y * 2), Z = Math.min(nz - 2, z * 2), o = (Z * ny + Y) * nx + X, u = nx, v = nx * ny; W[i] = (G[o] + G[o + 1] + G[o + u] + G[o + u + 1] + G[o + v] + G[o + v + 1] + G[o + u + v] + G[o + u + v + 1]) >> 3; } }
  const iso = Math.max(14, Math.min(90, otsu(W) * .55)), M = new Uint8Array(wn); for (let i = 0; i < wn; i++) M[i] = W[i] > iso ? 1 : 0;
  { const { lab, size } = pieces(M, wx, wy, wz), big = Math.max(...size); for (let i = 0; i < wn; i++) if (M[i] && size[lab[i]] < big * .04) M[i] = 0; }   // drops writing and specks floating in the air
  const wn2 = wx * wy, Q = new Int32Array(wn2), B = new Uint8Array(wn).fill(1);                                                                          // fills hollows, slice by slice
  for (let z = 0; z < wz; z++) { const o = z * wn2; let a = 0, b = 0; const go = q => { if (!M[o + q] && B[o + q]) { B[o + q] = 0; Q[b++] = q; } }; for (let x = 0; x < wx; x++) { go(x); go(wn2 - 1 - x); } for (let y = 0; y < wy; y++) { go(y * wx); go(y * wx + wx - 1); } while (a < b) { const p = Q[a++], x = p % wx; if (x) go(p - 1); if (x < wx - 1) go(p + 1); if (p >= wx) go(p - wx); if (p < wn2 - wx) go(p + wx); } }
  let inside = 0; for (let i = 0; i < wn; i++) inside += B[i]; if (inside < 60) throw new Error("No body found in these pictures. Check that they are scan slices on a dark background.");
  say("Measuring depth", .88);
  const PAD = 2, away = edt(B.map(v => 1 - v), wx, wy, wz), wide = new Uint8Array(wn); for (let i = 0; i < wn; i++) wide[i] = away[i] <= PAD ? 1 : 0;
  for (const [ax, L, st] of [[0, wx, 1], [1, wy, wx], [2, wz, wn2]]) for (const end of [0, L - 1]) {            // the body only brushes this edge of the scan: treat beyond it as air
    const [p, q, sp, sq] = ax === 0 ? [wy, wz, wx, wn2] : ax === 1 ? [wx, wz, 1, wn2] : [wx, wy, 1, wx]; let c = 0; const each = f => { for (let j = 0; j < q; j++) for (let i = 0; i < p; i++) f(end * st + i * sp + j * sq); };
    each(o => { c += B[o]; }); if (c && c < p * q * .22) each(o => { wide[o] = 0; });
  }
  const D = edt(wide, wx, wy, wz), wv = vox * f, dmax = 70, D8 = new Uint8Array(wn); let deep = 0; for (let i = 0; i < wn; i++) { const d = D[i] * wv; if (d > deep) deep = d; D8[i] = Math.min(255, d / dmax * 255 + .5); }
  say("Almost done", .95); const Dq = blur(D8, wx, wy, wz, .8, .8), tex = new Uint8Array(n * 4);
  for (let z = 0, i = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, i++) {
    let d; if (f === 1) d = Dq[i]; else { const X = Math.min(wx - 1.001, Math.max(0, (x - .5) / 2)), Y = Math.min(wy - 1.001, Math.max(0, (y - .5) / 2)), Z = Math.min(wz - 1.001, Math.max(0, (z - .5) / 2)), a = X | 0, b = Y | 0, c = Z | 0, u = X - a, v = Y - b, t = Z - c, o = (c * wy + b) * wx + a, p = o + wx, q = o + wn2, r = q + wx; d = ((Dq[o] * (1 - u) + Dq[o + 1] * u) * (1 - v) + (Dq[p] * (1 - u) + Dq[p + 1] * u) * v) * (1 - t) + ((Dq[q] * (1 - u) + Dq[q + 1] * u) * (1 - v) + (Dq[r] * (1 - u) + Dq[r + 1] * u) * v) * t; }
    const k = i * 4; tex[k] = R[i]; tex[k + 1] = G[i]; tex[k + 2] = d + .5;
  }
  const small = { W, B, wx, wy, wz, f, wv }; V = { R, nx, ny, nz, vox, axes, gapVox, dmax, pad: PAD * wv, tex: tex.slice(), work: small, part: null };
  return [{ nx, ny, nz, vox, axes, dmax, pad: PAD * wv, iso, deep: Math.min(deep - PAD * wv, dmax - PAD * wv - 1), tex, part: [wx, wy, wz] }, [tex.buffer]];
}

/* ================= mixed close-up photos of film ================= */
let photos = [], found = [];
async function sortPhotos({ list }) {
  await loadNet(); photos = list.map(p => ({ g: new Uint8Array(p.g), w: p.w, h: p.h })); const R = photos.map((p, i) => { if (i % 3 === 0) say(`Looking at photo ${i + 1} of ${photos.length}`, i / photos.length); return look(p); });
  found = groups(R); const used = new Set(found.flatMap(s => s.l.map(r => r.i))), n = R.length, sd = k => { const v = R.map((r, i) => r[k] / (k === "s" ? 1 / photos[i].h : photos[i][k === "x" ? "w" : "h"])), m = v.reduce((a, b) => a + b, 0) / n; return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / n) / (k === "s" ? m : 1); };
  const info = found.map((s, i) => { const r = s.l[s.l.length >> 1], p = photos[r.i]; return { i, cls: s.cls, con: s.con, n: s.l.length, first: Math.min(...s.l.map(r => r.i)) + 1, last: Math.max(...s.l.map(r => r.i)) + 1, thumb: small(p.g, p.w, p.h) }; });
  // pictures saved straight from a computer have a pure black edge, photos of film don't
  const black = photos.filter(p => { let d = 0, c = 0; for (let x = 0; x < p.w; x += 3) { d += (p.g[x] < 12) + (p.g[(p.h - 1) * p.w + x] < 12); c += 2; } for (let y = 0; y < p.h; y += 3) { d += (p.g[y * p.w] < 12) + (p.g[y * p.w + p.w - 1] < 12); c += 2; } return d > c * .7; }).length / n, clean = black > .6 && new Set(found.map(s => s.cls)).size < 2;
  return [{ info, clean, left: n - used.size, uneven: Math.max(sd("x"), sd("y"), sd("s") / 2), looks: R.map(r => [r.cls, r.con, Math.round(r.pos), +r.sure.toFixed(2)]) }, info.map(x => x.thumb.data.buffer)];
}
async function cutSet({ i }) {
  say("Cutting out the slices", .05); const s = found[i], a = assemble(photos, s, p => say("Lining up the slices", .2 + p * .75)); if (!a) throw new Error("Too few different slices in this group."); let { slices, z, from } = a;
  if (s.cls === 1) { slices.reverse(); from.reverse(); z = z.map(v => -v).reverse(); }
  return [{ w: a.w, h: a.h, slices, z, from }, slices.map(x => x.buffer)];
}

/* ================= pick one part ================= */
async function pick({ at, reach, split }) {                       // at: 0..1 position in the block
  const { W, B, wx, wy, wz, wv } = V.work, n = W.length, nn = wx * wy, c = [at[0] * wx | 0, at[1] * wy | 0, at[2] * wz | 0].map((v, i) => Math.max(1, Math.min([wx, wy, wz][i] - 2, v)));
  const near = []; for (let k = -1; k < 2; k++) for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) near.push(W[(c[2] + k) * nn + (c[1] + j) * wx + c[0] + i]); near.sort((a, b) => a - b);
  const mid = near[13], M = new Uint8Array(n); for (let i = 0; i < n; i++) M[i] = B[i] && Math.abs(W[i] - mid) <= reach ? 1 : 0;
  let core = M, r = split / wv, E; if (r > .5) { E = edt(M, wx, wy, wz); core = new Uint8Array(n); for (let i = 0; i < n; i++) core[i] = E[i] > r ? 1 : 0; }
  let seed = -1, best = Infinity; const S = Math.ceil(r * 2.5 + 3); for (let k = -S; k <= S; k++) for (let j = -S; j <= S; j++) for (let i = -S; i <= S; i++) { const x = c[0] + i, y = c[1] + j, z = c[2] + k; if (x < 0 || y < 0 || z < 0 || x >= wx || y >= wy || z >= wz) continue; const q = z * nn + y * wx + x, d = i * i + j * j + k * k; if (core[q] && d < best) { best = d; seed = q; } }
  if (seed < 0) return [{ empty: true }];
  const T = new Uint8Array(n), Q = new Int32Array(n); let a = 0, b = 0; Q[b++] = seed; T[seed] = 1;
  while (a < b) { const p = Q[a++], z = p / nn | 0, t = p - z * nn, y = t / wx | 0, x = t - y * wx, go = q => { if (core[q] && !T[q]) { T[q] = 1; Q[b++] = q; } }; if (x) go(p - 1); if (x < wx - 1) go(p + 1); if (y) go(p - wx); if (y < wy - 1) go(p + wx); if (z) go(p - nn); if (z < wz - 1) go(p + nn); }
  if (core !== M) { const inv = new Uint8Array(n); for (let i = 0; i < n; i++) inv[i] = 1 - T[i]; const O = edt(inv, wx, wy, wz); for (let i = 0; i < n; i++) if (M[i] && O[i] <= r + .7) T[i] = 1; }
  let cnt = 0; for (let i = 0; i < n; i++) { cnt += T[i]; T[i] *= 255; }
  V.part = blur(T, wx, wy, wz, .85, .85); const out = V.part.slice(); return [{ mask: out, share: cnt / B.reduce((s, v) => s + v, 0) }, [out.buffer]];
}

/* ================= 3D print file (STL) ================= */
async function mesh({ what, iso, peel, lo, hi, stretch }) {
  say("Making the surface", .1);
  const { nx, ny, nz, vox, tex, dmax, pad } = V, P = V.part, { wx, wy, wz } = V.work, q = Math.max(1, Math.max(nx, ny, nz) / 170), mx = Math.ceil(nx / q) + 4, my = Math.ceil(ny / q) + 4, mz = Math.ceil(nz / q) + 4, F = new Float32Array(mx * my * mz).fill(-1), pl = (peel + (peel > 0 ? pad : pad * .25)) / dmax * 255;
  const at = (A, ax, ay, az, st, o, x, y, z) => { x = Math.max(0, Math.min(ax - 1.001, x)); y = Math.max(0, Math.min(ay - 1.001, y)); z = Math.max(0, Math.min(az - 1.001, z)); const a = x | 0, b = y | 0, c = z | 0, u = x - a, v = y - b, w = z - c, g = (i, j, k) => A[(((c + k) * ay + b + j) * ax + a + i) * st + o]; return ((g(0, 0, 0) * (1 - u) + g(1, 0, 0) * u) * (1 - v) + (g(0, 1, 0) * (1 - u) + g(1, 1, 0) * u) * v) * (1 - w) + ((g(0, 0, 1) * (1 - u) + g(1, 0, 1) * u) * (1 - v) + (g(0, 1, 1) * (1 - u) + g(1, 1, 1) * u) * v) * w; };
  for (let z = 2; z < mz - 2; z++) for (let y = 2; y < my - 2; y++) for (let x = 2; x < mx - 2; x++) {
    const X = (x - 2) * q, Y = (y - 2) * q, Z = (z - 2) * q, a = (X + .5) / nx, b = (Y + .5) / ny, c = (Z + .5) / nz; if (a < lo[0] || b < lo[1] || c < lo[2] || a > hi[0] || b > hi[1] || c > hi[2]) continue;
    F[(z * my + y) * mx + x] = what === "part" ? (at(P, wx, wy, wz, 1, 0, a * wx - .5, b * wy - .5, c * wz - .5) - 127) / 127 : Math.max(-1, Math.min(1, Math.min(at(tex, nx, ny, nz, 4, 1, X, Y, Z) - iso, (at(tex, nx, ny, nz, 4, 2, X, Y, Z) - pl) * 8) / 30));
  }
  const M = new Uint8Array(F.length); for (let i = 0; i < F.length; i++) M[i] = F[i] > 0 ? 1 : 0; const { lab, size } = pieces(M, mx, my, mz), big = Math.max(...size); if (big < 20) throw new Error("There is nothing to export with these settings."); for (let i = 0; i < F.length; i++) if (M[i] && size[lab[i]] < big * .04) F[i] = -.5;
  say("Making the surface", .5);
  const idx = new Int32Array(F.length).fill(-1), vs = [], tri = [], nn = mx * my, C = []; for (let k = 0; k < 2; k++) for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) C.push([i, j, k, k * nn + j * mx + i]);
  const ED = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let z = 0; z < mz - 1; z++) for (let y = 0; y < my - 1; y++) for (let x = 0; x < mx - 1; x++) {
    const o = z * nn + y * mx + x; let m = 0; for (let i = 0; i < 8; i++) if (F[o + C[i][3]] > 0) m |= 1 << i; if (!m || m === 255) continue; let sx = 0, sy = 0, sz = 0, c = 0;
    for (const [a, b] of ED) if ((m >> a & 1) !== (m >> b & 1)) { const p = F[o + C[a][3]], r = F[o + C[b][3]], t = p / (p - r); sx += C[a][0] + t * (C[b][0] - C[a][0]); sy += C[a][1] + t * (C[b][1] - C[a][1]); sz += C[a][2] + t * (C[b][2] - C[a][2]); c++; }
    idx[o] = vs.length / 3; vs.push(x + sx / c, y + sy / c, z + sz / c);
  }
  for (let z = 1; z < mz - 1; z++) for (let y = 1; y < my - 1; y++) for (let x = 1; x < mx - 1; x++) {
    const o = z * nn + y * mx + x, a = F[o] > 0; const quad = (p, q2, r, s, flip) => flip ? tri.push(p, r, q2, p, s, r) : tri.push(p, q2, r, p, r, s);
    if (a !== F[o + 1] > 0) quad(idx[o - mx - nn], idx[o - nn], idx[o], idx[o - mx], !a); if (a !== F[o + mx] > 0) quad(idx[o - 1 - nn], idx[o - 1], idx[o], idx[o - nn], !a); if (a !== F[o + nn] > 0) quad(idx[o - 1 - mx], idx[o - mx], idx[o], idx[o - 1], !a);
  }
  say("Writing the file", .85);
  const A = V.axes, s = [q * vox, q * vox, q * vox * stretch], pt = new Float32Array(vs.length), mn = [1e9, 1e9, 1e9]; for (let i = 0; i < vs.length; i += 3) for (let j = 0; j < 3; j++) { const v = A[0][j] * vs[i] * s[0] + A[1][j] * vs[i + 1] * s[1] + A[2][j] * vs[i + 2] * s[2]; pt[i + j] = v; if (v < mn[j]) mn[j] = v; }
  const T = tri.length / 3, out = new ArrayBuffer(84 + T * 50), dv = new DataView(out), title = "MRI 3D model, millimetres, not for diagnosis"; for (let i = 0; i < title.length; i++) dv.setUint8(i, title.charCodeAt(i)); dv.setUint32(80, T, true);
  for (let t = 0, o = 84; t < T; t++, o += 50) { const p = [0, 1, 2].map(i => [0, 1, 2].map(j => pt[tri[t * 3 + i] * 3 + j] - mn[j])), nr = unit(cross(p[1].map((v, i) => v - p[0][i]), p[2].map((v, i) => v - p[0][i]))); [nr, ...p].flat().forEach((v, i) => dv.setFloat32(o + i * 4, v, true)); }
  return [{ stl: out, triangles: T }, [out]];
}
async function raw() { const R = V.R.slice(); return [{ R, nx: V.nx, ny: V.ny, nz: V.nz, vox: V.vox, axes: V.axes, gapVox: V.gapVox }, [R.buffer]]; }

const JOBS = { sortPhotos, cutSet, openFiles, fromSeries, fromPictures, fromSaved, pick, mesh, raw };
