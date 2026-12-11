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

/**
 * A platforms file → Map(station id → [{ code, next: Set, prev: Set, head: [normalised],
 * all, pos: { lat, lon } | null, end: [normalised end stops] }]).
 */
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
      all: r[4] === 1, // the line uses it at nearly all its calls here, whichever way
      pos: Array.isArray(r[5]) && Number.isFinite(r[5][0]) && Number.isFinite(r[5][1]) && Math.abs(r[5][0]) <= 90 && Math.abs(r[5][1]) <= 180
        ? { lat: r[5][0], lon: r[5][1] } : null, // where the platform is (F-071)
      end: (Array.isArray(r[6]) ? r[6] : []).map(normHead).filter(Boolean), // its trips' end stops (B-023)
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
// Same when one ends with the other, or the sign's last word is a word of the direction –
// a name, not a word many places share ("centrum", "torg").
const COMMON = new Set(['centrum', 'resecentrum', 'torg', 'torget', 'station', 'stationen', 'centralstation', 'centralstationen',
  'busstation', 'bussterminal', 'terminal', 'skola', 'skolan', 'sjukhus', 'sjukhuset', 'kyrka', 'kyrkan', 'gata', 'gatan',
  'vägen', 'väg', 'norra', 'södra', 'östra', 'västra', 'city', 'park', 'depå', 'hållplats', 'läge', 'via']);
function sameHead(sign, dir) {
  if (!sign || !dir) return false;
  if (sign === dir || sign.endsWith(` ${dir}`) || dir.endsWith(` ${sign}`)) return true;
  const last = sign.split(' ').pop();
  return last.length >= 4 && !COMMON.has(last) && dir.split(' ').includes(last);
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

// Trafiklab's direction names the end stop, often with the town first ("Uppsala Södra
// Slavstavägen", "Jenny Linds väg (Uppsala)"); the timetable's end stop is "Södra Slavstavägen".
const sameEnd = (end, dir) => !!end && !!dir && (end === dir || dir.endsWith(` ${end}`));

/**
 * The platform at a station from its rows, or '' (nothing is better than a wrong guess).
 * By the next station, else the station before: the first of these that is known decides –
 * one platform, or '' when it names none or several (that way has no platform to trust).
 * Then by the direction (`dir`, Trafiklab's end stop) against the trips' end stops, then
 * against the signs. Only when nothing matches: the platform the line uses at all its calls.
 */
export function platformAt(rows, { next = '', prev = '', head = '', dir = '' } = {}) {
  if (!Array.isArray(rows) || !rows.length) return '';
  const h = normHead(head || dir);
  const d = normHead(dir);
  const one = (test) => {
    const codes = new Set(rows.filter(test).map((r) => r.code));
    return codes.size === 1 ? [...codes][0] : '';
  };
  if (next) return one((r) => r.next.has(String(next)));
  if (prev) return one((r) => r.prev.has(String(prev)));
  if (d) {
    const byEnd = (r) => r.end.some((x) => sameEnd(x, d));
    if (rows.some(byEnd)) return one(byEnd);
  }
  if (h) {
    const byHead = one((r) => r.head.some((x) => sameHead(x, h)));
    if (byHead || rows.some((r) => r.head.some((x) => sameHead(x, h)))) return byHead;
  }
  return one((r) => r.all);
}

/** Where a platform of a station is, from any row with that code, or null (F-071). */
export function platformPos(rows, code) {
  return (rows || []).find((r) => r.code === code && r.pos)?.pos || null;
}
