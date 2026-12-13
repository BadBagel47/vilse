// Cloudflare Worker: forwards trip searches, name searches and departure boards to
// Trafiklab's ResRobot v2.1 with the API key kept as the secret TRAFIKLAB_KEY. Only
// GET /trip (four coordinates, optionally a time), GET /search (a name),
// GET /departures (a stop id, optionally a time) and GET /vehicles (live bus positions from
// GTFS Regional Realtime, key in the secret TRAFIKLAB_GTFS_RT_KEY) are accepted, only from
// the app's own origin. GET /mapkey gives the Thunderforest key (secret THUNDERFOREST_KEY)
// for the transport map (F-019): that key is public by design (it sits in every tile
// address the browser loads); it is kept out of the repository. Nothing is stored or
// logged; the bus positions are held for VEHICLES_TTL seconds so many phones share one call
// to Trafiklab.

const BASE = 'https://api.resrobot.se/v2.1';
// F-085: the app's own address too (vilse.trythis.one, served by the vilse-app Worker).
const ALLOWED_ORIGINS = ['https://badbagel47.github.io', 'https://vilse.trythis.one'];
// ResRobot error codes look like H895, SVC_NO_RESULT, API_AUTH: anything else is not passed on.
const ERROR_CODE = /^[A-Za-z0-9_.-]{1,40}$/;
const COORDS = {
  originCoordLat: 90, originCoordLong: 180, destCoordLat: 90, destCoordLong: 180,
};
// Fixed upstream options: as many trips as ResRobot gives in one call (6), stops along the
// way for drawing. More come with the paging token `context` (F-029).
const TRIP_FIXED = { format: 'json', lang: 'sv', numF: '6', passlist: '1' };
// ResRobot's paging token (scrF): printable text only, bounded.
const CONTEXT = /^[^\u0000-\u001f\u007f]{1,1000}$/;
const SEARCH_FIXED = { format: 'json', lang: 'sv', maxNo: '20', type: 'ALL' };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STOP_ID = /^\d{6,12}$/;
const BOARD_FIXED = { format: 'json', lang: 'sv', duration: '120' };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export const isAllowedOrigin = (origin) => !!origin && ALLOWED_ORIGINS.includes(origin);

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(body, status, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

// Calls ResRobot. Returns { body } on success, or { response } with only the error code,
// since an error answer may echo the request, key included.
async function upstream(path, params, env, cors) {
  if (!env.TRAFIKLAB_KEY) return { response: json({ error: 'not_configured' }, 500, cors) };
  params.set('accessId', env.TRAFIKLAB_KEY);
  let res;
  try {
    res = await fetch(`${BASE}/${path}?${params}`, { signal: AbortSignal.timeout(15000) });
  } catch {
    return { response: json({ error: 'upstream_unreachable' }, 502, cors) };
  }
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* not JSON: handled below */ }
  if (!res.ok || !body || typeof body !== 'object' || body.errorCode !== undefined) {
    const code = String(body?.errorCode ?? '');
    const status = res.ok ? 502 : res.status;
    return { response: json(ERROR_CODE.test(code) ? { errorCode: code } : { error: 'upstream_error' }, status, cors) };
  }
  return { body, text };
}

