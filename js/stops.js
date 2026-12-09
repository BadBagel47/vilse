// Stops on the map (F-025): stations from data/transit/<op>/ (built from Trafiklab GTFS by
// tools/transit/build.py), a line filter, and grouping into numbered clusters so nothing
// is hidden when zoomed out. Pure helpers here; the map layer lives in app.js.

/** GTFS route_type → the app's kind of vehicle. */
export function kindOfRouteType(t) {
  const n = Number(t);
  if (n === 0 || (n >= 900 && n < 1000)) return 'tram';
  if (n === 1 || (n >= 400 && n < 500)) return 'metro';
  if (n === 2 || (n >= 100 && n < 200)) return 'train';
  if (n === 4 || (n >= 1000 && n < 1300)) return 'boat';
  if (n === 3 || (n >= 200 && n < 800)) return 'bus';
  if (n >= 1500 && n < 1600) return 'taxi';
  return 'other';
}

/** Quick-choice groups of lines (F-045), in the order they are offered. */
export const GROUPS = ['city', 'regional', 'rail'];

/**
 * Data files → { stations: [{ id, name, lat, lon, lines: [index] }], lines: [{ name, kind, file }] }.
 * `file` names the line's route under shapes/ ('' when there is none); `group` is its
 * quick-choice group (F-045) with all its routes in groups/<group>.json, or ''.
 */
export function readTransit(stationsJson, linesJson) {
  const lines = (linesJson?.l || []).map(([name, type, file, group]) => ({
    name: String(name), kind: kindOfRouteType(type), file: /^[A-Za-z0-9_-]{1,48}$/.test(file || '') ? file : '',
    group: GROUPS.includes(group) ? group : '',
  }));
  const stations = (stationsJson?.s || []).map(([id, name, lat, lon, ls]) => ({ id, name, lat, lon, lines: ls }));
  return { stations, lines };
}

/** Stations that serve any of the chosen lines (all when none is chosen). */
export function filterStations(stations, chosen) {
  if (!chosen || !chosen.size) return stations;
  return stations.filter((s) => s.lines.some((i) => chosen.has(i)));
}

/**
 * Groups points that are closer than `cell` pixels on screen. `px(s)` gives a station's
 * screen position. Returns [{ x, y, items: [stations] }]: one item = a single stop.
 */
export function cluster(stations, px, cell) {
  const grid = new Map();
  for (const s of stations) {
    const p = px(s);
    const key = `${Math.floor(p.x / cell)}:${Math.floor(p.y / cell)}`;
    if (!grid.has(key)) grid.set(key, { x: 0, y: 0, items: [] });
    const g = grid.get(key);
    g.items.push(s);
    g.x += p.x;
    g.y += p.y;
  }
  return [...grid.values()].map((g) => ({ x: g.x / g.items.length, y: g.y / g.items.length, items: g.items }));
}
