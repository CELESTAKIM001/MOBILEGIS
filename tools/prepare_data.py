"""
Convert the ArcMap shapefiles in /data_source into the small JSON files the app uses.

    pip install pyshp pyproj shapely
    python tools/prepare_data.py

Outputs (static/data):
  buildings.geojson  building footprints
  areas.geojson      car parks, pitches, farms, conservancy
  lines.geojson      roads, paths, river, boundary (drawn on the map)
  places.json        searchable places (name, category, lat, lon)
  graph.json         walking network used for routing
"""
import json, re, math, glob, os
import shapefile
from pyproj import Transformer
from shapely.geometry import shape, mapping, LineString, MultiLineString, Point
from shapely.ops import unary_union, nearest_points
import shapely

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "data_source")
OUT = os.path.join(ROOT, "static", "data")
os.makedirs(OUT, exist_ok=True)

to_ll = Transformer.from_crs(32737, 4326, always_xy=True)  # UTM 37S -> WGS84


def read(name):
    """Read a shapefile; skip empty/broken shapes (ArcMap leaves some behind)."""
    r = shapefile.Reader(os.path.join(SRC, name), encoding="latin-1")
    fields = [f[0] for f in r.fields[1:]]
    out = []
    for i in range(len(r)):
        try:
            sh = r.shape(i)
            if sh.shapeType == 0:
                continue
            g = shape(sh.__geo_interface__)
        except Exception:
            continue
        if g.is_empty:
            continue
        if not g.is_valid:
            g = g.buffer(0)
        out.append((g, dict(zip(fields, r.record(i)))))
    return out


def ll(geom):
    return shapely.transform(geom, lambda c: __import__("numpy").column_stack(
        to_ll.transform(c[:, 0], c[:, 1])))


def r6(geom):
    return shapely.set_precision(geom, 1e-6)


# ---------- names & categories ----------
ALIAS = {
    "fh": "Freedom Hall", "freedom hall": "Freedom Hall",
    "sob": "School of Business", "school of business": "School of Business",
    "soe": "School of Engineering",
    "rc": "Resource Centre", "resource 1 & 2": "Resource Centre",
    "st. center": "Student Centre", "student center": "Student Centre",
    "waterlab": "Water Lab", "water lab": "Water Lab",
    "semic": "Semiconductor Lab", "semic lab": "Semiconductor Lab",
    "semiconductors hab": "Semiconductor Lab",
    "youghurt bc": "Yoghurt Plant",
    "bartian hostel": "Batian Hostel", "bartian l": "Batian Hostel",
    "hostel84": "Hostel 84", "84": "Hostel 84", "87": "Hostel 87",
    "nyandarua": "Nyandarua Hostel",
    "pigstay": "Pig Sty", "pig sty": "Pig Sty",
    "kimathi universty canteen": "University Canteen",
    "the old mess": "Old Mess", "mess": "Old Mess",
    "conservancy": "Conservancy", "dkut conservancy": "Conservancy", "dkut park": "DeKUT Park",
    "admat": "ADMAT", "itohm": "ITOHM", "bcw": "BCW", "fb pitch a": "Football Pitch A",
    "fb pitch a": "Football Pitch A", "ft pitch": "Football Pitch",
    "workshop": "Workshop", "green houses": "Green Houses",
    "medical centre": "Medical Centre",
    "kimathi primary": "Kimathi Primary School",
}


def clean(n):
    n = re.sub(r"\s+", " ", (n or "")).strip()
    if n.lower() in ALIAS:
        return ALIAS[n.lower()]
    return n.title() if n.isupper() and len(n) > 3 else n


def key(n):
    return re.sub(r"[^a-z0-9]", "", n.lower())


CATS = [
    ("parking", ["car park", "parking"]),
    ("sports", ["pitch", "ground", "garden"]),
    ("hostels", ["hostel", "staff quarters"]),
    ("farm", ["farm", "green house", "pig", "coffee", "conservancy", "store", "pump", "shade", "park"]),
    ("services", ["medical", "cafeteria", "canteen", "catering", "mess", "student", "hall", "yoghurt", "primary", "bcw"]),
    ("academic", ["lab", "block", "school", "lecture", "resource", "workshop", "admat", "itohm", "semi", "civil", "hall"]),
]
LABEL = {"academic": "Academic", "hostels": "Hostels", "services": "Services",
         "sports": "Sports", "parking": "Parking", "farm": "Farm"}


def category(name):
    n = name.lower()
    for c, words in CATS:
        if any(w in n for w in words):
            return c
    return "services"


