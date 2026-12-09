"""Builds the stop and line data for Vilse (F-025, later F-032) from a GTFS Regional zip.

Output under data/transit/<operator>/:
  stations.json  {"v":1, "s": [[id, name, lat, lon, [line indexes]], ...]}
  lines.json     {"v":1, "l": [[short name, route_type], ...]}
A station is a GTFS stop with location_type 1 (its platforms are merged into it). Lines are
those whose trips stop at any of its platforms. Sorted output, so the same data gives the
same files. Data from Trafiklab GTFS Regional (Samtrafiken), CC0 1.0.
"""
import csv, io, json, os, re, sys, zipfile

def rows(z, name):
    with z.open(name) as f:
        yield from csv.DictReader(io.TextIOWrapper(f, 'utf-8-sig'))

def clean(name):
    # "Trädgårdsgatan (Uppsala) (Uppsala kn)" style municipality tags are noise.
    return re.sub(r'\s*\([^()]*\skn\)\s*$', '', name).strip()

def main(zpath, out):
    z = zipfile.ZipFile(zpath)
    routes = {r['route_id']: (r['route_short_name'] or r['route_long_name'] or '?', int(r.get('route_type') or 3)) for r in rows(z, 'routes.txt')}
    trip_route = {t['trip_id']: t['route_id'] for t in rows(z, 'trips.txt')}
    stops = list(rows(z, 'stops.txt'))
    by_id = {s['stop_id']: s for s in stops}
    # A platform belongs to its parent station when that station exists; else it is its own.
    parent = {s['stop_id']: (s['parent_station'] if s.get('parent_station') in by_id else s['stop_id']) for s in stops}
    stations = {sid: by_id[sid] for sid in set(parent.values())}

    def coord(s):
        try:
            lat, lon = float(s.get('stop_lat') or 0), float(s.get('stop_lon') or 0)
        except ValueError:
            return None
        return (lat, lon) if lat and lon else None
    # A station without its own position gets the mean of its platforms'.
    platforms = {}
    for s in stops:
        c = coord(s)
        if c:
            platforms.setdefault(parent[s['stop_id']], []).append(c)
    served = {}
    for st in rows(z, 'stop_times.txt'):
        route = trip_route.get(st['trip_id'])
        if not route:
            continue
        served.setdefault(parent.get(st['stop_id'], st['stop_id']), set()).add(routes[route])
    # One line per short name (the same number can come with different route types).
    kind = {}
    for ls in served.values():
        for name, rtype in ls:
            kind[name] = min(kind.get(name, rtype), rtype)
    names = sorted(kind, key=lambda n: (int(re.match(r'\d+', n).group()) if re.match(r'\d+', n) else 99999, n))
    lines = [(n, kind[n]) for n in names]
    index = {n: i for i, n in enumerate(names)}
    out_s = []
    for sid, s in sorted(stations.items()):
        if sid not in served:
            continue
        c = coord(s)
        if not c and platforms.get(sid):
            ps = platforms[sid]
            c = (sum(p[0] for p in ps) / len(ps), sum(p[1] for p in ps) / len(ps))
        if not c:
            continue
        out_s.append([sid, clean(s['stop_name']), round(c[0], 6), round(c[1], 6), sorted({index[name] for name, _ in served[sid]})])
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(out, 'stations.json'), 'w') as f:
        json.dump({'v': 1, 's': out_s}, f, ensure_ascii=False, separators=(',', ':'))
    with open(os.path.join(out, 'lines.json'), 'w') as f:
        json.dump({'v': 1, 'l': [list(l) for l in lines]}, f, ensure_ascii=False, separators=(',', ':'))
    print(f'stations {len(out_s)}, lines {len(lines)}')

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
