import { Renderer, SimpleRenderer, blockSize, peelLevel } from "./render.js";
const VERSION = "1.1.1", REPO = "m9r1u5/MRI", APK = "MRI-3D.apk";
const $ = id => document.getElementById(id), native = !!window.Capacitor?.isNativePlatform?.(), all = s => document.querySelectorAll(s);
const iOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), text = (tag, t) => { const e = document.createElement(tag); e.textContent = t; return e; };

/* ---------- background worker ---------- */
let worker, jobs = new Map(), nextId = 1;
function startWorker() {
  worker = new Worker("worker.js", { type: "module" });
  worker.onmessage = ({ data }) => { if (data.progress) { busy(data.progress, data.part); return; } const j = jobs.get(data.id); jobs.delete(data.id); data.error ? j.no(new Error(data.error)) : j.ok(data.out); };
  worker.onerror = e => { e.preventDefault(); console.warn(e.message, e.lineno); const m = /memory|allocation|array length/i.test(e.message || "memory"); for (const j of jobs.values()) j.no(new Error(!m ? "Something went wrong. Close the app and open it again." : "The phone ran out of memory. Close other apps, or use fewer slices.")); jobs.clear(); worker.terminate(); worker = null; };
}
const ask = (job, a = {}, move = []) => new Promise((ok, no) => { if (!worker) startWorker(); const id = nextId++; jobs.set(id, { ok, no }); worker.postMessage({ id, job, ...a }, move); });

let busyRun = 0;
function busy(t, part) {
  if (t === null) { $("busy").hidden = true; busyRun++; return; }
  if ($("busy").hidden) { $("busy").hidden = false; $("loadBar").style.width = "0"; const run = ++busyRun, g = $("busyArt").getContext("2d"); let k = 0; const calm = matchMedia("(prefers-reduced-motion:reduce)").matches;
    const step = now => { if (run !== busyRun) return; g.clearRect(0, 0, 200, 200); k = calm ? 9 : (now / 160 | 0) % 14; for (let i = 0; i < Math.min(10, k); i++) { const r = Math.sqrt(1 - ((i - 4.2) / 6.2) ** 2); g.beginPath(); g.ellipse(100, 160 - i * 12, 74 * r, 27 * r, 0, 0, 7); g.fillStyle = "#14181d"; g.fill(); g.strokeStyle = i === Math.min(10, k) - 1 ? "#ffb65c" : "#69747d"; g.lineWidth = 2; g.stroke(); } if (!calm) requestAnimationFrame(step); }; requestAnimationFrame(step); }
  $("busyText").textContent = t; if (part != null) $("loadBar").style.width = Math.round(part * 100) + "%";
}
async function run(first, fn) { busy(first, 0); try { return await fn(); } catch (e) { console.error(e); if (screen === "view" || screen === "home") tell(e.message); else { back(); tell(e.message); } } finally { busy(null); } }
function tell(t) { if (screen === "view") { $("toast").textContent = t; clearTimeout(tell.t); tell.t = setTimeout(() => $("toast").textContent = "", 5000); } else { $("homeMsg").textContent = t; $("homeMsg").scrollIntoView({ block: "center" }); } }

/* ---------- screens ---------- */
let screen = "home", sheetOpen = null;
function show(name) { if (screen === "home" && name !== "home") history.pushState(1, ""); screen = name; for (const p of ["home", "cut", "pick1", "prep", "view"]) $(p).hidden = p !== name; if (name !== "home") $("homeMsg").textContent = ""; }
function goHome() { screen = "home"; show("home"); sheet(null); vol = null; R?.clear(); pics = []; sheets = []; listSaved(); }
function back() { if (screen !== "home") history.back(); }
addEventListener("popstate", () => { if (sheetOpen) { history.pushState(1, ""); sheet(null); } else if (screen !== "home") goHome(); });
for (const b of all(".back")) b.onclick = () => { if (sheetOpen) sheet(null); back(); };

/* ---------- home ---------- */
const agreed = () => { try { return localStorage.getItem("mri-agree") === "1"; } catch { return $("agree").checked; } };
$("agree").checked = agreed(); const gate = () => document.querySelector(".open").classList.toggle("off", !$("agree").checked); gate();
$("agree").onchange = e => { try { localStorage.setItem("mri-agree", e.target.checked ? "1" : "0"); } catch {} gate(); $("homeMsg").textContent = ""; };
const ok = fn => () => { if (!$("agree").checked) { tell("Tick the box above first."); return; } fn(); };
for (const [b, f] of [["openFiles", "fFiles"], ["openPics", "fPics"], ["openSheet", "fSheet"]]) $(b).onclick = ok(() => { $(f).value = ""; $(f).click(); });
$("fFiles").onchange = e => openFiles([...e.target.files]); $("fPics").onchange = e => openPictures([...e.target.files]); $("fSheet").onchange = e => openSheets([...e.target.files]);
$("openSample").onclick = ok(() => run("Opening the sample", async () => { const r = await fetch("sample.bin"); if (!r.ok) throw new Error("The sample could not be opened."); const gz = await r.arrayBuffer(); openVolume(await ask("fromSaved", { gz, nx: 153, ny: 189, nz: 159, vox: 1, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], known: true, gapVox: 1 }, [gz]), "Sample brain"); }));

