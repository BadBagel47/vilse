"""F-020/F-025/F-018 investigation: what UL's GTFS Regional data holds. Prints a summary only."""
import csv, io, os, sys, time, zipfile, collections, urllib.request
from google.transit import gtfs_realtime_pb2

KEY = os.environ["KEY"]
SKEY = os.environ.get("SKEY") or KEY
OP = "ul"

def get(url):
    req = urllib.request.Request(url, headers={"Accept-Encoding": "gzip", "User-Agent": "vilse-investigation"})
    with urllib.request.urlopen(req, timeout=120) as r:
        data = r.read()
        if r.headers.get("Content-Encoding") == "gzip":
            import gzip; data = gzip.decompress(data)
        return data

import urllib.error
def probe(name, url):
    try:
        get(url); print(f"{name}: OK"); return True
    except urllib.error.HTTPError as e:
        print(f"{name}: HTTP {e.code}"); return False
rt_ok = probe("realtime VehiclePositions", f"https://opendata.samtrafiken.se/gtfs-rt/{OP}/VehiclePositions.pb?key={KEY}")
st_ok = probe("static zip", f"https://opendata.samtrafiken.se/gtfs/{OP}/{OP}.zip?key={SKEY}")
if not st_ok:
    print("The key does not open GTFS Regional Static; realtime only.")
    routes, trip_route, trip_info = {}, {}, {}
if st_ok:
    zbytes = get(f"https://opendata.samtrafiken.se/gtfs/{OP}/{OP}.zip?key={SKEY}")
    print(f"static zip: {len(zbytes)/1e6:.1f} MB")
    z = zipfile.ZipFile(io.BytesIO(zbytes))
    for i in z.infolist():
        print(f"  {i.filename}: {i.file_size/1e6:.1f} MB")
    def rows(name):
        with z.open(name) as f:
            yield from csv.DictReader(io.TextIOWrapper(f, "utf-8-sig"))
    routes = {r["route_id"]: r for r in rows("routes.txt")}
    print("routes:", len(routes), "fields:", list(next(iter(routes.values())).keys()))
    print("  sample:", [(r["route_id"], r.get("route_short_name"), r.get("route_type"), r.get("route_color")) for r in list(routes.values())[:5]])
    stops = list(rows("stops.txt"))
    print("stops:", len(stops), "fields:", list(stops[0].keys()))
    lt = collections.Counter(s.get("location_type", "") for s in stops)
    print("  location_type:", dict(lt), " with parent_station:", sum(1 for s in stops if s.get("parent_station")))
    print("  sample:", [(s["stop_id"], s["stop_name"], s.get("platform_code"), s.get("parent_station")) for s in stops[:4]])
    trips = list(rows("trips.txt"))
    print("trips:", len(trips), "fields:", list(trips[0].keys()))
    with_shape = sum(1 for t in trips if t.get("shape_id"))
    print("  trips with shape_id:", with_shape)
    if "shapes.txt" in z.namelist():
        shp = collections.Counter(r["shape_id"] for r in rows("shapes.txt"))
        print("shapes:", len(shp), "points total:", sum(shp.values()), "median points/shape:", sorted(shp.values())[len(shp)//2])
    trip_route = {t["trip_id"]: t["route_id"] for t in trips}
    trip_info = {t["trip_id"]: t for t in trips}

for n in range(3):
    feed = gtfs_realtime_pb2.FeedMessage()
    raw = get(f"https://opendata.samtrafiken.se/gtfs-rt/{OP}/VehiclePositions.pb?key={KEY}")
    feed.ParseFromString(raw)
    ents = [e for e in feed.entity if e.HasField("vehicle")]
    has = collections.Counter()
    matched = 0
    lines = collections.Counter()
    ages = []
    for e in ents:
        v = e.vehicle
        for f in ("trip", "position", "vehicle", "timestamp", "current_stop_sequence", "stop_id", "current_status"):
            if v.HasField(f) if f in ("trip", "position", "vehicle") else getattr(v, f):
                has[f] += 1
        if v.trip.trip_id in trip_route:
            matched += 1
            lines[routes.get(trip_route[v.trip.trip_id], {}).get("route_short_name", "?")] += 1
        if v.timestamp:
            ages.append(feed.header.timestamp - v.timestamp)
    print(f"VehiclePositions #{n+1}: {len(raw)/1e3:.0f} kB, {len(ents)} vehicles, fields {dict(has)}, trip_id in static: {matched}")
    if ages:
        ages.sort(); print("  age s median/90%:", ages[len(ages)//2], ages[int(len(ages)*.9)])
    print("  lines (top 12):", lines.most_common(12))
    if n == 0 and ents:
        routes_rt = collections.Counter(e.vehicle.trip.route_id for e in ents if e.vehicle.trip.route_id)
        print("  distinct route_id:", len(routes_rt), "sample:", routes_rt.most_common(5))
        print("  trip_id sample:", [e.vehicle.trip.trip_id for e in ents[:5]])
        print("  vehicle label sample:", [(e.vehicle.vehicle.id, e.vehicle.vehicle.label) for e in ents[:5]])
        print("  has bearing/speed:", sum(1 for e in ents if e.vehicle.position.bearing), sum(1 for e in ents if e.vehicle.position.speed))
        v = ents[0].vehicle
        print("  sample trip:", v.trip.trip_id, v.trip.route_id, v.trip.direction_id, v.trip.start_time, v.trip.start_date, "vehicle:", v.vehicle.id, v.vehicle.label)
        t = trip_info.get(v.trip.trip_id)
        if t: print("  static trip:", {k: t[k] for k in t})
    time.sleep(5)
# rerun 2026-12-09T20:04:40Z
