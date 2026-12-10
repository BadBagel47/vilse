// Platforms ("läge B") from UL's own timetable (F-069), for when Trafiklab's trip search
// gives none: data/transit/<op>/platforms/<line file>.json, built by tools/transit/build.py.
// For each station the line stops at: the platform it uses, told apart by the next station,
// the station before and the headsign. No DOM here.

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
function dist(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** A platforms file → Map(station id → [{ code, next: Set, prev: Set, head: [normalised] }]). */
export function readPlatforms(json) {
  const out = new Map();
  const s = json && typeof json.s === 'object' && !Array.isArray(json.s) ? json.s : {};
  for (const [id, rows] of Object.entries(s)) {
    if (!Array.isArray(rows)) continue;
    const list = rows.filter((r) => Array.isArray(r) && typeof r[0] === 'string' && r[0]).map((r) => ({
      code: r[0].slice(0, 6),
      next: new Set(Array.isArray(r[1]) ? r[1].map(String) : []),
      prev: new Set(Array.isArray(r[2]) ? r[2].map(String) : []),
      head: (Array.isArray(r[3]) ? r[3] : []).map(normHead).filter(Boolean),
    }));
    if (list.length) out.set(id, list);
  }
  return out;
}

// "Uppsala Gottsunda torg (Uppsala kn)" and "Gottsunda torg" are the same sign.
function normHead(x) {
  return String(x || '').toLowerCase().replace(/\s*\([^()]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
}
// A timetable sign names stops on the way and ends with where the bus goes ("Rosendal
// Vårdsätra Gottsunda"); Trafiklab's direction names the end stop ("Uppsala Gottsunda torg").
// Same when one ends with the other, or the sign's last word (four letters or more) is a word
// of the direction.
function sameHead(sign, dir) {
  if (!sign || !dir) return false;
  if (sign === dir || sign.endsWith(` ${dir}`) || dir.endsWith(` ${sign}`)) return true;
  const last = sign.split(' ').pop();
  return last.length >= 4 && dir.split(' ').includes(last);
}

/**
 * The station of the data at a stop of Trafiklab's: the nearest within maxM metres that the
 * line (its index in the data) stops at. stations: [{ id, lat, lon, lines: [index] }].
 */
export function stationAt(stations, pt, lineIndex, maxM = 80) {
  if (!pt || !Number.isFinite(pt.lat) || !Number.isFinite(pt.lon)) return null;
  let best = null;
  let bestD = maxM;
  for (const s of stations || []) {
    if (Math.abs(s.lat - pt.lat) > 0.002 || Math.abs(s.lon - pt.lon) > 0.004) continue;
    if (lineIndex != null && !s.lines?.includes(lineIndex)) continue;
    const d = dist(pt, s);
    if (d <= bestD) { best = s; bestD = d; }
  }
  return best;
}

/**
 * The platform at a station from its rows: by the next station, the station before or the
 * headsign, in that order, the first that names exactly one platform; else the only platform
 * the line uses there; else ''.
 */
export function platformAt(rows, { next = '', prev = '', head = '' } = {}) {
  if (!Array.isArray(rows) || !rows.length) return '';
  const h = normHead(head);
  const tests = [
    next ? (r) => r.next.has(String(next)) : null,
    prev ? (r) => r.prev.has(String(prev)) : null,
    h ? (r) => r.head.some((x) => sameHead(x, h)) : null,
  ].filter(Boolean);
  for (const test of tests) {
    const codes = new Set(rows.filter(test).map((r) => r.code));
    if (codes.size === 1) return [...codes][0];
  }
  const all = new Set(rows.map((r) => r.code));
  return all.size === 1 ? [...all][0] : '';
}