/* ---------- scan files ---------- */
async function openFiles(files) {
  if (!files.length) return;
  await run("Reading the files", async () => {
    const list = []; for (const f of files) list.push({ name: f.webkitRelativePath || f.name, buf: await f.arrayBuffer() });
    const r = await ask("openFiles", { files: list }, list.map(l => l.buf));
    if (r.info.length) { showSeries(r.info); return; }
    if (r.pics.length) { await addPictures(r.pics.map(p => ({ name: p.name, blob: new Blob([p.bytes]) }))); return; }
    throw new Error(r.found ? "Only one or two slices were found. A 3D model needs a set of slices. Select all the files of the scan together." : "No scan was found in those files. Pick the DICOM files from the CD, or a ZIP of the whole CD.");
  });
}
const FACING = { top: "seen from the top", front: "seen from the front", side: "seen from the side", "": "" };
function showSeries(info) {
  show("pick1"); $("pick1").scrollTop = 0; $("serInfo").textContent = info.length > 1 ? "These files hold more than one scan. The one with the best detail for 3D is at the top." : "Found one scan."; const box = $("series"); box.replaceChildren();
  info.forEach((s, k) => {
    const b = document.createElement("button"), c = document.createElement("canvas"); if (s.thumb) { c.width = s.thumb.w; c.height = s.thumb.h; c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(s.thumb.data), s.thumb.w, s.thumb.h), 0, 0); }
    const t = document.createElement("span"); t.append(text("b", s.desc || "Unnamed scan"), [`${s.n} slices`, s.gap ? `${s.gap.toFixed(1)} mm apart` : "", FACING[s.plane]].filter(Boolean).join(", ")); if (s.fail) t.append(". Can't be read."); else if (!k && info.length > 1) t.append(document.createElement("br"), text("em", "Best for 3D")); b.append(c, t); b.disabled = s.fail;
    b.onclick = () => run("Opening the slices", async () => { const v = await ask("fromSeries", { i: s.i }); openVolume(v, s.desc || "MRI scan"); if (v.skipped) tell(`${v.skipped} damaged slices were left out.`); }); box.append(b);
  }); $("asIs").hidden = true;
}

/* ---------- pictures ---------- */
let pics = [], from = "pictures";                                // { name, g: grey bytes, w, h, out }
const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
async function decode(blob, max) { let bm; try { bm = await createImageBitmap(blob); } catch { return null; } const s = Math.min(1, max / Math.max(bm.width, bm.height)), w = Math.max(1, Math.round(bm.width * s)), h = Math.max(1, Math.round(bm.height * s)), c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d", { willReadFrequently: true }); g.fillStyle = "#000"; g.fillRect(0, 0, w, h); g.imageSmoothingQuality = "high"; g.drawImage(bm, 0, 0, w, h); bm.close(); return { c, g, w, h }; }
const grey = (d, n) => { const o = new Uint8Array(n); for (let i = 0; i < n; i++) o[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 151 + d[i * 4 + 2] * 28) >> 8; return o; };
async function openPictures(files) { if (!files.length) return; if (files.length < 3) { await openSheets(files); return; } await run("Opening the pictures", () => addPictures(files.map(f => ({ name: f.name, blob: f })))); }
async function addPictures(list) {
  list.sort((a, b) => natural.compare(a.name, b.name)); const got = []; let bad = 0;
  for (const [i, f] of list.entries()) { busy(`Opening picture ${i + 1} of ${list.length}`, i / list.length); const p = await decode(f.blob, 720); if (p) got.push({ name: f.name, g: grey(p.g.getImageData(0, 0, p.w, p.h).data, p.w * p.h), w: p.w, h: p.h }); else bad++; }
  const sizes = {}; for (const p of got) sizes[p.w + "x" + p.h] = (sizes[p.w + "x" + p.h] || 0) + 1; const top = Object.entries(sizes).sort((a, b) => b[1] - a[1])[0]; if (!top) throw new Error("Those pictures could not be opened. Use JPG or PNG pictures."); const [w, h] = top[0].split("x").map(Number);
  const every = got;
  pics = got.filter(p => p.w === w && p.h === h); const odd = got.length - pics.length; from = "pictures"; if (pics.length < 3) throw new Error("A 3D model needs at least 3 slices of the same size, and 10 or more for a good shape.");
  showPrep([odd && `${odd} of a different size left out.`, bad && `${bad} could not be opened.`].filter(Boolean).join(" ")); raw = every; plan = null; $("sortBtn").hidden = false; await sortThem(true);
}

/* ---------- mixed close-up photos ---------- */
let raw = [], plan = null;                                       // plan: places in millimetres after sorting
const VIEW = ["Top view", "Front view", "Side view"], KIND = ["fluid looks dark, brain core looks light", "fluid looks bright", "fluid looks dark, brain core looks grey"], DIR = ["top", "front", "side"];
async function sortThem(auto) {
  const r = await ask("sortPhotos", { list: raw.map(p => ({ g: p.g, w: p.w, h: p.h })) }); window.__sort = r;
  if (!r.info.length || auto && (r.clean || r.info.length < 2 && r.uneven < .035)) { if (!auto) { $("prepInfo").textContent = "These could not be sorted. Sorting needs clear photos of head scans, at least 4 in each direction."; $("prep").scrollTop = 0; } return; }
  show("pick1"); $("pick1").scrollTop = 0; $("serInfo").textContent = `Your photos are sorted into ${r.info.length === 1 ? "one group" : r.info.length + " groups"}. Each group makes its own model. Pick one.${r.left ? ` ${r.left} photos did not fit a group.` : ""}`; $("asIs").hidden = false; const box = $("series"); box.replaceChildren();
  r.info.forEach((s, k) => {
    const b = document.createElement("button"), c = document.createElement("canvas"); c.width = s.thumb.w; c.height = s.thumb.h; c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(s.thumb.data), s.thumb.w, s.thumb.h), 0, 0);
    const t = document.createElement("span"); t.append(text("b", VIEW[s.cls]), `${s.n} photos, between number ${s.first} and ${s.last}. In these, ${KIND[s.con]}.`); if (!k && r.info.length > 1) t.append(document.createElement("br"), text("em", "Best for 3D")); b.append(c, t);
    b.onclick = () => run("Cutting out the slices", async () => { const a = await ask("cutSet", { i: s.i }); pics = a.slices.map((g, j) => ({ g, w: a.w, h: a.h, at: a.z[j], no: a.from[j] + 1 })); from = "sorted"; O.plane = DIR[s.cls]; O.first = 0; showPrep(s.cls === 2 ? "Side pictures don't show which side of the head they are from, so check that the order looks right." : ""); }); box.append(b);
  });
}
$("sortBtn").onclick = () => run("Looking at the photos", () => sortThem(false));
$("asIs").onclick = () => { const p = raw[0], m = raw.filter(q => q.w === p.w && q.h === p.h); pics = m.map(q => ({ ...q, out: false })); from = "pictures"; showPrep(""); };

