// Line routes along the streets, from data/transit/<op>/shapes/ (built from Trafiklab GTFS
// shapes by tools/transit/build.py): a chosen line's whole route on the map (F-032), and a
// ride drawn along the street instead of straight from stop to stop (F-018), and the buses
// of a ride's line live (F-020). No DOM here.

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
function dist(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const pathLen = (pts) => pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1], p) : 0), 0);

/** A shape file → [{ dir, pts: [{lat, lon}] }]; unreadable parts are left out. */
export function decodeShapes(json) {
  const out = [];
  for (const d of Array.isArray(json?.d) ? json.d : []) {
    const flat = Array.isArray(d?.p) ? d.p : [];
    const pts = [];
    let lat = 0;
    let lon = 0;
    for (let i = 0; i + 1 < flat.length; i += 2) {
      if (!Number.isFinite(flat[i]) || !Number.isFinite(flat[i + 1])) { pts.length = 0; break; }
      lat += flat[i];
      lon += flat[i + 1];
      pts.push({ lat: lat / 100000, lon: lon / 100000 });
    }
    if (pts.length >= 2) out.push({ dir: d.dir === 1 ? 1 : 0, pts });
  }
  return out;
}

// Metres from p to the segment a–b and where along it (0–1), on a flat local projection.
function project(p, a, b) {
  const k = Math.cos(rad(p.lat));
  const ax = (a.lon - p.lon) * k * 111320; const ay = (a.lat - p.lat) * 110540;
  const bx = (b.lon - p.lon) * k * 111320; const by = (b.lat - p.lat) * 110540;
  const dx = bx - ax; const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
  return { d: Math.hypot(ax + t * dx, ay + t * dy), t };
}

// Where along the shape a stop is, from position `from` on: the closest point of the first
// stretch of the route that passes within maxM metres (a route can pass a place twice).
// Returns { i (segment end index), t, pos (i - 1 + t) } or null.
function locate(pts, stop, from, maxM) {
  let best = null;
  for (let i = Math.max(1, Math.floor(from) + 1); i < pts.length; i++) {
    const r = project(stop, pts[i - 1], pts[i]);
    const pos = i - 1 + r.t;
    if (pos < from) continue;
    if (r.d <= maxM) {
      if (!best || r.d < best.d) best = { i, t: r.t, d: r.d, pos };
    } else if (best) {
      break; // the stretch near the stop is over
    }
  }
  return best;
}

const at = (pts, l) => {
  const a = pts[l.i - 1];
  const b = pts[l.i];
  return { lat: a.lat + (b.lat - a.lat) * l.t, lon: a.lon + (b.lon - a.lon) * l.t };
};

/**
 * A ride along one shape: the stretch from the first stop to the last, passing the stops
 * between in order. null when the ends are not on the shape, it runs the wrong way, or the
 * stretch is so much longer than the stops' own line that it is likely another route.
 */
export function sliceShape(pts, stops, { endM = 250, midM = 80 } = {}) { // B-048: 250 m at the ends (big stations)
  if (!pts || pts.length < 2 || !stops || stops.length < 2) return null;
  const first = locate(pts, stops[0], 0, endM);
  if (!first) return null;
  let pos = first.pos;
  let missed = 0;
  for (const s of stops.slice(1, -1)) {
    const l = locate(pts, s, pos, midM);
    if (l) pos = l.pos; // a stop off the shape is passed over
    else missed++;
  }
  const last = locate(pts, stops[stops.length - 1], pos, endM);
  if (!last || last.pos <= first.pos) return null;
  const out = [at(pts, first), ...pts.slice(first.i, last.i), at(pts, last)];
  if (pathLen(out) > pathLen(stops) * 2.5 + 300) return null;
  out.missed = missed; // stops the shape passes over: another route variant may fit better
  return out;
}

/** The best of a line's shapes for a ride (the one passing most stops, then the shortest): { pts, dir } or null. */
export function rideMatch(shapes, stops) {
  let best = null;
  for (const s of shapes || []) {
    const pts = sliceShape(s.pts, stops);
    // B-048: the variant that passes the most stops, then the shortest.
    if (pts && (!best || pts.missed < best.missed || (pts.missed === best.missed && pathLen(pts) < best.len))) best = { pts, dir: s.dir, len: pathLen(pts), missed: pts.missed };
  }
  return best ? { pts: best.pts, dir: best.dir } : null;
}
/**
 * B-048: when no shape fits the whole ride (a route variant the shapes lack, a stop placed
 * away from the road): along a shape between each two stops where one fits, a straight line
 * between the others. null when no stretch fits at all.
 */
export function ridePieces(shapes, stops) {
  if (!shapes?.length || !stops || stops.length < 2) return null;
  const out = [stops[0]];
  let along = 0;
  for (let k = 1; k < stops.length; k++) {
    let best = null;
    for (const sh of shapes) {
      const p = sliceShape(sh.pts, [stops[k - 1], stops[k]]);
      if (p && (!best || pathLen(p) < pathLen(best))) best = p;
    }
    if (best) { out.push(...best.slice(1)); along++; } else out.push(stops[k]);
  }
  return along ? out : null;
}
export function rideAlong(shapes, stops) {
  const m = rideMatch(shapes, stops);
  // A shape that passes over stops is another route variant: piece by piece instead, so the
  // ride still goes to the stops it makes (along the shape where it can).
  if (m && !m.pts.missed) return m.pts;
  return ridePieces(shapes, stops) || m?.pts || null;
}

/** A line's trip-id file → [Set of direction 0, Set of direction 1]. */
export function readTripIds(json) {
  const t = Array.isArray(json?.t) ? json.t : [];
  return [0, 1].map((d) => new Set((Array.isArray(t[d]) ? t[d] : []).filter((x) => typeof x === 'string')));
}

/**
 * Live buses (F-020) for a ride: the vehicles on one of the line's trips in the ride's
 * direction, with a position at most maxAgeS old, within nearM metres of the ride's stops.
 * vehicles: [[trip_id, lat, lon, bearing|null, timestamp]], feedTime in seconds.
 */
export function busesFor(vehicles, ids, stops, feedTime, { nearM = 5000, maxAgeS = 180 } = {}) {
  const out = [];
  for (const v of vehicles || []) {
    if (!ids?.has(v[0])) continue;
    if (feedTime && v[4] && feedTime - v[4] > maxAgeS) continue;
    const p = { lat: v[1], lon: v[2] };
    if (!stops.some((s) => dist(p, s) <= nearM)) continue;
    out.push({ trip: v[0], lat: v[1], lon: v[2], bearing: Number.isFinite(v[3]) ? v[3] : null });
  }
  return out;
}
