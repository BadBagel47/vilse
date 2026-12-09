// Cloudflare Worker: forwards trip searches to Trafiklab's ResRobot v2.1 with the
// API key kept as the secret TRAFIKLAB_KEY. Only GET /trip with four coordinates is
// accepted, only from the app's own origin. Nothing is stored or logged.

const UPSTREAM = 'https://api.resrobot.se/v2.1/trip';
const ALLOWED_ORIGINS = ['https://badbagel47.github.io'];
// ResRobot error codes look like H895, SVC_NO_RESULT, API_AUTH: anything else is not passed on.
const ERROR_CODE = /^[A-Za-z0-9_.-]{1,40}$/;
const COORDS = {
  originCoordLat: 90, originCoordLong: 180, destCoordLat: 90, destCoordLong: 180,
};
// Fixed upstream options: depart now, three trips, stops along the way for drawing.
// (poly=1 was tried for F-018: ResRobot returns only the stops again, no street shape.)
const FIXED = { format: 'json', lang: 'sv', numF: '3', passlist: '1' };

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

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    if (!isAllowedOrigin(origin)) return json({ error: 'origin_not_allowed' }, 403);
    const cors = corsHeaders(origin);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, cors);

    const url = new URL(request.url);
    if (url.pathname !== '/trip') return json({ error: 'not_found' }, 404, cors);

    const params = new URLSearchParams(FIXED);
    for (const [name, limit] of Object.entries(COORDS)) {
      const raw = url.searchParams.get(name);
      const value = Number(raw);
      if (raw === null || raw.trim() === '' || !Number.isFinite(value) || Math.abs(value) > limit) {
        return json({ error: 'bad_request', param: name }, 400, cors);
      }
      params.set(name, value.toFixed(6));
    }

    if (!env.TRAFIKLAB_KEY) return json({ error: 'not_configured' }, 500, cors);
    params.set('accessId', env.TRAFIKLAB_KEY);

    let upstream;
    try {
      upstream = await fetch(`${UPSTREAM}?${params}`, { signal: AbortSignal.timeout(15000) });
    } catch {
      return json({ error: 'upstream_unreachable' }, 502, cors);
    }
    const text = await upstream.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* not JSON: handled below */ }

    // An error answer may echo the request, key included: pass on only the error code.
    if (!upstream.ok || !body || typeof body !== 'object' || body.errorCode !== undefined) {
      const code = String(body?.errorCode ?? '');
      const status = upstream.ok ? 502 : upstream.status;
      return json(ERROR_CODE.test(code) ? { errorCode: code } : { error: 'upstream_error' }, status, cors);
    }
    return new Response(text, {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors },
    });
  },
};