/* ---------- one photo with many slices ---------- */
let sheets = [], sh = null, rows = 5, cols = 4, corner = [];
async function openSheets(files) { if (!files.length) return; pics = []; sheets = files.slice().sort((a, b) => natural.compare(a.name, b.name)); from = "sheet"; await run("Opening the photo", nextSheet); }
async function nextSheet() {
  sh = await decode(sheets.shift(), 3000); if (!sh) throw new Error("That photo could not be opened. Use a JPG or PNG picture.");
  const d = sh.g.getImageData(0, 0, sh.w, sh.h).data; sh.grey = grey(d, sh.w * sh.h); corner = [[0, 0], [1, 0], [1, 1], [0, 1]]; if (!pics.length) guessGrid(); show("cut"); $("cut").scrollTop = 0; drawCut();
}
function guessGrid() {                                            // dark lines between slices repeat evenly
  const px = new Float32Array(sh.w), py = new Float32Array(sh.h); for (let y = 0; y < sh.h; y += 2) for (let x = 0; x < sh.w; x += 2) { const v = sh.grey[y * sh.w + x]; px[x] += v; py[y] += v; }
  const best = (p) => { let b = 0, k = 4; const n = p.length; for (let q = 2; q <= 12; q++) { let s = 0; for (let i = 0; i < n; i += 2) s -= p[i] * Math.cos(2 * Math.PI * q * (i + .5) / n); if (s > b) { b = s; k = q; } } return k; }; cols = best(px); rows = best(py);
}
function warp(c) {                                                // unit square onto the four corners
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = c, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, a = x1 - x2, b = x3 - x2, d = y1 - y2, e = y3 - y2, q = a * e - b * d, g = (sx * e - b * sy) / q, h = (a * sy - sx * d) / q;
  return (u, v) => { const w = g * u + h * v + 1; return [((x1 - x0 + g * x1) * u + (x3 - x0 + h * x3) * v + x0) / w, ((y1 - y0 + g * y1) * u + (y3 - y0 + h * y3) * v + y0) / w]; };
}
const PADC = 16;
function drawCut() {
  const c = $("cutCanvas"), W = c.clientWidth || 340, iw = W - 2 * PADC, ih = Math.min(iw * sh.h / sh.w, innerHeight * .56), s = Math.min(iw / sh.w, ih / sh.h), w = sh.w * s, h = sh.h * s, d = Math.min(devicePixelRatio || 1, 2); c.style.height = h + 2 * PADC + "px"; c.width = W * d; c.height = (h + 2 * PADC) * d; const ox = (W - w) / 2, g = c.getContext("2d"); sh.box = [ox, PADC, w, h];
  g.scale(d, d); g.imageSmoothingQuality = "high"; g.drawImage(sh.c, ox, PADC, w, h); const f = warp(corner), P = (u, v) => { const [x, y] = f(u, v); return [ox + x * w, PADC + y * h]; };
  g.lineWidth = 1.5; g.strokeStyle = "#ffb65c"; g.beginPath(); for (let i = 0; i <= cols; i++) { g.moveTo(...P(i / cols, 0)); g.lineTo(...P(i / cols, 1)); } for (let i = 0; i <= rows; i++) { g.moveTo(...P(0, i / rows)); g.lineTo(...P(1, i / rows)); } g.stroke();
  for (const [x, y] of corner) { g.beginPath(); g.arc(ox + x * w, PADC + y * h, 12, 0, 7); g.fillStyle = "#ffb65c66"; g.fill(); g.lineWidth = 2.5; g.stroke(); } $("cols").textContent = cols; $("rows").textContent = rows; $("cutGo").textContent = sheets.length ? "Cut, then next sheet" : "Cut into slices";
}
{ const c = $("cutCanvas"); let hold = -1, off = [0, 0]; const at = e => { const r = c.getBoundingClientRect(), [x, y, w, h] = sh.box; return [(e.clientX - r.left - x) / w, (e.clientY - r.top - y) / h]; };
  c.onpointerdown = e => { const p = at(e), [, , w, h] = sh.box; let b = 70; hold = -1; corner.forEach((k, i) => { const q = Math.hypot((k[0] - p[0]) * w, (k[1] - p[1]) * h); if (q < b) { b = q; hold = i; } }); if (hold >= 0) { off = [corner[hold][0] - p[0], corner[hold][1] - p[1]]; c.setPointerCapture(e.pointerId); } };
  c.onpointermove = e => { if (hold < 0) return; const p = at(e), i = hold; let x = clamp(p[0] + off[0], 0, 1), y = clamp(p[1] + off[1], 0, 1); x = i === 0 || i === 3 ? Math.min(x, .45) : Math.max(x, .55); y = i < 2 ? Math.min(y, .45) : Math.max(y, .55); corner[i] = [x, y]; drawCut(); }; c.onpointerup = c.onpointercancel = () => { hold = -1; }; }
