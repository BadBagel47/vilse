"""Builds the stop and line data for Vilse (F-025, later F-032) from a GTFS Regional zip.

Output under data/transit/<operator>/:
  stations.json  {"v":1, "s": [[id, name, lat, lon, [line indexes]], ...]}
  lines.json     {"v":1, "l": [[short name, route_type, file, group], ...]}
  shapes/<file>.json  per line: {"v":1, "line": name, "d": [{"dir": 0|1, "p": [lat, lon, dlat, dlon, ...]}]}
                 the route shapes in each direction that at least a tenth of the trips use
                 (at most six, B-048), simplified to about 4 m and in 1e-5 degrees (delta-coded);
                 lines.json's third field names the file ("" when the line has none).
  groups/<group>.json  all routes of a quick-choice group ("city", "regional", "rail"; F-045):
                 {"v":1, "l": [{"line": name, "d": [as in shapes/]}]}
  trips/<file>.json   per line: {"v":1, "t": [[trip ids, direction 0], [trip ids, direction 1]]}
                 to find the line of a bus in GTFS Realtime, which gives only the trip (F-020).
  platforms/<file>.json  per line: {"v":1, "line": name, "s": {station id: [[platform code,
                 [next station ids], [previous station ids], [headsigns], 1 when the line uses it
                 for nine in ten of all its calls there else 0, [lat, lon] of the platform or [],
                 [end stops of its trips]], ...]}}: the platform the line uses at each station,
                 by where it goes next, came from, its sign or where it ends (F-069, B-023),
                 and where the platform is (F-071).
A station is a GTFS stop with location_type 1 (its platforms are merged into it). Lines are
those whose trips stop at any of its platforms. Sorted output, so the same data gives the
same files. Data from Trafiklab GTFS Regional (Samtrafiken), CC0 1.0.
"""
import collections, csv, io, json, math, os, re, shutil, sys, zipfile

def rows(z, name):
    with z.open(name) as f:
        yield from csv.DictReader(io.TextIOWrapper(f, 'utf-8-sig'))

def clean(name):
    # "Trädgårdsgatan (Uppsala) (Uppsala kn)" style municipality tags are noise.
    return re.sub(r'\s*\([^()]*\skn\)\s*$', '', name).strip()

def main(zpath, out):
    z = zipfile.ZipFile(zpath)
    routes = {r['route_id']: (r['route_short_name'] or r['route_long_name'] or '?', int(r.get('route_type') or 3)) for r in rows(z, 'routes.txt')}
    trips = list(rows(z, 'trips.txt'))
    trip_route = {t['trip_id']: t['route_id'] for t in trips}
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
    calls = collections.defaultdict(list)  # trip → [(sequence, stop id, stop headsign)] (F-069)
    for st in rows(z, 'stop_times.txt'):
        route = trip_route.get(st['trip_id'])
        if not route:
            continue
        served.setdefault(parent.get(st['stop_id'], st['stop_id']), set()).add(routes[route])
        try:
            seq = int(st['stop_sequence'])
        except (KeyError, ValueError):
            continue
        # Interned: millions of rows share a few thousand stop ids and signs.
        calls[st['trip_id']].append((seq, sys.intern(st['stop_id']), sys.intern((st.get('stop_headsign') or '').strip())))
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
    files, shapes_of = write_shapes(z, trips, routes, names, os.path.join(out, 'shapes'))
    groups = {n: group_of(n, kind[n]) for n in names}
    write_groups(shapes_of, groups, os.path.join(out, 'groups'))
    write_trips(trips, routes, files, os.path.join(out, 'trips'))
    write_platforms(trips, routes, files, calls, by_id, parent, os.path.join(out, 'platforms'))
    lines = [(n, kind[n], files.get(n, ''), groups[n]) for n in names]
    try:
        days = sorted(r['date'] for r in rows(z, 'calendar_dates.txt'))
        print(f'service dates {days[0]}..{days[-1]}' if days else 'no calendar_dates')
    except KeyError:
        print('no calendar_dates.txt')
    with open(os.path.join(out, 'stations.json'), 'w') as f:
        json.dump({'v': 1, 's': out_s}, f, ensure_ascii=False, separators=(',', ':'))
    with open(os.path.join(out, 'lines.json'), 'w') as f:
        json.dump({'v': 1, 'l': [list(l) for l in lines]}, f, ensure_ascii=False, separators=(',', ':'))
    print(f'stations {len(out_s)}, lines {len(lines)}')

