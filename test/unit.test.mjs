import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseResponse, classifyError, isoMinutes, formatDistance, formatDuration, vehicle } from '../js/trips.js';
import worker, { isAllowedOrigin } from '../worker/src/index.js';

const fixture = JSON.parse(readFileSync(new URL('./fixture-trip.json', import.meta.url)));

test('parses trips: times, duration, transfers, vehicles', () => {
  const [a, b] = parseResponse(fixture);
  assert.equal(a.depTime, '14:01');
  assert.equal(a.arrTime, '14:38');
  assert.equal(a.minutes, 37);
  assert.equal(a.changes, 1);
  assert.deepEqual(a.vehicles.map((v) => v.label), ['Buss 3', 'Tåg 40']);
  // single Leg object (not array), over midnight, displayNumber
  assert.equal(b.minutes, 25);
  assert.equal(b.changes, 0);
  assert.equal(b.vehicles[0].label, 'Buss 2');
});

test('builds Swedish step texts', () => {
  const [a] = parseResponse(fixture);
  const titles = a.steps.map((s) => s.title);
  assert.deepEqual(titles, [
    'Gå 340 m till Stora torget (ca 4 min)',
    'Ta Buss 3 kl. 14:05 mot Gottsunda',
    'Byt vid Uppsala Centralstation (8 min att byta)',
    'Ta Tåg 40 kl. 14:20 mot Tierp',
    'Gå 420 m till målet (ca 8 min)',
  ]);
  assert.equal(a.steps[1].detail, 'Från Stora torget, läge B. Kliv av vid Uppsala Centralstation kl. 14:12 (2 hållplatser).');
});

test('shapes: rides through stops, walks straight', () => {
  const [a, b] = parseResponse(fixture);
  assert.deepEqual(a.shapes.map((s) => [s.kind, s.points.length]), [['walk', 2], ['bus', 3], ['train', 2], ['walk', 2]]);
  assert.equal(b.shapes[0].points.length, 2); // no Stops: origin → destination
});

test('limits to three trips and classifies errors', () => {
  const many = { Trip: Array(5).fill(fixture.Trip[0]) };
  assert.equal(parseResponse(many).length, 3);
  assert.throws(() => parseResponse({ Trip: [] }), { type: 'noTrip' });
  assert.throws(() => parseResponse({ errorCode: 'SVC_NO_RESULT' }), { type: 'noTrip' });
  assert.equal(classifyError({ errorCode: 'H9220' }).type, 'noTrip');
  assert.equal(classifyError({ errorCode: 'H895' }).type, 'tooClose');
  assert.equal(classifyError({ errorCode: 'API_AUTH' }).type, 'setup');
  assert.equal(classifyError({ errorCode: 'API_QUOTA' }).type, 'quota');
  assert.equal(classifyError({ error: 'not_configured' }).type, 'setup');
  assert.equal(classifyError({ errorCode: 'SVC_FAILED' }).type, 'server');
});

test('formatting helpers', () => {
  assert.equal(isoMinutes('PT1H5M'), 65);
  assert.equal(formatDuration(65), '1 h 5 min');
  assert.equal(formatDuration(12), '12 min');
  assert.equal(formatDistance(343), '340 m');
  assert.equal(formatDistance(1530), '1,5 km');
  assert.equal(vehicle({ Product: { catCode: '5', num: '17' } }).label, 'Tunnelbana 17');
});

test('timeline: walks, rides and waits in proportion (D-016)', () => {
  const [a] = parseResponse(fixture);
  assert.deepEqual(a.timeline.map((p) => [p.type, p.minutes, p.label]), [
    ['walk', 4, ''], ['ride', 7, '3'], ['wait', 8, ''], ['ride', 10, '40'], ['walk', 8, ''],
  ]);
  assert.ok(Math.abs(a.timeline.reduce((x, p) => x + p.share, 0) - 1) < 1e-9);
  assert.equal(a.timeline[1].kind, 'bus');
});

test('transfers: where and how long (D-016)', () => {
  const [a, b] = parseResponse(fixture);
  assert.equal(a.transfers.length, 1);
  assert.equal(a.transfers[0].minutes, 8);
  assert.equal(a.transfers[0].name, 'Uppsala Centralstation');
  assert.equal(a.transfers[0].walk, false);
  assert.deepEqual(b.transfers, []);
  assert.deepEqual(a.shapes.map((s) => s.label), ['', 'Buss 3', 'Tåg 40', '']);
});