for (const b of all(".steps button")) b.onclick = () => { if (b.dataset.c) cols = clamp(cols + +b.dataset.c, 1, 15); else rows = clamp(rows + +b.dataset.r, 1, 15); drawCut(); };
$("cutGo").onclick = () => run("Cutting the slices", async () => {
  await new Promise(r => setTimeout(r, 40)); const f = warp(corner), dist = (a, b) => Math.hypot((a[0] - b[0]) * sh.w, (a[1] - b[1]) * sh.h), cw = (dist(corner[0], corner[1]) + dist(corner[3], corner[2])) / 2 / cols, ch = (dist(corner[0], corner[3]) + dist(corner[1], corner[2])) / 2 / rows;
  let w, h; if (pics.length) ({ w, h } = pics[0]); else { const s = Math.min(1, 360 / Math.max(cw, ch)); w = Math.max(16, Math.round(cw * s)); h = Math.max(16, Math.round(ch * s)); }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const g = new Uint8Array(w * h), I = .012; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [a, b] = f((c + I + (x + .5) / w * (1 - 2 * I)) / cols, (r + I + (y + .5) / h * (1 - 2 * I)) / rows), X = clamp(a * sh.w - .5, 0, sh.w - 1.01), Y = clamp(b * sh.h - .5, 0, sh.h - 1.01), i = X | 0, j = Y | 0, u = X - i, v = Y - j, o = j * sh.w + i; g[y * w + x] = (sh.grey[o] * (1 - u) + sh.grey[o + 1] * u) * (1 - v) + (sh.grey[o + sh.w] * (1 - u) + sh.grey[o + sh.w + 1] * u) * v; }
    pics.push({ g, w, h });
  }
  if (sheets.length) return nextSheet();
  const spread = pics.map(p => { let s = 0, q = 0, n = 0; for (let i = 0; i < p.g.length; i += 3) { s += p.g[i]; q += p.g[i] ** 2; n++; } return Math.sqrt(q / n - (s / n) ** 2); }), mid = spread.slice().sort((a, b) => a - b)[spread.length >> 1]; pics.forEach((p, i) => p.out = spread[i] < mid * .22);
  if (pics.length < 3) throw new Error("A 3D model needs at least 3 slices, and 10 or more for a good shape."); showPrep("");
});

/* ---------- check the slices ---------- */
const O = { plane: "top", first: 0 }, ENDS = { top: ["Feet end", "Head end"], front: ["Front", "Back"], side: ["Left side", "Right side"] };
let note = "";
function showPrep(n) {
  note = n; show("prep"); $("prep").scrollTop = 0; const box = $("thumbs"); box.replaceChildren(); box.scrollTop = 0;
  pics.forEach((p, i) => { const b = document.createElement("button"), c = document.createElement("canvas"), s = Math.min(1, 130 / Math.max(p.w, p.h)); c.width = p.w * s; c.height = p.h * s; const d = new ImageData(c.width, c.height); for (let y = 0, o = 0; y < c.height; y++) for (let x = 0; x < c.width; x++, o += 4) { d.data[o] = d.data[o + 1] = d.data[o + 2] = p.g[(y / s | 0) * p.w + (x / s | 0)]; d.data[o + 3] = 255; } c.getContext("2d").putImageData(d, 0, 0); b.append(c, text("i", p.no || i + 1)); b.onclick = () => { p.out = !p.out; prepSync(b, p); }; box.append(b); b.classList.toggle("out", !!p.out); b.setAttribute("aria-label", `Slice ${i + 1}`); });
  $("sortBtn").hidden = from !== "pictures"; $("align").checked = from === "sheet"; $("align").parentElement.hidden = from === "sorted"; $("mmW").value = Math.round(240 * pics[0].w / Math.max(pics[0].w, pics[0].h)); $("mmG").value = clamp(170 / pics.length, 1, 6).toFixed(1); if (from === "sorted") { $("mmW").value = pics[0].w; $("mmG").value = ((pics.at(-1).at - pics[0].at) / (pics.length - 1)).toFixed(1); } prepSync();
}
function prepSync(b, p) { if (b) b.classList.toggle("out", p.out); const n = pics.filter(q => !q.out).length; $("prepInfo").textContent = `${n} slices, in order${from === "sorted" ? " (numbers are your photos)" : ""}. Tap one to leave it out, such as a blank or an overview picture. ${n < 10 ? "With so few, the model will be rough. " : ""}${note}`; $("prepGo").disabled = n < 3; for (const x of $("plane").children) x.classList.toggle("on", x.dataset.v === O.plane); for (const x of $("first").children) { x.textContent = ENDS[O.plane][x.dataset.v]; x.classList.toggle("on", +x.dataset.v === O.first); } }
for (const b of $("plane").children) b.onclick = () => { O.plane = b.dataset.v; O.first = 0; prepSync(); }; for (const b of $("first").children) b.onclick = () => { O.first = +b.dataset.v; prepSync(); };
function spacing(use) { const g = clamp(+$("mmG").value || 4, .1, 50); if (from !== "sorted") return { gap: g }; const a = (pics.at(-1).at - pics[0].at) / (pics.length - 1), z = use.map(p => p.at); return { gap: g / a, at: O.first ? z.map(v => -v).reverse() : z }; }
$("prepGo").onclick = () => run("Stacking the slices", async () => { const use = pics.filter(p => !p.out); const v = await ask("fromPictures", { slices: use.map(p => p.g.buffer.slice(0)), w: use[0].w, h: use[0].h, width: clamp(+$("mmW").value || 240, 10, 2000), ...spacing(use), plane: O.plane, reverse: O.first === 1, align: $("align").checked }); openVolume(v, "MRI scan"); });