def simplify(pts, tol_m=4.0):
    """Douglas–Peucker on a flat local projection, in metres."""
    if len(pts) < 3:
        return pts
    k = math.cos(math.radians(pts[0][0]))
    xy = [((p[1]) * 111320 * k, p[0] * 110540) for p in pts]
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = xy[a]; bx, by = xy[b]
        dx, dy = bx - ax, by - ay
        l2 = dx * dx + dy * dy
        best, idx = -1, -1
        for i in range(a + 1, b):
            px, py = xy[i]
            t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) if l2 else 0
            d = math.hypot(px - ax - t * dx, py - ay - t * dy)
            if d > best:
                best, idx = d, i
        if best > tol_m:
            keep[idx] = True
            stack += [(a, idx), (idx, b)]
    return [p for p, k2 in zip(pts, keep) if k2]

def file_name(name):
    safe = re.sub(r'[^A-Za-z0-9_-]', '_', name)[:40]
    return safe or 'line'

def write_shapes(z, trips, routes, names, out):
    """The shapes most trips use, per line and direction, simplified."""
    use = collections.Counter()
    for t in trips:
        if t.get('shape_id') and t['route_id'] in routes:
            use[(routes[t['route_id']][0], t.get('direction_id') or '0', t['shape_id'])] += 1
    total = collections.Counter()
    for (line, d, _), n in use.items():
        total[(line, d)] += n
    chosen = collections.defaultdict(list)
    for (line, d, sid), n in sorted(use.items(), key=lambda x: (-x[1], x[0])):
        # B-048: up to six route variants, each used by at least 5 % of the line's trips that way
        if len(chosen[(line, d)]) < 6 and (not chosen[(line, d)] or n * 20 >= total[(line, d)]):
            chosen[(line, d)].append(sid)
    wanted = {sid for v in chosen.values() for sid in v}
    shutil.rmtree(out, ignore_errors=True)  # no files left from lines that are gone
    pts = collections.defaultdict(list)
    for r in rows(z, 'shapes.txt'):
        if r['shape_id'] in wanted:
            pts[r['shape_id']].append((int(r['shape_pt_sequence']), float(r['shape_pt_lat']), float(r['shape_pt_lon'])))
    os.makedirs(out, exist_ok=True)
    files, used, shapes_of = {}, set(), {}
    for line in names:
        dirs = []
        for d, sid in [(d, sid) for d in ('0', '1') for sid in chosen.get((line, d), [])]:
            if not pts.get(sid):
                continue
            seq = [(la, lo) for _, la, lo in sorted(pts[sid])]
            flat, prev = [], None
            for la, lo in simplify(seq):
                q = (round(la * 100000), round(lo * 100000))
                flat.extend(q if prev is None else (q[0] - prev[0], q[1] - prev[1]))
                prev = q
            dirs.append({'dir': int(d), 'p': flat})
        if not dirs:
            continue
        fname = file_name(line)
        while fname in used:
            fname += '_'
        used.add(fname)
        with open(os.path.join(out, f'{fname}.json'), 'w') as f:
            json.dump({'v': 1, 'line': line, 'd': dirs}, f, separators=(',', ':'))
        files[line] = fname
        shapes_of[line] = dirs
    return files, shapes_of

def group_of(name, route_type):
    """Quick-choice group of a line (F-045): city bus (number below 100), regional bus, rail."""
    t = route_type
    if t in (0, 1, 2) or 100 <= t < 200 or 400 <= t < 500 or 900 <= t < 1000:
        return 'rail'
    if t == 3 or 200 <= t < 800:
        m = re.match(r'\d+', name)
        return 'city' if m and int(m.group()) < 100 else 'regional'
    return ''