# ---------- buildings ----------
buildings = []
for i, (g, p) in enumerate(read("Buildings")):
    name = clean(p.get("Name"))
    buildings.append({
        "type": "Feature",
        "properties": {"name": name, "cat": category(name) if name else ""},
        "geometry": mapping(r6(ll(g))),
    })
json.dump({"type": "FeatureCollection", "features": buildings},
          open(f"{OUT}/buildings.geojson", "w"), separators=(",", ":"))

# ---------- areas ----------
areas = []


def add_area(layer, kind, namefield="NAME"):
    for g, p in read(layer):
        nm = clean(p.get(namefield, ""))
        areas.append({"type": "Feature", "properties": {"kind": kind, "name": nm},
                      "geometry": mapping(r6(ll(g)))})


add_area("CAR PARK", "parking")
add_area("GAME", "sports")
add_area("FARMS", "farm")
add_area("farm", "farm", "name")
add_area("conservancy", "conservancy")
add_area("MESS", "building")
add_area("STUDENT CENTER", "building")
json.dump({"type": "FeatureCollection", "features": areas},
          open(f"{OUT}/areas.geojson", "w"), separators=(",", ":"))

# ---------- lines (drawn) + routing network ----------
walk = []     # roads + paths -> routing
drawn = []
for layer, kind in [("ROAD", "road"), ("OTHER ROADS", "road"), ("MAJOR ROADS", "road"),
                    ("WORKPATH", "path"), ("PATHS", "path")]:
    for g, p in read(layer):
        walk.append(g)
        drawn.append({"type": "Feature",
                      "properties": {"kind": kind, "name": clean(p.get("NAME", ""))},
                      "geometry": mapping(r6(ll(g)))})
for g, p in read("RIVER"):
    drawn.append({"type": "Feature", "properties": {"kind": "river", "name": ""},
                  "geometry": mapping(r6(ll(g)))})
for g, p in read("Boundary"):
    drawn.append({"type": "Feature", "properties": {"kind": "boundary", "name": ""},
                  "geometry": mapping(r6(ll(g)))})
json.dump({"type": "FeatureCollection", "features": drawn},
          open(f"{OUT}/lines.geojson", "w"), separators=(",", ":"))


def flat_lines(geoms):
    out = []
    for g in geoms:
        if g.geom_type == "LineString":
            out.append(g)
        else:
            out.extend(g.geoms)
    return out


def build_graph(geoms, tol=12.0, step=8.0):
    """Node lines at crossings, bridge small gaps (<= tol metres), densify."""
    lines = flat_lines(geoms)
    for _ in range(2):  # two passes fix chained gaps
        noded = flat_lines([unary_union(lines)])
        union = unary_union(noded)
        bridges = []
        # dead-end = endpoint touched by only one segment
        from collections import Counter
        cnt = Counter()
        for l in noded:
            cnt[l.coords[0]] += 1
            cnt[l.coords[-1]] += 1
        for pt, c in cnt.items():
            if c != 1:
                continue
            p = Point(pt)
            # nearest point on any line other than the one ending here
            best = None
            for l in noded:
                if l.coords[0] == pt or l.coords[-1] == pt:
                    continue
                d = l.distance(p)
                if d <= tol and (best is None or d < best[0]):
                    best = (d, nearest_points(l, p)[0])
            if best and best[0] > 0.01:
                bridges.append(LineString([pt, (best[1].x, best[1].y)]))
        lines = noded + bridges
    noded = flat_lines([unary_union(lines)])
    nodes, index, edges = [], {}, []

    def nid(xy):
        k = (round(xy[0], 2), round(xy[1], 2))
        if k not in index:
            index[k] = len(nodes)
            nodes.append(k)
        return index[k]

    for l in noded:
        l = shapely.segmentize(l, step)
        cs = list(l.coords)
        for a, b in zip(cs, cs[1:]):
            ia, ib = nid(a), nid(b)
            if ia != ib:
                edges.append((ia, ib, round(math.dist(a, b), 1)))
    return nodes, edges


nodes, edges = build_graph(walk)

# connected components (report so gaps can be fixed in ArcMap/QGIS)
parent = list(range(len(nodes)))


def find(x):
    while parent[x] != x:
        parent[x] = parent[parent[x]]
        x = parent[x]
    return x


for a, b, _ in edges:
    parent[find(a)] = find(b)
from collections import Counter
comps = Counter(find(i) for i in range(len(nodes)))
print(f"graph: {len(nodes)} nodes, {len(edges)} edges, components: {sorted(comps.values(), reverse=True)}")