/* ---------- 3D view ---------- */
let R = null, vol = null, mask = null, flat = false, S = {}, dirty = false, partAt = null;
let map = null;                              // which side of the block is which side of the body
const drawKey = "mri-draw-" + VERSION, remember = v => { try { localStorage.setItem(drawKey, v); } catch {} }, recall = () => { try { return +localStorage.getItem(drawKey) || 0; } catch { return 0; } };
let losses = recall();                                           // how often the graphics chip gave up: twice means use the backup from now on
function startDrawing() { if (R && !R.dead) return; if (losses < 2) try { R = new Renderer($("gl"), lost); return; } catch (e) { console.warn(e.message); } R = new SimpleRenderer($("gl")); }
function lost() { if (!document.hidden) { losses++; remember(losses); } setTimeout(() => { if (!vol) return; startDrawing(); R.setVolume(vol); if (mask) R.setPart(mask); redraw(); tell(R.simple ? "This phone's graphics had trouble, so a simpler drawing is used." : "The drawing was restarted."); }, 350); }
function openVolume(v, name) {
  startDrawing(); vol = v; mask = null; partAt = null; R.setVolume(v); map = [0, 1, 2].map(() => null); const left = [0, 1, 2];
  const pairs = []; for (let b = 0; b < 3; b++) for (let p = 0; p < 3; p++) pairs.push([Math.abs(v.axes[b][p]), b, p]); pairs.sort((a, b) => b[0] - a[0]); for (const [, b, p] of pairs) if (!map[p] && left.includes(b)) { map[p] = { b, s: v.axes[b][p] < 0 ? -1 : 1 }; left.splice(left.indexOf(b), 1); }
  S = { look: 0, peel: 0, iso: v.iso, bright: 1, stretch: 0, cut: [0, 0, 0], show: 1, reach: 52, split: 2.5, plane: v.plane || "top", pos: { top: .5, front: .5, side: .5 } }; $("peel").max = Math.max(4, Math.min(40, Math.floor(v.deep * .8))); $("name").value = name.replace(/[^\p{L}\p{N} ._-]/gu, " ").trim().slice(0, 60);
  resetView(); setFlat(false); show("view"); sheet(null); viewSync(); redraw(); tell("Drag to turn, pinch to zoom"); if (window.__t) window.__t();
}
let cam = {}; function resetView() { cam = { yaw: .55, pitch: .22, zoom: 1.5, pan: [0, 0] }; redraw(); }
/* turntable: screen axes written in body directions (x: left, y: up, z: to the front) */
function screenAxes() { const { yaw, pitch } = cam, cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch); return [[cy, 0, -sy], [-sy * sp, cp, -cy * sp], [sy * cp, sp, cy * cp]]; }
function rot() { const o = new Float32Array(9); screenAxes().forEach((a, i) => { const l = [a[0], -a[2], a[1]]; for (let b = 0; b < 3; b++) o[i * 3 + b] = vol.axes[b][0] * l[0] + vol.axes[b][1] * l[1] + vol.axes[b][2] * l[2]; }); return o; }
const stretch = () => Math.pow(3, S.stretch);
function limits() { const lo = [0, 0, 0], hi = [1, 1, 1]; [1, 1, -1].forEach((dir, p) => { const c = S.cut[p]; if (!c) return; const { b, s } = map[p], low = c * dir * s < 0, a = Math.abs(c) * .97; if (low) lo[b] = a; else hi[b] = 1 - a; }); return { lo, hi }; }
/* cut sliders: dragging towards a name cuts that side away */
function state() { const up = sheetOpen ? $("sheet-" + sheetOpen).offsetHeight : 0, H = $("gl").clientHeight, m = Math.min($("gl").clientWidth, H), wide = innerWidth > innerHeight; const fit = up && !wide ? Math.min(1, (H - up) * .98 / m) : 1, y = up && !wide ? up / m : .06; return { rot: rot(), zoom: cam.zoom * fit, pan: [cam.pan[0] - (up && wide ? $("sheet-" + sheetOpen).offsetWidth / m : 0), cam.pan[1] + y], iso: S.iso, peel: S.peel, bright: S.bright, mode: S.look, part: mask ? S.show : 0, ...limits(), stretch: stretch() }; }
function redraw() { dirty = true; } const move = () => { dirty = true; };
const dpr = () => Math.min(devicePixelRatio || 1, 2);
function frame() {
  requestAnimationFrame(frame); if (screen !== "view" || !vol) return;
  if (flat) { if (dirty) { dirty = false; drawFlat(); } return; }
  try { if (dirty) { dirty = false; R.ask(state()); faceSync(); } R.step(); } catch (e) { console.warn(e.message); if (!R.simple) { losses = 2; remember(2); R.dead = true; lost(); } }
}
requestAnimationFrame(frame); addEventListener("resize", () => { redraw(); if (screen === "cut") drawCut(); });
const VIEWS = [["Front", 0, 0], ["Left side", Math.PI / 2, 0], ["Back", Math.PI, 0], ["Right side", -Math.PI / 2, 0], ["Top", 0, Math.PI / 2], ["Bottom", 0, -Math.PI / 2]];
function facing() { const z = screenAxes()[2], d = [z[2], z[0], -z[2], -z[0], z[1], -z[1]]; return d.indexOf(Math.max(...d)); }
function faceSync() { const n = VIEWS[facing()][0]; $("face").textContent = vol.known ? n : n.replace(/Left side|Right side/, "Side"); }
$("face").onclick = () => { const i = facing(), z = screenAxes()[2], on = Math.max(...z.map(Math.abs)) > .995, [, y, p] = VIEWS[on ? (i + 1) % 6 : i]; cam.yaw = y; cam.pitch = p; cam.pan = [0, 0]; redraw(); };

/* fingers */
{ const pts = new Map(); let start = null, moved = 0, lastTap = 0;
  const wire = c => {
    c.addEventListener("pointerdown", e => { c.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); if (pts.size === 1) { moved = 0; start = [e.clientX, e.clientY]; } else moved = 99; });
    c.addEventListener("pointermove", e => {
      const p = pts.get(e.pointerId); if (!p) return; const dx = e.clientX - p[0], dy = e.clientY - p[1], m = Math.min(c.clientWidth, c.clientHeight); moved += Math.hypot(dx, dy);
      if (pts.size === 1) { if (moved > 6) { if (flat) { const k = S.plane; S.pos[k] = clamp(S.pos[k] + dy / c.clientHeight * .9, 0, 1); $("flatPos").value = S.pos[k]; } else { cam.yaw -= dx / m * 3.4; cam.pitch = clamp(cam.pitch + dy / m * 3.4, -1.571, 1.571); } move(); } }
      else if (!flat) { const [a, b] = [...pts.values()], o = a === p ? b : a, d0 = Math.hypot(p[0] - o[0], p[1] - o[1]), d1 = Math.hypot(e.clientX - o[0], e.clientY - o[1]); cam.zoom = clamp(cam.zoom * d1 / Math.max(20, d0), .4, 8); cam.pan[0] += dx / m; cam.pan[1] -= dy / m; move(); }
      p[0] = e.clientX; p[1] = e.clientY;
    });
    const up = e => { if (!pts.delete(e.pointerId) || pts.size || e.type === "pointercancel") return; redraw(); if (moved > 8) return; const now = performance.now(); if (sheetOpen === "part") { flat ? tapFlat(...start) : tap3D(...start); } else if (now - lastTap < 320 && !flat) resetView(); lastTap = now; };
    c.addEventListener("pointerup", up); c.addEventListener("pointercancel", up); c.addEventListener("wheel", e => { e.preventDefault(); if (!flat) { cam.zoom = clamp(cam.zoom * Math.exp(-e.deltaY / 600), .4, 8); move(); } }, { passive: false });
  }; wire($("gl")); wire($("flat")); }