async function trip(url, env, cors) {
  const params = new URLSearchParams(TRIP_FIXED);
  for (const [name, limit] of Object.entries(COORDS)) {
    const raw = url.searchParams.get(name);
    const value = Number(raw);
    if (raw === null || raw.trim() === '' || !Number.isFinite(value) || Math.abs(value) > limit) {
      return json({ error: 'bad_request', param: name }, 400, cors);
    }
    params.set(name, value.toFixed(6));
  }
  // Optional: leave at (or, with searchForArrival=1, arrive by) a date and time (F-009).
  const date = url.searchParams.get('date');
  const time = url.searchParams.get('time');
  if (date !== null || time !== null) {
    if (!DATE.test(date || '') || !TIME.test(time || '')) return json({ error: 'bad_request', param: 'date' }, 400, cors);
    params.set('date', date);
    params.set('time', time);
    if (url.searchParams.get('searchForArrival') === '1') params.set('searchForArrival', '1');
  }
  // Optional: a few trips before the chosen time (F-036; numB + numF ≤ 6) and the most
  // changes allowed (F-037).
  const numB = url.searchParams.get('numB');
  if (numB !== null) {
    if (!/^[0-5]$/.test(numB)) return json({ error: 'bad_request', param: 'numB' }, 400, cors);
    params.set('numB', numB);
    params.set('numF', String(6 - Number(numB)));
  }
  const maxChange = url.searchParams.get('maxChange');
  if (maxChange !== null) {
    if (!/^[0-9]$/.test(maxChange)) return json({ error: 'bad_request', param: 'maxChange' }, 400, cors);
    params.set('maxChange', maxChange);
  }
  // Longer changes (F-092): at least this many minutes at each change (ResRobot minChangeTime).
  const minChangeTime = url.searchParams.get('minChangeTime');
  if (minChangeTime !== null) {
    if (!/^([1-9]|[12][0-9]|30)$/.test(minChangeTime)) return json({ error: 'bad_request', param: 'minChangeTime' }, 400, cors);
    params.set('minChangeTime', minChangeTime);
  }
  // Less walking (F-064): at most 600 m to the first stop and from the last one.
  const walk = url.searchParams.get('walk');
  if (walk !== null) {
    if (walk !== 'short') return json({ error: 'bad_request', param: 'walk' }, 400, cors);
    params.set('originWalk', '1,0,600,100');
    params.set('destWalk', '1,0,600,100');
  }
  const context = url.searchParams.get('context');
  if (context !== null) {
    if (!CONTEXT.test(context)) return json({ error: 'bad_request', param: 'context' }, 400, cors);
    params.set('context', context);
  }
  const r = await upstream('trip', params, env, cors);
  if (r.response) return r.response;
  return new Response(r.text, {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors },
  });
}

const KIND = { ST: 'stop', ADR: 'address', POI: 'place' };