# join remaining components by the shortest gap (reported so you can fix the source later)
BRIDGE_MAX = 80.0
while len(comps) > 1:
    main = max(comps, key=comps.get)
    best = None
    inmain = [i for i in range(len(nodes)) if find(i) == main]
    rest = [i for i in range(len(nodes)) if find(i) != main]
    for i in rest:
        for j in inmain:
            d = math.dist(nodes[i], nodes[j])
            if best is None or d < best[0]:
                best = (d, i, j)
    d, i, j = best
    if d > BRIDGE_MAX:
        print(f"  WARNING: a separate network is {d:.0f} m from the main one - left disconnected")
        break
    print(f"  bridged a {d:.0f} m gap near {to_ll.transform(*nodes[i])[::-1]}")
    edges.append((i, j, round(d, 1)))
    parent[find(i)] = find(j)
    comps = Counter(find(k) for k in range(len(nodes)))

lon_lat = [[round(v, 6) for v in to_ll.transform(x, y)] for x, y in nodes]
json.dump({"nodes": lon_lat, "edges": [[a, b, d] for a, b, d in edges]},
          open(f"{OUT}/graph.json", "w"), separators=(",", ":"))

# ---------- places (search list) ----------
cands = []  # (priority, name, cat, point in UTM)


def add_place(name, point, prio, cat=None):
    name = clean(name)
    if not name or name.lower() in ("trees", "store", "park", "farm", "pitch", "coffee farm", "bw"):
        return
    cands.append((prio, name, cat or category(name), point))


for g, p in read("Buildings"):
    nm = clean(p.get("Name"))
    if nm and nm.lower() != "staff quarters":
        add_place(nm, g.representative_point(), 0)
for g, p in read("STAFF QUATERS"):
    nm = (p.get("NAME") or "").strip()
    if nm:
        add_place(f"Staff Quarters {nm}", g, 0, "hostels")
for g, p in read("MEDICALCENTER"):
    add_place("Medical Centre", g, 0, "services")
for g, p in read("MESS"):
    add_place("Old Mess", g.representative_point(), 0, "services")
for g, p in read("STUDENT CENTER"):
    add_place("Student Centre", g.representative_point(), 0, "services")
for layer in ["HOSTELS POINT", "POINTS", "FARM POINT "]:
    for g, p in read(layer):
        add_place(p.get("NAME"), g, 1)
for g, p in read("MAIN BULDINGS"):
    add_place(p.get("NAME"), g.representative_point(), 2)
for g, p in read("CAR PARK"):
    add_place("Car Park " + re.sub(r"\D", "", p.get("NAME") or ""), g.representative_point(), 0, "parking")
for g, p in read("GAME"):
    add_place(p.get("NAME") or "Pitch", g.representative_point(), 1, "sports")
for g, p in read("FIELDS"):
    nm = p.get("NAME") or ""
    pretty = {"RUGBYP1": "Rugby Pitch", "NETBALLP1": "Netball Pitch", "FOOTBALLP1": "Football Pitch 1",
              "FOOTBALLP2": "Football Pitch 2", "FOOTBALLP3": "Football Pitch 3", "HOCKEYP1": "Hockey Pitch 1",
              "HOCKEYP2": "Hockey Pitch 2", "BASEBALLP": "Baseball Pitch", "HIROSGARDEN": "Hiros Garden"}.get(nm, nm)
    add_place(pretty, g, 1, "sports")
for g, p in read("conservancy"):
    add_place(p.get("NAME"), g.representative_point(), 1, "farm")

cands.sort(key=lambda c: c[0])
places = []
for prio, name, cat, pt in cands:
    if any(key(name) == key(q["name"]) and (pt.distance(q["pt"]) < 120 or name in ("Conservancy",)) for q in places):
        continue
    if name.lower().startswith("pitch") and any(q["cat"] == "sports" and pt.distance(q["pt"]) < 30 for q in places):
        continue
    places.append({"name": name, "cat": cat, "pt": pt})

# drop unnumbered generic "Car Park " and sort
places = [q for q in places if q["name"] not in ("Car Park",)]
places.sort(key=lambda q: (q["cat"], q["name"]))
final = []
for i, q in enumerate(places, 1):
    lon, lat = to_ll.transform(q["pt"].x, q["pt"].y)
    final.append({"id": i, "name": q["name"], "cat": q["cat"], "lat": round(lat, 6), "lon": round(lon, 6)})
json.dump({"categories": LABEL, "places": final},
          open(f"{OUT}/places.json", "w"), indent=0, separators=(",", ":"))
print(len(final), "places")
for q in final:
    print(f'  {q["cat"]:9} {q["name"]}')