/* ---------- flat slices ---------- */
const PL = { top: [0, 1, 1, 1, 2], front: [0, 2, 1, -1, 1], side: [1, 2, 1, -1, 0] };                  // across, down, their directions, through
let flatBox = null; const small = document.createElement("canvas");
const maskAt = (a, b, c) => { const [x, y, z] = vol.part, X = clamp(a * x - .5, 0, x - 1.01), Y = clamp(b * y - .5, 0, y - 1.01), Z = clamp(c * z - .5, 0, z - 1.01), i = X | 0, j = Y | 0, k = Z | 0, u = X - i, v = Y - j, w = Z - k, o = (k * y + j) * x + i, n = x * y, L = q => (mask[q] * (1 - u) + mask[q + 1] * u) * (1 - v) + (mask[q + x] * (1 - u) + mask[q + x + 1] * u) * v; return L(o) * (1 - w) + L(o + n) * w; };
function drawFlat() {
  const [h, v, sh1, sv, t] = PL[S.plane], N = [vol.nx, vol.ny, vol.nz], A = map[h], B = map[v], C = map[t], w = N[A.b], ht = N[B.b], fa = A.s * sh1 > 0, fb = B.s * sv > 0; let pos = S.pos[S.plane]; if (C.s < 0) pos = 1 - pos; const q = [0, 0, 0]; q[C.b] = Math.round(pos * (N[C.b] - 1)); const st = [1, vol.nx, vol.nx * vol.ny];
  small.width = w; small.height = ht; const im = new ImageData(w, ht), d = im.data, base = q[C.b] * st[C.b], T = vol.tex, F = [0, 0, 0]; F[C.b] = (q[C.b] + .5) / N[C.b];
  for (let y = 0, o = 0; y < ht; y++) { const Y = fb ? y : ht - 1 - y; F[B.b] = (Y + .5) / ht; for (let x = 0; x < w; x++, o += 4) { const X = fa ? x : w - 1 - x, g = Math.min(255, T[(base + Y * st[B.b] + X * st[A.b]) * 4] * S.bright); d[o] = d[o + 1] = d[o + 2] = g; d[o + 3] = 255; if (mask) { F[A.b] = (X + .5) / w; const m = maskAt(F[0], F[1], F[2]); if (m > 110) { const e = m < 150 ? .85 : .42; d[o] = g * (1 - e) + 30 * e; d[o + 1] = g * (1 - e) + 214 * e; d[o + 2] = g * (1 - e) + 189 * e; } } } }
  small.getContext("2d").putImageData(im, 0, 0); const c = $("flat"), W = c.clientWidth, H = c.clientHeight, k = dpr(); c.width = W * k; c.height = H * k; const g = c.getContext("2d"), len = i => N[i] * (i === 2 ? stretch() : 1), top = $("flatBar").offsetTop + $("flatBar").offsetHeight + 6, bot = H - (sheetOpen && innerWidth < innerHeight ? $("sheet-" + sheetOpen).offsetHeight : 104) - 26, s = Math.min((W - 20) / len(A.b), Math.max(80, bot - top) / len(B.b)), dw = len(A.b) * s, dh = len(B.b) * s, x = (W - dw) / 2, y = top + (bot - top - dh) / 2;
  g.scale(k, k); g.imageSmoothingQuality = "high"; g.drawImage(small, x, y, dw, dh); flatBox = { x, y, dw, dh, A, B, C, fa, fb, t: F[C.b] };
  g.font = "600 13px system-ui"; g.fillStyle = "#a3adb5"; g.textAlign = "left"; const L = S.plane === "side" ? ["Front", "Back"] : vol.known ? ["Right", "Left"] : null; if (L) { g.fillText(L[0], Math.max(6, x), Math.min(H - 110, y + dh + 16)); g.textAlign = "right"; g.fillText(L[1], Math.min(W - 6, x + dw), Math.min(H - 110, y + dh + 16)); }
}
function setFlat(on) { flat = on; $("flat").hidden = !on; $("gl").hidden = on; $("flatBar").hidden = !on; $("face").hidden = on; $("modeText").textContent = on ? "3D" : "Slices"; if (on) $("toast").textContent = ""; viewSync(); redraw(); }
$("mode").onclick = () => setFlat(!flat); $("flatPos").oninput = e => { S.pos[S.plane] = +e.target.value; redraw(); }; for (const b of $("flatPlane").children) b.onclick = () => { S.plane = b.dataset.v; viewSync(); redraw(); };

