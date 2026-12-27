/* Keeps the whole app on the phone. For an update: change V here, VERSION in app.js and version.json. */
const V = "1.1.1", CACHE = "mri3d-" + V;
const FILES = ["./", "index.html", "style.css", "app.js", "render.js", "worker.js", "sort.js", "sort.bin", "sample.bin", "manifest.json", "version.json", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png",
  "vendor/decoders.js", "vendor/jpeg2000.js", "vendor/openjpegwasm_decode.wasm", "vendor/jpegls.js", "vendor/charlswasm_decode.wasm"];
self.addEventListener("install", e => e.waitUntil((async () => { await (await caches.open(CACHE)).addAll(FILES.map(u => new Request(u, { cache: "reload" }))); if (!self.registration.active) self.skipWaiting(); })()));
self.addEventListener("message", e => { if (e.data === "go") self.skipWaiting(); });
self.addEventListener("activate", e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith("mri3d-") && k !== CACHE) await caches.delete(k); await clients.claim(); })()));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url); if (e.request.method !== "GET" || u.origin !== location.origin) return;
  e.respondWith((async () => (await (await caches.open(CACHE)).match(e.request.mode === "navigate" ? "index.html" : e.request, { ignoreSearch: true })) || fetch(e.request))());
});
