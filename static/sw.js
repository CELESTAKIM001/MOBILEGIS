// Offline shell: cache app files and campus data; map tiles are not cached.
const CACHE = "dekut-v3";
const SHELL = ["/", "/static/style.css?v=3", "/static/app.js?v=3", "/static/icons/icon-192.png", "/static/icons/crest.png",
  "/static/data/buildings.geojson", "/static/data/areas.geojson", "/static/data/lines.geojson", "/static/data/places.json", "/static/data/graph.json",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css", "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map((u) => c.add(u)))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET") return;
  const ours = u.origin === location.origin || u.hostname === "unpkg.com";
  if (!ours) return; // tiles etc. go straight to the network
  if (r.mode === "navigate") { // page: network first, cached copy when offline
    e.respondWith(fetch(r).then((res) => { const c = res.clone(); caches.open(CACHE).then((x) => x.put("/", c)); return res; }).catch(() => caches.match("/")));
    return;
  }
  e.respondWith(caches.match(r).then((hit) => {
    const net = fetch(r).then((res) => { if (res.ok) { const c = res.clone(); caches.open(CACHE).then((x) => x.put(r, c)); } return res; }).catch(() => hit);
    return hit || net;
  }));
});
