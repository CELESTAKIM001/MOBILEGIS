(() => {
  const $ = (s) => document.querySelector(s);
  const COLORS = { academic: "#2563eb", hostels: "#7c3aed", services: "#0d9488", sports: "#ea580c", parking: "#64748b", farm: "#65a30d" };
  const ICON = {
    swap: '<svg viewBox="0 0 24 24" class="ic"><path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3"/></svg>',
    x: '<svg viewBox="0 0 24 24" class="ic"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    plus: '<svg viewBox="0 0 24 24" class="ic"><path d="M12 5v14M5 12h14"/></svg>',
    nav: '<svg viewBox="0 0 24 24" class="ic"><path d="M3 11 21 3l-8 18-2-8-8-2Z"/></svg>',
    share: '<svg viewBox="0 0 24 24" class="ic"><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="m8.2 10.8 7.6-3.6M8.2 13.2l7.6 3.6"/></svg>',
  };

  /* ---------- geometry ---------- */
  const M_LAT = 110540, M_LON = 111320;
  const dist = (a, b) =>
    Math.hypot((a[0] - b[0]) * M_LAT, (a[1] - b[1]) * M_LON * Math.cos((a[0] * Math.PI) / 180));
  const fmtDist = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
  const fmtTime = (m) => { const min = Math.max(1, Math.round(m / 80)); return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`; }; // ~4.8 km/h

  /* ---------- router (A* over graph.json) ---------- */
  function makeRouter(g) {
    const nodes = g.nodes.map((n) => [n[1], n[0]]); // [lat, lon]
    const adj = nodes.map(() => []);
    g.edges.forEach(([a, b, d]) => { adj[a].push([b, d]); adj[b].push([a, d]); });
    const nearest = (p) => {
      let best = 0, bd = Infinity;
      for (let i = 0; i < nodes.length; i++) { const d = dist(p, nodes[i]); if (d < bd) { bd = d; best = i; } }
      return [best, bd];
    };
    function route(a, b) {
      const [s, ds] = nearest(a), [t, dt] = nearest(b);
      if (s === t) return { path: [], s, t, ds, dt, meters: dist(a, b), nodes };
      const n = nodes.length, gs = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1);
      const heap = [[dist(nodes[s], nodes[t]), s]];
      gs[s] = 0;
      const push = (x) => { heap.push(x); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
      const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { let l = 2 * i + 1, r = l + 1, m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
      while (heap.length) {
        const [, u] = pop();
        if (u === t) break;
        for (const [v, w] of adj[u]) {
          const ng = gs[u] + w;
          if (ng < gs[v]) { gs[v] = ng; prev[v] = u; push([ng + dist(nodes[v], nodes[t]), v]); }
        }
      }
      if (!isFinite(gs[t])) return null;
      const path = []; for (let v = t; v !== -1; v = prev[v]) path.push(v);
      path.reverse();
      return { path, s, t, ds, dt, meters: ds + gs[t] + dt, nodes };
    }
    return { route };
  }

  /* ---------- state ---------- */
  const MAX_STOPS = 3;
  const st = { labels: { academic: "Academic", hostels: "Hostels", services: "Services", sports: "Sports", parking: "Parking", farm: "Farm" },
    places: [], cat: "all", to: null, wp: [null, null], slot: null, mode: null, follow: false, info: null, panel: null };
  let coreBox, map, router, me = null, inCampus = false, watchId = null, lastRoute = 0, campusBox;
  const markers = new Map();
  const routeLayer = L.layerGroup(), meLayer = L.layerGroup(), pins = L.layerGroup(), ov = {}, base = {};
  const CAMPUS_BOX = L.latLngBounds([-0.405, 36.95], [-0.377, 36.975]);

  /* ---------- helpers ---------- */
  let toastTimer;
  function toast(msg, ms = 3200) {
    const t = $("#toast"); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), ms);
  }
  const key = (s) => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const myPlace = () => ({ id: 0, name: "My location", lat: me.lat, lon: me.lon, me: true });
  const catLabel = (c) => st.labels[c] || c;
  const dest = () => st.wp[st.wp.length - 1];
  const slotName = (i) => (i === 0 ? "start" : i === st.wp.length - 1 ? "destination" : "stop " + i);

  /* ---------- boot ---------- */
  function setupMap() {
    campusBox = CAMPUS_BOX;
    map = L.map("map", { zoomControl: false, maxZoom: 20, tap: true });
    map.fitBounds(campusBox);
    L.control.zoom({ position: "bottomright" }).addTo(map);
    [["areas", 410], ["lines", 420], ["buildings", 430]].forEach(([n, z]) => (map.createPane(n).style.zIndex = z));
    base.osm = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 20, maxNativeZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
    base.sat = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 20, maxNativeZoom: 19, attribution: "Tiles © Esri" });
    OVERLAYS.forEach(([k, , on]) => { ov[k] = L.layerGroup(); if (on) ov[k].addTo(map); });
    ov.pins = pins.addTo(map);
    routeLayer.addTo(map); meLayer.addTo(map);
    const labels = () => $("#map").classList.toggle("labels", map.getZoom() >= 18);
    map.on("zoomend", labels); labels();
    map.on("click", () => { closeResults(); closePanel(); $("#about").hidden = true; });
    buildLayersPanel(); bindUI();
  }

  /* ---------- bottom tabs + panels ---------- */
  function syncTabs() {
    const on = { explore: st.panel === "explore", layers: st.panel === "layers", go: st.mode === "route" && !st.panel };
    document.querySelectorAll(".tab").forEach((b) => b.setAttribute("aria-pressed", !!on[b.dataset.t]));
  }
  function closePanel() {
    if (!st.panel) return;
    st.panel = null; $("#explore").hidden = true; $("#layers").hidden = true; render();
  }
  function openPanel(name) {
    st.panel = name; closeResults(); $("#about").hidden = true;
    $("#explore").hidden = name !== "explore"; $("#layers").hidden = name !== "layers";
    if (name === "explore") renderExplore();
    render();
  }
  function onTab(t) {
    if (t === "go") { closePanel(); startRoute(); return; }
    if (st.panel === t) closePanel(); else openPanel(t);
  }

  /* layers: hidden until the Layers tab is tapped */
  const OVERLAYS = [["pins", "Places", true], ["buildings", "Buildings", true], ["areas", "Pitches, parking, farms", true], ["roads", "Roads", false], ["paths", "Paths", false], ["river", "River", false], ["boundary", "Campus boundary", false]];
  function buildLayersPanel() {
    const el = $("#layers");
    el.innerHTML = `
      <p class="title">Layers</p>
      <b class="h">Map type</b>
      <div class="seg"><label><input type="radio" name="base" value="osm" checked> Streets</label><label><input type="radio" name="base" value="sat"> Satellite</label></div>
      <b class="h">Show on map</b>
      ${OVERLAYS.map(([k, l, on]) => `<label><input type="checkbox" data-k="${k}" ${on ? "checked" : ""}> ${l}</label>`).join("")}
      <button class="btn" id="allbtn" type="button"></button>
      <b class="h">Legend</b>
      <div>${Object.keys(COLORS).map((c) => `<span class="lg"><i class="dot" style="background:${COLORS[c]}"></i><span data-lg="${c}">${st.labels[c]}</span></span>`).join("")}</div>`;
    const boxes = () => [...el.querySelectorAll("input[data-k]")];
    const sync = () => ($("#allbtn").textContent = boxes().some((b) => b.checked) ? "Hide all layers" : "Show all layers");
    sync();
    el.addEventListener("change", (e) => {
      const t = e.target;
      if (t.name === "base") { map.removeLayer(base[t.value === "osm" ? "sat" : "osm"]); base[t.value].addTo(map); }
      else if (t.dataset.k) { map[t.checked ? "addLayer" : "removeLayer"](ov[t.dataset.k]); sync(); }
    });
    $("#allbtn").onclick = () => {
      const show = !boxes().some((b) => b.checked);
      boxes().forEach((b) => { b.checked = show; map[show ? "addLayer" : "removeLayer"](ov[b.dataset.k]); });
      sync();
    };
  }

  /* explore: categories + place list */
  function renderExplore() {
    const el = $("#explore");
    const cats = ["all", ...Object.keys(st.labels)];
    const list = st.places.filter((p) => st.cat === "all" || p.cat === st.cat).sort((a, b) => a.name.localeCompare(b.name));
    el.innerHTML = `
      <p class="title">Explore ${st.cat === "all" ? "campus" : catLabel(st.cat).toLowerCase()}</p>
      <div class="cats">${cats.map((c) => `<button data-c="${c}" aria-pressed="${c === st.cat}">${c === "all" ? "All" : st.labels[c]}</button>`).join("")}</div>
      <ul class="plist">${list.map((p) => `<li tabindex="0" data-id="${p.id}"><i class="dot" style="background:${COLORS[p.cat]}"></i>${p.name}<small>${catLabel(p.cat)}</small></li>`).join("") || '<li style="cursor:default">No places</li>'}</ul>`;
  }
  function setCat(c) {
    st.cat = c; const pts = [];
    st.places.forEach((p) => {
      const show = c === "all" || p.cat === c, m = markers.get(p.id);
      if (show) { pins.addLayer(m); pts.push([p.lat, p.lon]); } else pins.removeLayer(m);
    });
    if (c !== "all" && pts.length) map.fitBounds(pts, { padding: [60, 60], maxZoom: 18 }); else if (c === "all") map.fitBounds(coreBox);
    renderExplore();
  }

  /* ---------- campus data ---------- */
  function init([buildings, areas, lines, pl, graph]) {
    st.places = pl.places; st.labels = pl.categories; router = makeRouter(graph);
    document.querySelectorAll("[data-lg]").forEach((e) => (e.textContent = st.labels[e.dataset.lg] || e.dataset.lg));

    const areaStyle = { parking: { color: "#64748b", fillColor: "#94a3b8", fillOpacity: 0.4, weight: 1 }, sports: { color: "#16a34a", fillColor: "#86efac", fillOpacity: 0.55, weight: 1 }, farm: { color: "#65a30d", fillColor: "#bef264", fillOpacity: 0.3, weight: 1 }, conservancy: { color: "#15803d", fillColor: "#86efac", fillOpacity: 0.18, weight: 2, dashArray: "6 5" }, building: { color: "#6b7a72", fillColor: "#b6c2bb", fillOpacity: 0.8, weight: 1 } };
    L.geoJSON(areas, { pane: "areas", style: (f) => areaStyle[f.properties.kind] || {}, interactive: false }).addTo(ov.areas);

    const lineStyle = { road: { color: "#7b8780", weight: 3 }, path: { color: "#a8743a", weight: 2, dashArray: "4 4" }, river: { color: "#3b82f6", weight: 3 }, boundary: { color: "#14532d", weight: 2, dashArray: "9 6", opacity: 0.7 } };
    [["road", "roads"], ["path", "paths"], ["river", "river"], ["boundary", "boundary"]].forEach(([kind, grp]) => {
      L.geoJSON({ type: "FeatureCollection", features: lines.features.filter((f) => f.properties.kind === kind) }, { pane: "lines", style: lineStyle[kind], interactive: false }).addTo(ov[grp]);
    });

    const bLayer = L.geoJSON(buildings, {
      pane: "buildings",
      style: (f) => f.properties.cat
        ? { color: COLORS[f.properties.cat], weight: 1.5, fillColor: COLORS[f.properties.cat], fillOpacity: 0.45 }
        : { color: "#8d9a93", weight: 1, fillColor: "#cfd6d2", fillOpacity: 0.8 },
      onEachFeature: (f, l) => {
        const nm = f.properties.name;
        if (!nm) return;
        l.on("click", () => { const p = st.places.find((p) => key(p.name) === key(nm)); if (p) select(p, true); });
      },
    }).addTo(ov.buildings);

    campusBox = bLayer.getBounds().pad(0.15);
    coreBox = L.latLngBounds(st.places.filter((p) => p.cat !== "farm").map((p) => [p.lat, p.lon])).pad(0.15);
    map.fitBounds(coreBox);

    st.places.forEach((p) => {
      const m = L.marker([p.lat, p.lon], {
        icon: L.divIcon({ className: "pin", iconSize: [0, 0], html: `<i class="dot" style="background:${COLORS[p.cat]}"></i><span class="lbl">${p.name}</span>` }),
        keyboard: false,
      }).on("click", () => select(p, false)).addTo(pins);
      markers.set(p.id, m);
    });
    fromHash();
  }

  /* ---------- search ---------- */
  const q = () => $("#q");
  function matches() {
    const t = q().value.trim().toLowerCase();
    let list = st.places.filter((p) => !t || p.name.toLowerCase().includes(t) || catLabel(p.cat).toLowerCase().includes(t));
    list.sort((a, b) => (t ? (a.name.toLowerCase().startsWith(t) ? 0 : 1) - (b.name.toLowerCase().startsWith(t) ? 0 : 1) : 0) || a.name.localeCompare(b.name));
    if (st.slot === 0 && me && inCampus) list = [myPlace(), ...list];
    return list.slice(0, 40);
  }
  function renderResults() {
    const ul = $("#results"); if (ul.hidden) return;
    const list = matches();
    ul.innerHTML = list.length
      ? list.map((p) => `<li tabindex="0" data-id="${p.id}"><i class="dot" style="background:${p.me ? "#1a73e8" : COLORS[p.cat]}"></i>${p.name}<small>${p.me ? "" : catLabel(p.cat)}</small></li>`).join("")
      : `<li style="cursor:default">No match</li>`;
    ul._list = list;
  }
  function placeholder() { q().placeholder = st.slot === null ? "Search DeKUT places" : "Choose " + slotName(st.slot); }
  function openSearch(slot) {
    st.slot = slot === undefined ? null : slot; placeholder();
    closePanel();
    $("#results").hidden = false; renderResults(); q().focus();
    if (st.mode === "route") render();
  }
  function closeResults() { $("#results").hidden = true; q().blur(); }
  function pick(p) {
    closeResults(); q().value = ""; $("#qx").hidden = true;
    if (st.mode === "route") assign(p); else select(p, true);
    placeholder();
  }

  /* ---------- selection / sheet ---------- */
  function select(p, fly) {
    if (st.panel) closePanel();
    if (st.mode === "route") { assign(p); return; }
    st.to = p; st.mode = "place"; st.wp = [null, p];
    markSel();
    if (fly) map.flyTo([p.lat, p.lon], Math.max(map.getZoom(), 18), { duration: 0.6 });
    render(); hash();
  }
  function assign(p) {
    let i = st.slot;
    if (i === null || i >= st.wp.length) { i = st.wp.findIndex((x) => !x); if (i < 0) i = st.wp.length - 1; }
    st.wp[i] = p; st.slot = null; placeholder();
    st.to = dest(); computeRoute();
    const next = st.wp.findIndex((x) => !x);   // keep going: ask for the next empty slot
    if (next >= 0) openSearch(next);
  }
  function markSel() {
    const ids = new Set(st.mode === "route" ? st.wp.filter(Boolean).map((p) => p.id) : st.to ? [st.to.id] : []);
    markers.forEach((m, id) => m._icon && m._icon.classList.toggle("sel", ids.has(id)));
  }
  function clearAll() {
    st.to = st.mode = st.info = st.slot = null; st.wp = [null, null]; st.follow = false;
    routeLayer.clearLayers(); $("#map").classList.remove("routing"); markSel(); placeholder(); render(); hash();
  }

  function render() {
    const s = $("#sheet");
    syncTabs();
    if (st.panel || (!st.to && st.mode !== "route")) { s.hidden = true; return; }
    s.hidden = false;
    if (st.mode === "route") {
      const n = st.wp.length, mids = n - 2;
      const row = (i) => {
        const p = st.wp[i], last = i === n - 1, first = i === 0;
        const mk = first ? '<i class="mk s"></i>' : last ? '<i class="mk d"></i>' : `<i class="mk v">${i}</i>`;
        const label = p ? p.name : first ? "Choose start" : last ? "Choose destination" : "Add stop " + i;
        return `<div class="wp ${first || last ? "" : "mid"}">${mk}<button class="stop ${p ? "" : "empty"} ${st.slot === i ? "active" : ""}" data-i="${i}"><span>${label}</span></button>${first || last ? "" : `<button class="icon-btn rm" data-rm="${i}" aria-label="Remove stop ${i}">${ICON.x}</button>`}</div>`;
      };
      s.innerHTML = `
        <button class="icon-btn x" id="close" aria-label="Close">${ICON.x}</button>
        <div class="plan">
          <div class="stops">${st.wp.map((_, i) => row(i)).join("")}</div>
          <button class="icon-btn" id="swap" aria-label="Reverse route">${ICON.swap}</button>
        </div>
        ${mids < MAX_STOPS ? `<button class="addstop" id="addstop">${ICON.plus}Add stop</button>` : ""}
        ${st.info ? `<div class="summary">${fmtTime(st.info.meters)} <small>${fmtDist(st.info.meters)} walk${mids ? ` · ${st.wp.filter(Boolean).length - 2} stop${st.wp.filter(Boolean).length - 2 === 1 ? "" : "s"}` : ""}</small></div>
        <div class="row"><button class="btn main" id="start">${ICON.nav}${st.follow ? "Stop" : "Start"}</button><button class="btn" id="share">${ICON.share}Share</button></div>` : ""}`;
      s.querySelectorAll(".stop").forEach((b) => (b.onclick = () => openSearch(+b.dataset.i)));
      s.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => { st.wp.splice(+b.dataset.rm, 1); st.slot = null; computeRoute(); }));
      $("#swap").onclick = swap;
      const add = $("#addstop"); if (add) add.onclick = () => { st.wp.splice(st.wp.length - 1, 0, null); render(); openSearch(st.wp.length - 2); };
      if (st.info) { $("#start").onclick = toggleFollow; $("#share").onclick = share; }
    } else {
      const to = st.to, color = COLORS[to.cat];
      s.innerHTML = `
        <button class="icon-btn x" id="close" aria-label="Close">${ICON.x}</button>
        <h2>${to.name}</h2>
        <div class="sub"><i class="dot" style="background:${color}"></i>${catLabel(to.cat)}</div>
        <div class="row"><button class="btn main" id="dir">${ICON.nav}Directions</button><button class="btn" id="share">${ICON.share}Share</button></div>`;
      $("#dir").onclick = startRoute; $("#share").onclick = share;
    }
    $("#close").onclick = clearAll;
  }
  function swap() {
    if (st.wp[0] && st.wp[0].me) return toast("Pick a start point to reverse");
    st.wp.reverse(); st.to = dest(); computeRoute();
  }

  /* ---------- directions ---------- */
  function startRoute() {
    if (st.mode !== "route") {
      st.mode = "route";
      st.wp = [null, st.to || null];
      if (me && inCampus) st.wp[0] = myPlace();
    }
    st.to = dest(); markSel(); render();
    if (!me) startWatch(true);
    const empty = st.wp.findIndex((x) => !x);
    if (empty >= 0) openSearch(empty); else computeRoute();
  }
  function legPoints(r, a, b) {
    const pts = r.path.map((i) => r.nodes[i]);
    return pts.length ? [a, ...pts, b] : [a, b];
  }
  function computeRoute() {
    routeLayer.clearLayers(); st.info = null; markSel();
    $("#map").classList.toggle("routing", st.mode === "route");
    const pts = st.wp.filter(Boolean);
    if (st.wp[0] && dest() && pts.length >= 2) {
      let meters = 0; const all = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = [pts[i].lat, pts[i].lon], b = [pts[i + 1].lat, pts[i + 1].lon];
        const r = router.route(a, b);
        if (!r) { toast("No walking route between " + pts[i].name + " and " + pts[i + 1].name); meters = null; break; }
        meters += r.meters;
        const line = legPoints(r, a, b); all.push(...line);
        L.polyline(line, { color: "#fff", weight: 10, opacity: 0.95, lineCap: "round", lineJoin: "round" }).addTo(routeLayer);
        L.polyline(line, { color: "#d6246e", weight: 6, lineCap: "round", lineJoin: "round" }).addTo(routeLayer);
      }
      if (meters !== null) st.info = { meters, all };
    }
    drawWaypoints();
    render();
    if (st.info && !st.follow) {
      const mobile = innerWidth < 760, sh = $("#sheet").hidden ? 0 : $("#sheet").offsetHeight;
      map.fitBounds(L.latLngBounds(st.info.all), { paddingTopLeft: mobile ? [30, 80] : [420, 80], paddingBottomRight: mobile ? [30, sh + 90] : [30, 100], maxZoom: 19 });
    }
    hash();
  }
  function drawWaypoints() {
    const n = st.wp.length;
    st.wp.forEach((p, i) => {
      if (!p) return;
      const ll = [p.lat, p.lon];
      if (i === 0) L.circleMarker(ll, { radius: 7, color: "#fff", weight: 3, fillColor: "#1a73e8", fillOpacity: 1, interactive: false }).addTo(routeLayer);
      else if (i === n - 1) L.circleMarker(ll, { radius: 8, color: "#fff", weight: 3, fillColor: "#d6246e", fillOpacity: 1, interactive: false }).addTo(routeLayer);
      else L.marker(ll, { icon: L.divIcon({ className: "", iconSize: [0, 0], html: `<div class="wpm">${i}</div>` }), interactive: false, keyboard: false }).addTo(routeLayer);
    });
  }

  /* ---------- location ---------- */
  function startWatch(quiet) {
    if (watchId !== null) return;
    if (!navigator.geolocation) return toast("Location is not available on this device");
    if (!quiet) toast("Finding you…");
    watchId = navigator.geolocation.watchPosition(onPos, () => { watchId = null; toast("Turn on location to see where you are"); },
      { enableHighAccuracy: true, maximumAge: 4000, timeout: 20000 });
  }
  function onPos(p) {
    const first = !me;
    me = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy };
    inCampus = campusBox.pad(1.5).contains([me.lat, me.lon]);
    meLayer.clearLayers();
    L.circle([me.lat, me.lon], { radius: me.acc, color: "#1a73e8", weight: 1, fillOpacity: 0.1, interactive: false }).addTo(meLayer);
    L.marker([me.lat, me.lon], { icon: L.divIcon({ className: "me", iconSize: [0, 0], html: '<div class="core" style="margin:-8px 0 0 -8px"></div>' }), interactive: false, keyboard: false }).addTo(meLayer);
    $("#locate").classList.add("on");
    if (first && !inCampus) toast("You're outside campus. Pick a start point.");
    if (st.mode === "route" && !st.wp[0] && inCampus) { st.wp[0] = myPlace(); st.slot = null; closeResults(); placeholder(); computeRoute(); }
    if (st.follow && st.mode === "route" && dest()) {
      map.panTo([me.lat, me.lon]);
      const ni = st.wp.findIndex((x, i) => i > 0 && x), nx = st.wp[ni];
      if (nx && dist([me.lat, me.lon], [nx.lat, nx.lon]) < 25) {
        if (ni === st.wp.length - 1) { toast("You've arrived"); st.follow = false; render(); return; }
        toast("Reached " + nx.name); st.wp.splice(ni, 1);
      }
      if (Date.now() - lastRoute > 4000 && inCampus) { lastRoute = Date.now(); st.wp[0] = myPlace(); computeRoute(); }
    }
  }
  function toggleFollow() {
    if (st.follow) { st.follow = false; render(); return; }
    if (!me || !inCampus) { startWatch(); return toast(me ? "You're outside campus" : "Finding you…"); }
    st.follow = true; st.wp[0] = myPlace(); computeRoute(); map.setView([me.lat, me.lon], 19);
  }

  /* ---------- share / hash ---------- */
  function hash() {
    const h = [], ids = (a) => a.filter((p) => p && !p.me).map((p) => p.id);
    if (st.mode === "route") {
      const d = dest(); if (d) h.push("to=" + d.id);
      if (st.wp[0] && !st.wp[0].me) h.push("from=" + st.wp[0].id);
      const v = ids(st.wp.slice(1, -1)); if (v.length) h.push("via=" + v.join(","));
    } else if (st.to) h.push("to=" + st.to.id);
    history.replaceState(null, "", h.length ? "#" + h.join("&") : location.pathname);
  }
  function fromHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    const by = (id) => st.places.find((x) => x.id === +id);
    const to = by(p.get("to")), from = by(p.get("from"));
    const via = (p.get("via") || "").split(",").map(by).filter(Boolean).slice(0, MAX_STOPS);
    if (to && from) { st.mode = "route"; st.to = to; st.wp = [from, ...via, to]; computeRoute(); }
    else if (to) { st.mode = null; select(to, true); }
  }
  async function share() {
    hash();
    const url = location.href, title = st.to ? st.to.name + " · DeKUT" : "DeKUT Navigator";
    try {
      if (navigator.share) await navigator.share({ title, url });
      else { await navigator.clipboard.writeText(url); toast("Link copied"); }
    } catch (e) { /* cancelled */ }
  }

  /* ---------- UI wiring ---------- */
  function bindUI() {
    const input = q(), ul = $("#results");
    input.addEventListener("focus", () => { ul.hidden = false; renderResults(); closePanel(); });
    input.addEventListener("input", () => { $("#qx").hidden = !input.value; ul.hidden = false; renderResults(); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && ul._list && ul._list[0]) pick(ul._list[0]);
      if (e.key === "Escape") closeResults();
    });
    $("#qx").onclick = () => { input.value = ""; $("#qx").hidden = true; renderResults(); input.focus(); };
    ul.addEventListener("pointerdown", (e) => {
      const li = e.target.closest("li[data-id]"); if (!li) return;
      e.preventDefault();
      const p = ul._list.find((x) => x.id === +li.dataset.id); if (p) pick(p);
    });
    ul.addEventListener("keydown", (e) => { if (e.key === "Enter") { const li = e.target.closest("li[data-id]"); const p = li && ul._list.find((x) => x.id === +li.dataset.id); if (p) pick(p); } });
    $("#locate").onclick = () => {
      if (watchId === null) return startWatch();
      if (me) { map.setView([me.lat, me.lon], Math.max(map.getZoom(), 18)); if (!inCampus) toast("You're outside campus"); }
    };
    document.querySelectorAll(".tab").forEach((b) => (b.onclick = () => onTab(b.dataset.t)));
    $("#explore").addEventListener("click", (e) => {
      const c = e.target.closest("button[data-c]"); if (c) return setCat(c.dataset.c);
      const li = e.target.closest("li[data-id]"); if (!li) return;
      const p = st.places.find((x) => x.id === +li.dataset.id); if (p) { closePanel(); select(p, true); }
    });
    $("#explore").addEventListener("keydown", (e) => { if (e.key === "Enter") { const li = e.target.closest("li[data-id]"); const p = li && st.places.find((x) => x.id === +li.dataset.id); if (p) { closePanel(); select(p, true); } } });
    window.addEventListener("hashchange", () => router && fromHash());
  }

  /* ---------- about + install ---------- */
  let installEvt = null;
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  function showInstall() {
    if (standalone) return;
    $("#install").hidden = false;
    $("#installbtn").hidden = false;
  }
  async function doInstall() {
    if (installEvt) {
      installEvt.prompt();
      await installEvt.userChoice;
      installEvt = null; $("#install").hidden = true; $("#installbtn").hidden = true;
    } else if (isIOS) {
      toast("Tap Share, then Add to Home Screen", 7000);
    } else {
      toast("Open the browser menu and choose Install app", 7000);
    }
  }
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; showInstall(); });
  window.addEventListener("appinstalled", () => { $("#install").hidden = true; $("#installbtn").hidden = true; toast("Installed"); });
  if (isIOS && !standalone) { $("#installtxt").textContent = "Tap Share, then Add to Home Screen."; $("#installgo").textContent = "How"; showInstall(); }
  $("#installgo").onclick = doInstall;
  $("#installbtn").onclick = doInstall;
  $("#installno").onclick = () => ($("#install").hidden = true);
  $("#info").onclick = () => { $("#about").hidden = !$("#about").hidden; closePanel(); };
  $("#aboutx").onclick = () => ($("#about").hidden = true);
  if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));

  /* ---------- start ---------- */
  setupMap();
  Promise.all(["buildings.geojson", "areas.geojson", "lines.geojson", "places.json", "graph.json"].map((f) => fetch(`/static/data/${f}`).then((r) => r.json())))
    .then(init)
    .catch(() => toast("Campus data did not load. Basemap still works.", 8000));
})();