/* ---------- pick a part ---------- */
function tapFlat(cx, cy) { const f = flatBox, r = $("flat").getBoundingClientRect(), u = (cx - r.left - f.x) / f.dw, v = (cy - r.top - f.y) / f.dh; if (u < 0 || v < 0 || u > 1 || v > 1) return; const p = [0, 0, 0]; p[f.A.b] = f.fa ? u : 1 - u; p[f.B.b] = f.fb ? v : 1 - v; p[f.C.b] = f.t; partAt = p; doPick(true); }
function tap3D(cx, cy) {
  const c = $("gl"), r = c.getBoundingClientRect(), s = state(), W = c.clientWidth, H = c.clientHeight, m = Math.min(W, H), x = (((cx - r.left) / W * 2 - 1) * W / m - s.pan[0]) / s.zoom, y = ((1 - (cy - r.top) / H * 2) * H / m - s.pan[1]) / s.zoom, M = s.rot, d = blockSize(vol, s.stretch), pl = peelLevel(vol, S.peel) * 255, N = [vol.nx, vol.ny, vol.nz];
  for (let t = 1.6; t > -1.6; t -= .004) { const q = [0, 1, 2].map(i => (M[i] * x + M[3 + i] * y + M[6 + i] * t) / d[i] + .5); if (q.some((v, i) => v < s.lo[i] || v > s.hi[i])) continue; const g = q.map((v, i) => Math.min(N[i] - 1, v * N[i] | 0)), o = ((g[2] * N[1] + g[1]) * N[0] + g[0]) * 4; if (vol.tex[o + 1] > S.iso && vol.tex[o + 2] > pl + 2) { partAt = q.map((v, i) => clamp(v - M[6 + i] * .012 / d[i], 0, 1)); doPick(true); return; } } tell("Tap on the model.");
}
let picking = false, again = false;
async function doPick(fresh) {
  if (!partAt) return; if (picking) { again = true; return; } picking = true; $("partMsg").textContent = "Looking for its edges…"; if (fresh && !mask) S.show = flat ? 1 : 2;
  try { do { again = false; const v = vol, r = await ask("pick", { at: partAt, reach: S.reach, split: S.split }); if (v !== vol) return; if (r.empty) { $("partMsg").textContent = "Nothing solid there. Tap the middle of the part, or lower Separate from the rest."; } else { mask = r.mask; R.setPart(mask); $("partMsg").textContent = `Got it: about ${r.share < .01 ? "1" : Math.round(r.share * 100)}% of the scan. ${r.share > .7 ? "Too much? Lower Spread further, or raise Separate from the rest." : flat ? "Tap In glass to see it in 3D." : "Tap another part to change."}`; } viewSync(); redraw(); } while (again); } catch (e) { $("partMsg").textContent = e.message; } finally { picking = false; }
}
$("partClear").onclick = () => { mask = null; partAt = null; R.setPart(null); $("partMsg").textContent = pickHint(); viewSync(); redraw(); };
const pickHint = () => flat ? "Tap the part you want in the slice above." : "Tap the part you want on the model. It is easier in Slices, or after you cut the model open.";

/* ---------- controls ---------- */
function sheet(n) { sheetOpen = n; for (const s of all(".sheet")) s.hidden = s.id !== "sheet-" + n; $("bar").hidden = !!n; if (n) $("toast").textContent = ""; if (vol) { if (n === "part" && !mask) { if (!flat && !S.cut.some(Boolean)) setFlat(true); $("partMsg").textContent = pickHint(); } if ((n === "slice" || n === "look") && flat) setFlat(false); redraw(); } }
for (const b of all("[data-sheet]")) b.onclick = () => sheet(b.dataset.sheet); for (const b of all(".done")) b.onclick = () => { const p = sheetOpen === "part" && mask && flat; sheet(null); if (p) setFlat(false); };
function viewSync() {
  if (!vol) return; for (const k of ["peel", "iso", "bright", "stretch", "reach", "split"]) $(k).value = S[k]; ["cutL", "cutP", "cutS"].forEach((k, i) => $(k).value = S.cut[i]); for (const b of $("look").children) b.classList.toggle("on", +b.dataset.v === S.look); for (const b of $("partShow").children) { b.classList.toggle("on", +b.dataset.v === S.show && !!mask); b.disabled = !mask; }
  for (const b of $("flatPlane").children) b.classList.toggle("on", b.dataset.v === S.plane); $("flatPos").value = S.pos[S.plane]; $("cutA").textContent = vol.known ? "Right" : "Side"; $("cutB").textContent = vol.known ? "Left" : "Side";
}
for (const k of ["peel", "iso", "bright", "stretch"]) $(k).oninput = e => { S[k] = +e.target.value; if (k === "stretch" && Math.abs(S[k]) < .04) S[k] = 0; move(); };
["cutL", "cutP", "cutS"].forEach((k, i) => $(k).oninput = e => { let v = +e.target.value; if (Math.abs(v) < .03) v = 0; S.cut[i] = v; move(); });
for (const k of ["reach", "split"]) $(k).onchange = e => { S[k] = +e.target.value; doPick(); };
for (const b of $("look").children) b.onclick = () => { S.look = +b.dataset.v; viewSync(); redraw(); }; for (const b of $("partShow").children) b.onclick = () => { S.show = +b.dataset.v; if (S.show > 1 && flat) setFlat(false); viewSync(); redraw(); };
$("lookReset").onclick = () => { Object.assign(S, { look: 0, peel: 0, iso: vol.iso, bright: 1, stretch: 0 }); viewSync(); redraw(); }; $("cutReset").onclick = () => { S.cut = [0, 0, 0]; viewSync(); redraw(); };

