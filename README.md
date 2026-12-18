# DeKUT Navigator

Simple campus map + walking directions. Flask + Leaflet, no database.

## Deploy (Vercel)
1. Push this folder to GitHub (or run `npx vercel` inside it).
2. Import the repo in Vercel. No settings needed, deploy.

## Run locally
```
pip install -r requirements.txt
python app.py
```

## Update the map data
Replace the shapefiles in `data_source/` (UTM 37S), then:
```
pip install pyshp pyproj shapely
python tools/prepare_data.py
```
This rewrites `static/data/*` (buildings, areas, lines, places, routing graph).
Rename or recategorise places in the `ALIAS` and `CATS` tables at the top of `tools/prepare_data.py`.

## Files
- `app.py` Flask app (one page)
- `templates/index.html`, `static/app.js`, `static/style.css` UI and routing (A*, runs in the browser)
- `static/data/` generated GeoJSON/JSON
- `vercel.json` Vercel config