/** ResRobot location.name answer → [{ name, lat, lon, kind }]. Nothing else is passed on. */
export function simplifyLocations(body) {
  const list = Array.isArray(body?.stopLocationOrCoordLocation) ? body.stopLocationOrCoordLocation : [];
  const out = [];
  for (const item of list) {
    const loc = item?.StopLocation || item?.CoordLocation;
    const lat = Number(loc?.lat);
    const lon = Number(loc?.lon);
    if (!loc || typeof loc.name !== 'string' || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const kind = item.StopLocation ? 'stop' : (KIND[loc.type] || 'place');
    const entry = { name: loc.name.slice(0, 120), lat, lon, kind };
    // A stop's id opens its departure board (F-033).
    if (kind === 'stop' && STOP_ID.test(String(loc.extId || ''))) entry.id = String(loc.extId);
    out.push(entry);
  }
  return out;
}

async function search(url, env, cors) {
  const q = (url.searchParams.get('q') || '').replace(/[\u0000-\u001f]/g, ' ').trim();
  if (q.length < 2 || q.length > 80) return json({ error: 'bad_request', param: 'q' }, 400, cors);
  const params = new URLSearchParams(SEARCH_FIXED);
  // A trailing "?" asks ResRobot for close matches too, not only exact ones.
  params.set('input', q.endsWith('?') ? q : `${q}?`);
  const r = await upstream('location.name', params, env, cors);
  if (r.response) return r.response;
  return json({ results: simplifyLocations(r.body) }, 200, cors);
}

const text = (v, n = 80) => (typeof v === 'string' ? v.slice(0, n) : '');
const toList = (v) => (Array.isArray(v) ? v : v ? [v] : []);

/** ResRobot departureBoard answer → the departures, with only what the app shows. */
export function simplifyDepartures(body) {
  return toList(body?.Departure).map((d) => {
    const p = toList(d.Product)[0] || {};
    return {
      date: text(d.date, 10), time: text(d.time, 8), rtDate: text(d.rtDate, 10), rtTime: text(d.rtTime, 8),
      line: text(p.displayNumber || p.num || p.line, 12), catCode: text(String(p.catCode ?? ''), 2),
      operator: text(p.operator, 40), name: text(p.name || d.name, 60),
      direction: text(d.direction), track: text(d.rtTrack || d.track, 12), stop: text(d.stop),
    };
  }).filter((d) => d.time && d.date);
}

// A stop from the map (GTFS) has a position and a name but not ResRobot's id: find the
// nearby ResRobot stop with the same name (else the nearest one).
const bare = (n) => String(n || '').toLowerCase().replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
async function stopIdNear(url, env, cors) {
  const lat = Number(url.searchParams.get('lat'));
  const lon = Number(url.searchParams.get('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return { response: json({ error: 'bad_request', param: 'lat' }, 400, cors) };
  }
  const params = new URLSearchParams({ format: 'json', lang: 'sv', r: '300', maxNo: '8',
    originCoordLat: lat.toFixed(6), originCoordLong: lon.toFixed(6) });
  const r = await upstream('location.nearbystops', params, env, cors);
  if (r.response) return r;
  const near = simplifyLocations(r.body).filter((x) => x.id);
  const want = bare(url.searchParams.get('name'));
  const named = near.find((x) => want && bare(x.name) === want) || near.find((x) => want && bare(x.name).startsWith(want));
  const hit = named || near[0];
  if (!hit) return { response: json({ errorCode: 'NO_STOP_NEAR' }, 404, cors) };
  return { id: hit.id, name: hit.name, matched: !!named };
}

async function departures(url, env, cors) {
  let id = url.searchParams.get('id') || '';
  let found = null;
  if (!id && url.searchParams.has('lat')) {
    found = await stopIdNear(url, env, cors);
    if (found.response) return found.response;
    id = found.id;
  }
  if (!STOP_ID.test(id)) return json({ error: 'bad_request', param: 'id' }, 400, cors);
  const params = new URLSearchParams(BOARD_FIXED);
  params.set('id', id);
  const date = url.searchParams.get('date');
  const time = url.searchParams.get('time');
  if (date !== null || time !== null) {
    if (!DATE.test(date || '') || !TIME.test(time || '')) return json({ error: 'bad_request', param: 'date' }, 400, cors);
    params.set('date', date);
    params.set('time', time);
  }
  const r = await upstream('departureBoard', params, env, cors);
  if (r.response) return r.response;
  const extra = found ? { name: found.name, matched: found.matched } : {};
  return json({ id, ...extra, departures: simplifyDepartures(r.body) }, 200, cors);
}

// ---------- Live bus positions (F-020) ----------
// GTFS Realtime VehiclePositions is protobuf; only the few fields used are read here.
const RT_BASE = 'https://opendata.samtrafiken.se/gtfs-rt';
const RT_OPERATORS = new Set(['ul']);
const VEHICLES_TTL = 30;
const VEHICLES_ERROR_TTL = 30; // after a failed call, wait this long before the next
const TRIP_ID = /^[A-Za-z0-9_.:-]{1,64}$/;

function reader(buf, start = 0, end = buf.length) {
  let pos = start;
  const varint = () => {
    let x = 0;
    let mul = 1;
    for (let i = 0; i < 10; i++) {
      if (pos >= end) throw new Error('eof');
      const b = buf[pos++];
      x += (b & 0x7f) * mul;
      if (b < 0x80) return x;
      mul *= 128;
    }
    throw new Error('varint');
  };
  return {
    more: () => pos < end,
    // Next field: { no, type, value } where value is a number, or [start, end) for bytes.
    next() {
      const key = varint();
      const no = Math.floor(key / 8);
      const type = key & 7;
      if (type === 0) return { no, type, value: varint() };
      if (type === 1) { pos += 8; if (pos > end) throw new Error('eof'); return { no, type, at: pos - 8 }; }
      if (type === 5) { pos += 4; if (pos > end) throw new Error('eof'); return { no, type, at: pos - 4 }; }
      if (type === 2) {
        const len = varint();
        const s = pos;
        pos += len;
        if (pos > end) throw new Error('eof');
        return { no, type, start: s, end: pos };
      }
      throw new Error('wire type');
    },
  };
}

/** VehiclePositions feed bytes → { time, vehicles: [[trip_id, lat, lon, bearing|null, timestamp]] }. */
export function readVehicles(buf) {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const f32 = (at) => view.getFloat32(at, true);
  const str = (f) => new TextDecoder().decode(buf.subarray(f.start, f.end));
  let time = 0;
  const vehicles = [];
  const top = reader(buf);
  while (top.more()) {
    const f = top.next();
    if (f.no === 1 && f.type === 2) { // header
      const h = reader(buf, f.start, f.end);
      while (h.more()) { const g = h.next(); if (g.no === 3 && g.type === 0) time = g.value; }
    }
    if (f.no !== 2 || f.type !== 2) continue; // entity
    const e = reader(buf, f.start, f.end);
    while (e.more()) {
      const g = e.next();
      if (g.no !== 4 || g.type !== 2) continue; // vehicle
      let trip = '';
      let lat = null;
      let lon = null;
      let bearing = null;
      let ts = 0;
      const v = reader(buf, g.start, g.end);
      while (v.more()) {
        const x = v.next();
        if (x.no === 1 && x.type === 2) { // trip
          const t = reader(buf, x.start, x.end);
          while (t.more()) { const y = t.next(); if (y.no === 1 && y.type === 2) trip = str(y); }
        } else if (x.no === 2 && x.type === 2) { // position
          const p = reader(buf, x.start, x.end);
          while (p.more()) {
            const y = p.next();
            if (y.type !== 5) continue;
            if (y.no === 1) lat = f32(y.at);
            else if (y.no === 2) lon = f32(y.at);
            else if (y.no === 3) bearing = f32(y.at);
          }
        } else if (x.no === 5 && x.type === 0) {
          ts = x.value;
        }
      }
      if (TRIP_ID.test(trip) && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
        vehicles.push([trip, Math.round(lat * 1e5) / 1e5, Math.round(lon * 1e5) / 1e5,
          Number.isFinite(bearing) ? Math.round(bearing) : null, ts]);
      }
    }
  }
  return { time, vehicles };
}

let vehiclesMemo = null; // { op, at, body } in this Worker instance
let vehiclesFailedAt = 0;
let vehiclesInFlight = null; // one call to Trafiklab at a time per instance

async function vehiclesRoute(url, env, cors) {
  const op = url.searchParams.get('op') || '';
  if (!RT_OPERATORS.has(op)) return json({ error: 'bad_request', param: 'op' }, 400, cors);
  if (!env.TRAFIKLAB_GTFS_RT_KEY) return json({ error: 'not_configured' }, 500, cors);
  const now = Date.now();
  if (vehiclesMemo && vehiclesMemo.op === op && now - vehiclesMemo.at < VEHICLES_TTL * 1000) return json(vehiclesMemo.body, 200, cors);
  if (now - vehiclesFailedAt < VEHICLES_ERROR_TTL * 1000) return json({ error: 'upstream_error' }, 502, cors);
  if (!vehiclesInFlight) vehiclesInFlight = fetchVehicles(op, env).finally(() => { vehiclesInFlight = null; });
  const r = await vehiclesInFlight;
  return r.body ? json(r.body, 200, cors) : json({ error: r.error }, 502, cors);
}

// From the data centre's cache, else from Trafiklab. The body carries when it was fetched.
async function fetchVehicles(op, env) {
  const now = Date.now();
  const cacheKey = new Request(`https://vilse-cache.invalid/vehicles/${op}`);
  const cache = globalThis.caches?.default;
  const hit = cache ? await cache.match(cacheKey).catch(() => null) : null;
  const cached = hit ? await hit.json().catch(() => null) : null;
  if (cached && now - (cached.at || 0) < VEHICLES_TTL * 1000) {
    vehiclesMemo = { op, at: cached.at, body: cached };
    return { body: cached };
  }
  let res;
  try {
    res = await fetch(`${RT_BASE}/${op}/VehiclePositions.pb?key=${encodeURIComponent(env.TRAFIKLAB_GTFS_RT_KEY)}`, {
      headers: { 'Accept-Encoding': 'gzip' }, signal: AbortSignal.timeout(10000),
    });
  } catch {
    vehiclesFailedAt = now;
    return { error: 'upstream_unreachable' };
  }
  // Only a code goes back: an error answer may echo the address, key included.
  let body;
  try {
    if (!res.ok) throw new Error('status');
    body = { at: now, ...readVehicles(new Uint8Array(await res.arrayBuffer())) };
  } catch {
    vehiclesFailedAt = now;
    return { error: 'upstream_error' };
  }
  vehiclesMemo = { op, at: now, body };
  if (cache) {
    await cache.put(cacheKey, new Response(JSON.stringify(body), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${VEHICLES_TTL}` },
    })).catch(() => {});
  }
  return { body };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    if (!isAllowedOrigin(origin)) return json({ error: 'origin_not_allowed' }, 403);
    const cors = corsHeaders(origin);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, cors);

    const url = new URL(request.url);
    if (url.pathname === '/trip') return trip(url, env, cors);
    if (url.pathname === '/search') return search(url, env, cors);
    if (url.pathname === '/departures') return departures(url, env, cors);
    if (url.pathname === '/vehicles') return vehiclesRoute(url, env, cors);
    if (url.pathname === '/mapkey') {
      const key = String(env.THUNDERFOREST_KEY || '');
      if (!/^[A-Za-z0-9]{16,64}$/.test(key)) return json({ error: 'not_configured' }, 500, cors);
      return json({ thunderforest: key }, 200, { ...cors, 'Cache-Control': 'private, max-age=86400' });
    }
    return json({ error: 'not_found' }, 404, cors);
  },
};
