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
    parent = {s['stop_id']: (s.get('parent_station') or s['stop_id']) for s in stops}
    stations = {s['stop_id']: s for s in stops if s.get('location_type') == '1'}
    # Platforms without a parent station count as their own station.
    for s in stops:
        if s.get('location_type', '0') in ('', '0') and not s.get('parent_station'):
            stations[s['stop_id']] = s
    served = {}
    for st in rows(z, 'stop_times.txt'):
        route = trip_route.get(st['trip_id'])
        if not route:
            continue
        served.setdefault(parent.get(st['stop_id'], st['stop_id']), set()).add(routes[route])
    lines = sorted({l for ls in served.values() for l in ls}, key=lambda l: (int(re.match(r'\d+', l[0]).group()) if re.match(r'\d+', l[0]) else 99999, l[0], l[1]))
    index = {l: i for i, l in enumerate(lines)}
    out_s = []
    for sid, s in sorted(stations.items()):
        if sid not in served or not s.get('stop_lat'):
            continue
        out_s.append([sid, clean(s['stop_name']), round(float(s['stop_lat']), 6), round(float(s['stop_lon']), 6), sorted(index[l] for l in served[sid])])
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(out, 'stations.json'), 'w') as f:
        json.dump({'v': 1, 's': out_s}, f, ensure_ascii=False, separators=(',', ':'))
    with open(os.path.join(out, 'lines.json'), 'w') as f:
        json.dump({'v': 1, 'l': [list(l) for l in lines]}, f, ensure_ascii=False, separators=(',', ':'))
    print(f'stations {len(out_s)}, lines {len(lines)}')

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