/* ---------- save ---------- */
const fileName = ext => ($("name").value.replace(/[^\p{L}\p{N} ._-]/gu, " ").trim() || "MRI 3D") + ext;
async function give(blob, name) {                                 // phone app: share sheet. browser: download
  if (native) {
    const call = (p, m, o) => window.Capacitor.nativePromise(p, m, o), b = new Uint8Array(await blob.arrayBuffer()), step = 3 * 2 ** 18; let uri;
    for (let i = 0; i < b.length; i += step) { const part = b.subarray(i, i + step); let s = ""; for (let j = 0; j < part.length; j += 8192) s += String.fromCharCode.apply(null, part.subarray(j, j + 8192)); const o = { path: name, data: btoa(s), directory: "CACHE" }; if (i) await call("Filesystem", "appendFile", o); else uri = (await call("Filesystem", "writeFile", o)).uri; busy("Writing the file", i / b.length); }
    try { await call("Share", "share", { title: name, files: [uri] }); } catch (e) { if (!/cancel/i.test(e.message || "")) throw e; } return;
  }
  const f = new File([blob], name, { type: blob.type }); if (iOS && navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === "AbortError") return; } }
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); tell("Saved to your downloads.");
}
const shot = async (type, q) => { const s = sheetOpen; sheetOpen = null; if (!flat) { const st = state(); sheetOpen = s; const b = await R.snap(st, type, q); redraw(); return b; } drawFlat(); return new Promise(ok => $("flat").toBlob(b => { sheetOpen = s; drawFlat(); ok(b); }, type, q)); };
$("savePng").onclick = () => run("Saving the picture", async () => { await give(await shot("image/png"), fileName(".png")); redraw(); });
$("saveStl").onclick = () => run("Making the 3D print file", async () => { const r = await ask("mesh", { what: mask && S.show === 3 ? "part" : "all", iso: S.iso, peel: S.peel, ...limits(), stretch: stretch() }); await give(new Blob([r.stl], { type: "model/stl" }), fileName(".stl")); });
const db = () => new Promise((ok, no) => { const r = indexedDB.open("mri3d", 1); r.onupgradeneeded = () => { r.result.createObjectStore("list", { keyPath: "id" }); r.result.createObjectStore("data"); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(new Error("The phone's storage could not be opened.")); });
const done = t => new Promise((ok, no) => { t.oncomplete = ok; t.onerror = t.onabort = () => no(new Error("There is not enough free space on the phone.")); }), got = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
$("saveApp").onclick = () => run("Saving", async () => {
  const v = await ask("raw"); let gz = null, buf = null; if (window.CompressionStream) gz = await new Response(new Blob([v.R]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer(); else buf = v.R.buffer; const big = await createImageBitmap(await shot("image/jpeg", .8)), c = document.createElement("canvas"), m = Math.min(big.width, big.height); c.width = c.height = 160; c.getContext("2d").drawImage(big, (big.width - m) / 2, (big.height - m) / 2 - m * .03, m, m, 0, 0, 160, 160);
  const id = Date.now(), d = await db(), t = d.transaction(["list", "data"], "readwrite"), { R: _, ...rest } = v; t.objectStore("list").put({ id, name: $("name").value.trim() || "MRI scan", thumb: c.toDataURL("image/jpeg", .8), look: { ...S, look: S.look } }); t.objectStore("data").put({ ...rest, gz, buf, known: vol.known }, id); await done(t); d.close(); navigator.storage?.persist?.(); sheet(null); tell("Saved. Find it on the first screen."); redraw();
});
async function listSaved() {
  let list = []; try { const d = await db(); list = await got(d.transaction("list").objectStore("list").getAll()); d.close(); } catch {} $("savedBox").hidden = !list.length; const box = $("saved"); box.replaceChildren();
  for (const s of list.reverse()) {
    const e = document.createElement("div"), o = document.createElement("button"), im = new Image(), t = document.createElement("span"), x = text("button", "Delete"); e.className = "sv"; o.className = "o"; x.className = "link"; im.src = s.thumb; im.alt = ""; t.append(text("b", s.name), text("small", new Date(s.id).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }))); o.append(im, t); e.append(o, x); box.append(e);
    o.onclick = ok(() => run("Opening the model", async () => { const d = await db(), v = await got(d.transaction("data").objectStore("data").get(s.id)); d.close(); openVolume(await ask("fromSaved", v), s.name); Object.assign(S, s.look, { show: 1 }); viewSync(); redraw(); }));
    x.onclick = async () => { if (x.textContent === "Delete") { x.textContent = "Sure?"; setTimeout(() => x.textContent = "Delete", 3000); return; } const d = await db(), t = d.transaction(["list", "data"], "readwrite"); t.objectStore("list").delete(s.id); t.objectStore("data").delete(s.id); await done(t); d.close(); listSaved(); };
  }
}
listSaved();

/* ---------- install and update ---------- */
$("ver").textContent = VERSION; const msg = t => { $("updMsg").innerHTML = t; }; let prompt = null;
$("install").hidden = native || matchMedia("(display-mode: standalone)").matches;
addEventListener("beforeinstallprompt", e => { e.preventDefault(); prompt = e; }); addEventListener("appinstalled", () => { $("install").hidden = true; msg("Installed. Open MRI 3D from your home screen."); });
$("install").onclick = async () => { if (prompt) { prompt.prompt(); await prompt.userChoice; prompt = null; } else msg(iOS ? "In Safari, tap the Share button, then <b>Add to Home Screen</b>." : "Open the browser menu and tap <b>Install app</b> or <b>Add to Home screen</b>."); };
const newer = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
let updating = false;
$("update").onclick = async () => {
  if (updating) return; updating = true; msg("Checking for a new version…");
  try {
    if (native) {
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { cache: "no-store" }); if (!r.ok) throw 0; const v = (await r.json()).tag_name.replace(/^v/, ""); if (!/^[\d.]+$/.test(v) || !newer(v, VERSION)) return msg(`You have the latest version (${VERSION}).`);
      const url = `https://github.com/${REPO}/releases/latest/download/${APK}`; msg(`Downloading version ${v} in your browser. When it finishes, open ${APK} and tap Update. If nothing happens, <a href="${url}" target="_blank" rel="noopener">download it here</a>.`); setTimeout(() => { location.href = url; }, 400); return;
    }
    const reg = await navigator.serviceWorker?.getRegistration(); if (!reg) { location.reload(); return; } await reg.update(); const w = reg.installing || reg.waiting; if (!w) return msg(`You have the latest version (${VERSION}).`); msg("Downloading the new version…");
    await new Promise((ok, no) => { if (w.state === "installed") ok(); w.addEventListener("statechange", () => w.state === "installed" ? ok() : w.state === "redundant" && no()); }); navigator.serviceWorker.addEventListener("controllerchange", () => location.reload(), { once: true }); w.postMessage("go");
  } catch { msg("Could not check. Connect to the internet and try again."); } finally { updating = false; }
};
if ("serviceWorker" in navigator && !native && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js").catch(() => {});
