"""Builds walking-graph tiles for Vilse (F-028) from an OpenStreetMap extract.

Input: an .osm.pbf already cut to the area and filtered to highways.
Output: data/walk/meta.json and data/walk/<row>/<col>.json, one file per tile with edges:
  {"v": 1, "e": [[a, b, metres, [lat, lon, lat, lon, ...]], ...]}
where a and b are OpenStreetMap node ids (stable, so a monthly rebuild only changes the
tiles where the map changed) and coordinates are in 1e-5 degrees, delta-coded after the
first pair. Edges are sorted, so the same map gives the same files. The browser loads the tiles around a walk and finds
the route itself (js/walk.js), so no outside service sees where anyone walks.
Data © OpenStreetMap contributors, ODbL 1.0.
"""
import json, math, os, sys, collections, datetime
import osmium

WALK = {
    'footway', 'path', 'pedestrian', 'steps', 'living_street', 'residential', 'service', 'unclassified',
    'tertiary', 'tertiary_link', 'secondary', 'secondary_link', 'primary', 'primary_link', 'track',
    'cycleway', 'road', 'bridleway', 'corridor', 'platform',
}
NO = {'no', 'private', 'use_sidepath'}
TILE_LAT, TILE_LON = 0.01, 0.02   # about 1.1 x 1.1 km in Uppsala
SCALE = 100000                    # 1e-5 degree ≈ 1 m

def walkable(tags):
    hw = tags.get('highway')
    if hw not in WALK and not (tags.get('foot') in ('yes', 'designated') and hw):
        return False
    if tags.get('foot') in NO:
        return False
    if tags.get('access') in ('no', 'private') and tags.get('foot') not in ('yes', 'designated', 'permissive'):
        return False
    if tags.get('area') == 'yes' and hw != 'pedestrian':
        return False
    return True

class Ways(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.ways = []            # list of [(osm_node_id, lat, lon), ...]
        self.uses = collections.Counter()

    def way(self, w):
        if not walkable(w.tags):
            return
        try:
            pts = [(n.ref, n.location.lat, n.location.lon) for n in w.nodes]
        except osmium.InvalidLocationError:
            return
        if len(pts) < 2:
            return
        self.ways.append(pts)
        for i, (ref, _, _) in enumerate(pts):
            self.uses[ref] += 2 if i in (0, len(pts) - 1) else 1

def hav(a, b):
    r = 6371000
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp, dl = p2 - p1, math.radians(b[1] - a[1])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))

def main(pbf, out, bbox):
    h = Ways()
    h.apply_file(pbf, locations=True, idx='flex_mem')
    ids = set()
    def node(ref):
        ids.add(ref)
        return ref
    tiles = collections.defaultdict(list)
    edges = 0
    for pts in h.ways:
        start = 0
        for i in range(1, len(pts)):
            if i == len(pts) - 1 or h.uses[pts[i][0]] > 1:   # a vertex: end of way or shared
                seg = pts[start:i + 1]
                if seg[0][0] == seg[-1][0] and len(seg) <= 2:
                    start = i
                    continue
                length = sum(hav(seg[k][1:], seg[k + 1][1:]) for k in range(len(seg) - 1))
                flat, prev = [], None
                for _, lat, lon in seg:
                    q = (round(lat * SCALE), round(lon * SCALE))
                    flat.extend(q if prev is None else (q[0] - prev[0], q[1] - prev[1]))
                    prev = q
                edge = [node(seg[0][0]), node(seg[-1][0]), round(length, 1), flat]
                lats = [p[1] for p in seg]; lons = [p[2] for p in seg]
                for row in range(math.floor(min(lats) / TILE_LAT), math.floor(max(lats) / TILE_LAT) + 1):
                    for col in range(math.floor(min(lons) / TILE_LON), math.floor(max(lons) / TILE_LON) + 1):
                        tiles[(row, col)].append(edge)
                edges += 1
                start = i
    total = 0
    for (row, col), es in sorted(tiles.items()):
        d = os.path.join(out, str(row))
        os.makedirs(d, exist_ok=True)
        es.sort(key=lambda e: (e[0], e[1], e[2]))
        data = json.dumps({'v': 1, 'e': es}, separators=(',', ':'))
        total += len(data)
        with open(os.path.join(d, f'{col}.json'), 'w') as f:
            f.write(data)
    meta = {
        'v': 1, 'bbox': bbox, 'tileLat': TILE_LAT, 'tileLon': TILE_LON, 'scale': SCALE,
        'tiles': len(tiles), 'edges': edges,
        'source': 'OpenStreetMap via Geofabrik; © OpenStreetMap contributors, ODbL 1.0',
    }
    with open(os.path.join(out, 'meta.json'), 'w') as f:
        json.dump(meta, f, indent=1)
    print(f'ways {len(h.ways)}, edges {edges}, nodes {len(ids)}, tiles {len(tiles)}, size {total / 1e6:.1f} MB')

if __name__ == '__main__':
    pbf, out = sys.argv[1], sys.argv[2]
    bbox = [float(x) for x in sys.argv[3].split(',')]  # west,south,east,north
    main(pbf, out, bbox)