def write_groups(shapes_of, groups, out):
    """All routes of a group in one file, so a whole group is one download."""
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out, exist_ok=True)
    for g in sorted({x for x in groups.values() if x}):
        ls = [{'line': n, 'd': shapes_of[n]} for n in shapes_of if groups.get(n) == g]
        with open(os.path.join(out, f'{g}.json'), 'w') as f:
            json.dump({'v': 1, 'l': ls}, f, separators=(',', ':'))

def write_trips(trips, routes, files, out):
    """The trip ids of each line, by direction."""
    by = collections.defaultdict(lambda: ([], []))
    for t in trips:
        r = routes.get(t['route_id'])
        if r and r[0] in files:
            by[r[0]][1 if t.get('direction_id') == '1' else 0].append(t['trip_id'])
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out, exist_ok=True)
    for line, ids in by.items():
        with open(os.path.join(out, f'{files[line]}.json'), 'w') as f:
            json.dump({'v': 1, 't': [sorted(set(ids[0])), sorted(set(ids[1]))]}, f, separators=(',', ':'))

def write_platforms(trips, routes, files, calls, by_id, parent, out):
    """Where each line stops at a station (F-069): the platform ("B") it uses there, told
    apart by the next station, the station before and the headsign. Trafiklab's trip search
    often gives no platform; the app falls back to this. A choice is kept only when at least
    nine in ten of the line's trips there agree; a station whose platforms have no code is
    left out."""
    code = {sid: (s.get('platform_code') or '').strip() for sid, s in by_id.items()}
    counts = collections.defaultdict(collections.Counter)  # (line, station, kind, key) → codes
    for t in trips:
        r = routes.get(t['route_id'])
        seq = calls.get(t['trip_id'])
        if not r or r[0] not in files or not seq:
            continue
        seq = sorted(seq)
        head = (t.get('trip_headsign') or '').strip()
        sts = [parent.get(stop, stop) for _, stop, _ in seq]
        end = clean(by_id.get(sts[-1], {}).get('stop_name', ''))  # where the trip ends (B-023)
        for i, (_, stop, shead) in enumerate(seq):
            c = code.get(stop, '')
            if not c:
                continue
            key = (r[0], sts[i])
            counts[key + ('all', '')][c] += 1
            if i + 1 < len(sts):
                counts[key + ('next', sts[i + 1])][c] += 1
            if i > 0:
                counts[key + ('prev', sts[i - 1])][c] += 1
            if shead or head:
                counts[key + ('head', shead or head)][c] += 1
            if end and i + 1 < len(sts):
                counts[key + ('end', end)][c] += 1
    # Where each platform is (F-071): the mean of its stop points with that code.
    spots = collections.defaultdict(list)
    for sid, s in by_id.items():
        c = code.get(sid, '')
        try:
            la, lo = float(s.get('stop_lat') or 0), float(s.get('stop_lon') or 0)
        except ValueError:
            continue
        if c and la and lo:
            spots[(parent.get(sid, sid), c)].append((la, lo))
    pos = {k: [round(sum(p[0] for p in v) / len(v), 5), round(sum(p[1] for p in v) / len(v), 5)] for k, v in spots.items()}
    by_line = collections.defaultdict(lambda: collections.defaultdict(lambda: collections.defaultdict(lambda: {'next': set(), 'prev': set(), 'head': set(), 'end': set(), 'all': 0})))
    for (line, st, kind, key), cs in counts.items():
        c, n = cs.most_common(1)[0]
        if n * 10 < sum(cs.values()) * 9:
            continue
        row = by_line[line][st][c]
        if kind == 'all':
            row['all'] = 1  # nine in ten of all the line's calls here, either way, use it
        else:
            row[kind].add(key)
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out, exist_ok=True)
    total = 0
    for line, sts in sorted(by_line.items()):
        data = {st: [[c, sorted(r['next']), sorted(r['prev']), sorted(r['head']), r['all'], pos.get((st, c), []), sorted(r['end'])]
                     for c, r in sorted(rs.items())] for st, rs in sorted(sts.items())}
        total += len(data)
        with open(os.path.join(out, f'{files[line]}.json'), 'w') as f:
            json.dump({'v': 1, 'line': line, 's': data}, f, ensure_ascii=False, separators=(',', ':'))
    print(f'platforms: {len(by_line)} lines, {total} line stops with a platform')

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