test('vehicle: operator for the UL ticket button (F-017)', () => {
  const [a] = parseResponse(fixture);
  assert.deepEqual(a.vehicles.map((v) => v.operator), ['UL', '']);
});

// ---------- Worker ----------
const APP = 'https://badbagel47.github.io';
const q = 'originCoordLat=59.858&originCoordLong=17.639&destCoordLat=59.898&destCoordLong=17.632';
const req = (path, origin = APP, method = 'GET') => new Request(`https://vilse.example.workers.dev${path}`, { method, headers: origin ? { Origin: origin } : {} });

test('worker: origin check', async () => {
  assert.ok(isAllowedOrigin(APP));
  assert.ok(!isAllowedOrigin('http://localhost:8080'));
  assert.ok(!isAllowedOrigin('https://evil.example'));
  assert.ok(!isAllowedOrigin(null));
  assert.equal((await worker.fetch(req(`/trip?${q}`, 'https://evil.example'), { TRAFIKLAB_KEY: 'k' })).status, 403);
  assert.equal((await worker.fetch(req(`/trip?${q}`, null), { TRAFIKLAB_KEY: 'k' })).status, 403);
  const pre = await worker.fetch(req('/trip', APP, 'OPTIONS'), {});
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), APP);
});

test('worker: validates path and parameters', async () => {
  assert.equal((await worker.fetch(req(`/other?${q}`), { TRAFIKLAB_KEY: 'k' })).status, 404);
  assert.equal((await worker.fetch(req('/trip?originCoordLat=1'), { TRAFIKLAB_KEY: 'k' })).status, 400);
  assert.equal((await worker.fetch(req(`/trip?${q.replace('59.858', '999')}`), { TRAFIKLAB_KEY: 'k' })).status, 400);
  assert.equal((await worker.fetch(req(`/trip?${q}`, APP, 'POST'), { TRAFIKLAB_KEY: 'k' })).status, 405);
  const missing = await worker.fetch(req(`/trip?${q}`), {});
  assert.equal(missing.status, 500);
  assert.deepEqual(await missing.json(), { error: 'not_configured' });
});

test('worker: forwards only whitelisted params with the key', async () => {
  const realFetch = globalThis.fetch;
  let called;
  globalThis.fetch = async (url) => { called = new URL(url); return new Response('{"Trip":[]}', { status: 200 }); };
  try {
    const res = await worker.fetch(req(`/trip?${q}&accessId=stolen&numF=6&extra=1`), { TRAFIKLAB_KEY: 'secret' });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), APP);
    assert.equal(await res.text(), '{"Trip":[]}');
    assert.equal(called.origin + called.pathname, 'https://api.resrobot.se/v2.1/trip');
    assert.equal(called.searchParams.get('accessId'), 'secret');
    assert.equal(called.searchParams.get('numF'), '3');
    assert.equal(called.searchParams.get('format'), 'json');
    assert.equal(called.searchParams.get('extra'), null);
    assert.equal(called.searchParams.get('originCoordLat'), '59.858000');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('worker: passes on only the error code from ResRobot', async () => {
  const realFetch = globalThis.fetch;
  const answer = (status, body) => { globalThis.fetch = async () => new Response(body, { status }); };
  const call = () => worker.fetch(req(`/trip?${q}`), { TRAFIKLAB_KEY: 'secret' });
  try {
    answer(400, JSON.stringify({ errorCode: 'SVC_NO_RESULT', errorText: 'request accessId=secret', url: 'x?accessId=secret' }));
    let res = await call();
    assert.equal(res.status, 400);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), APP);
    assert.deepEqual(await res.json(), { errorCode: 'SVC_NO_RESULT' });

    answer(200, JSON.stringify({ errorCode: 'H895', errorText: 'too close, accessId=secret' }));
    res = await call();
    assert.equal(res.status, 502);
    assert.deepEqual(await res.json(), { errorCode: 'H895' });

    answer(401, '<html>Unauthorized for accessId=secret</html>');
    res = await call();
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: 'upstream_error' });

    answer(500, JSON.stringify({ errorCode: 'bad code with accessId=secret' }));
    res = await call();
    assert.deepEqual(await res.json(), { error: 'upstream_error' });

    answer(200, 'not json');
    res = await call();
    assert.equal(res.status, 502);
    assert.ok(!(await res.text()).includes('secret'));
  } finally {
    globalThis.fetch = realFetch;
  }
});
