import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseResponse, classifyError, isoMinutes, formatDistance, formatDuration, vehicle, missedStatus, changeInfo } from '../js/trips.js';
import { vehicleColor, textOn, contrast, needsRing, KIND_COLORS, labelColors, apca } from '../js/colors.js';
import { parseCoords, formatDDM } from '../js/coords.js';
import { route, buildGraph, decodeEdge } from '../js/walk.js';
import { liveStatus, alternatives, inText } from '../js/live.js';
import { kindOfRouteType, readTransit, filterStations, cluster } from '../js/stops.js';
import { decodeShapes, sliceShape, rideAlong, rideMatch, ridePieces, readTripIds, busesFor } from '../js/shapes.js';
import { readPlatforms, stationAt, platformAt, platformPos } from '../js/platforms.js';
import { validShared, encodeShare, decodeShare, blocksOf, matchBlock, pickArriveBy, pickFirstAfter, trimWalks, shareFromTrip, sharedTimes, sameVehicleFrom, legDep, rideStops, sameRide, withSameRide } from '../js/share.js';
import { nextOccurrence, describeWhen, describeDays, describeSearchTime, validateTrip, swedishNow } from '../js/saved.js';
import worker, { isAllowedOrigin, simplifyLocations, simplifyDepartures, readVehicles } from '../worker/src/index.js';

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

test('coordinates: the usual formats (F-022)', () => {
  const near = (r, lat, lon) => assert.ok(r && Math.abs(r.lat - lat) < 1e-4 && Math.abs(r.lon - lon) < 1e-4, JSON.stringify(r));
  for (const text of [
    'N 59° 51.123 E 017° 38.456', 'N59 51.123 E17 38.456', 'N 59° 51,123 E 017° 38,456', 'n 59 51.123 e 17 38.456',
    `59°51'07.4"N 17°38'27.4"E`, '59.85205, 17.64093', '59,85205 17,64093', 'N 59.85205 E 17.64093', '59.85205°N 17.64093°E',
    'GC12345 Cachen N 59° 51.123 E 017° 38.456 https://coord.info/GC12345', 'N 59° 51.123 O 017° 38.456',
    'N 59° 51.123 Ö 017° 38.456', 'N: 59° 51.123 E: 017° 38.456', 'N 59° 51.123 / E 017° 38.456',
    '59,85205, 17,64093', '59,85205,17,64093', '59.85205°, 17.64093°', 'Lat: 59.85205 Lon: 17.64093', '+59.85205, +17.64093',
    'https://maps.google.com/?q=59.85205,+17.64093', 'https://www.openstreetmap.org/?mlat=59.85205&mlon=17.64093#map=15/59.8/17.6',
    'https://www.openstreetmap.org/#map=15/59.85205/17.64093',
    'https://www.google.com/maps/place/X/@59.8581,17.6335,17z/data=!3m1!4b1!8m2!3d59.85205!4d17.64093',
  ]) near(parseCoords(text), 59.85205, 17.64093);
  near(parseCoords('geo:59.8586,17.6389?q=Stora+torget'), 59.8586, 17.6389);
  near(parseCoords('https://www.google.com/maps/@59.8586,17.6389,15z'), 59.8586, 17.6389);
  near(parseCoords('https://maps.google.com/?q=59.8586%2C17.6389'), 59.8586, 17.6389);
  near(parseCoords('S 33° 51.000 W 151° 12.000'), -33.85, -151.2);
  for (const bad of ['', 'hej', 'https://coord.info/GC12345', 'N 59° 61.000 E 17° 0.000', '95.1234, 17.2345', 'Storgatan 12.5, 3.14', 'Östra Ågatan 59 v 17']) {
    assert.equal(parseCoords(bad), null, bad);
  }
  assert.equal(formatDDM({ lat: 59.85205, lon: 17.640933 }), 'N 59° 51.123 E 017° 38.456');
});

test('colours: region colours and readable text (F-015, B-003)', () => {
  assert.equal(vehicleColor({ kind: 'bus', operator: 'UL', line: '9' }), '#57A639');
  assert.equal(vehicleColor({ kind: 'bus', operator: 'UL', line: '106' }), '#F7B500');
  assert.equal(vehicleColor({ kind: 'bus', operator: 'SL', line: '4' }), '#0067B1');
  assert.equal(vehicleColor({ kind: 'bus', operator: 'SL', line: '570' }), '#D52B1E');
  assert.equal(vehicleColor({ kind: 'bus', operator: 'Skånetrafiken', line: '5', name: 'SkåneExpressen 5' }), '#FFCC00');
  assert.equal(vehicleColor({ kind: 'bus', operator: 'Okänt bolag', line: '1' }), KIND_COLORS.bus);
  assert.equal(vehicleColor({ kind: 'train', operator: 'UL', line: '40' }), KIND_COLORS.train);
  // Every region colour gets a label that passes both WCAG 4.5:1 and APCA Lc 60 (B-006).
  for (const hex of ['#57A639', '#F7B500', '#D52B1E', '#0067B1', '#0A6BB3', '#3FA535', '#FFCC00', '#E4572E', '#FFD200', '#C8102E', '#69B9E6',
    '#FFD100', '#1F4E9A', '#F8F32B', '#8DC63F', '#00703C', '#009A44', '#FFD400', '#D2232A', '#0072BC', '#005BAC', '#FFD000',
    '#dc2626', '#7c3aed', '#2563eb', '#ea580c', '#0e7490', '#6b7280', '#0f766e']) {
    const { bg, text } = labelColors(hex);
    assert.ok(contrast(bg, text) >= 4.5, `${hex} WCAG`);
    assert.ok(Math.abs(apca(text, bg)) >= 60, `${hex} APCA`);
  }
  assert.equal(textOn('#F7B500'), '#1b1f24');
  assert.equal(textOn('#57A639'), '#ffffff', 'white reads better on mid green');
  assert.equal(textOn('#0067B1'), '#ffffff');
  assert.equal(needsRing('#F8F32B'), true);
  assert.equal(needsRing('#dc2626'), false);
  const [a] = parseResponse(fixture);
  assert.equal(a.vehicles[0].color, '#57A639'); // UL bus 3: city green on the map
  // B-006: on labels a darker shade with white text, passing WCAG 4.5:1 and APCA Lc 60.
  assert.equal(a.vehicles[0].text, '#ffffff');
  assert.ok(contrast(a.vehicles[0].bg, '#ffffff') >= 4.5);
  assert.ok(Math.abs(apca('#ffffff', a.vehicles[0].bg)) >= 60);
});

test('missed departure: time, distance and GPS accuracy (F-021)', () => {
  const [a] = parseResponse(fixture); // Buss 3 leaves Stora torget 14:05 Swedish time
  const at = (hh, mm) => new Date(`2026-12-08T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+01:00`);
  const stop = { lat: 59.8586, lon: 17.6389 };
  const away = { lat: 59.8520, lon: 17.6300 }; // about 850 m from stop and route
  assert.equal(missedStatus(a, { ...away, accuracy: 10 }, at(14, 4)), 'ok', 'not yet left');
  assert.equal(missedStatus(a, { ...away, accuracy: 10 }, at(14, 5)), 'ok', 'within the grace minute');
  assert.equal(missedStatus(a, { ...away, accuracy: 10 }, at(14, 7)), 'missed');
  assert.equal(missedStatus(a, { ...stop, accuracy: 10 }, at(14, 7)), 'ok', 'at the stop');
  // 50 m north of the stop: away with ±5 m, but could be at the stop with ±15 m.
  const north50 = { lat: 59.8586 + 50 / 110540, lon: 17.6389 };
  assert.equal(missedStatus(a, { ...north50, accuracy: 5 }, at(14, 7)), 'missed');
  assert.equal(missedStatus(a, { ...north50, accuracy: 15 }, at(14, 7)), 'ok');
  // 100 m from the stop, beside the start of the route: still a miss (the 40 m rule holds there).
  assert.equal(missedStatus(a, { lat: 59.8586 - 100 / 110540, lon: 17.6389, accuracy: 5 }, at(14, 7)), 'missed');
  // On board: on the line between Stora torget and Kungsgatan.
  assert.equal(missedStatus(a, { lat: 59.85845, lon: 17.6410, accuracy: 10 }, at(14, 7)), 'ok');
  // On the train, 120 m beside the straight line between its stops (rails curve).
  assert.equal(missedStatus(a, { lat: 59.8760, lon: 17.6400 + 120 / 56000, accuracy: 10 }, at(14, 25)), 'ok');
  // Walking the last bit to the destination, long after the bus left.
  const walk = a.afterBoarding[a.afterBoarding.length - 1];
  const mid = { lat: (walk[0].lat + walk[1].lat) / 2, lon: (walk[0].lon + walk[1].lon) / 2 };
  assert.equal(missedStatus(a, { ...mid, accuracy: 8 }, at(14, 34)), 'ok');
  // An old position (the phone just woke up) decides nothing.
  assert.equal(missedStatus(a, { ...away, accuracy: 10, timestamp: at(14, 0).getTime() }, at(14, 7)), 'unsure');
  assert.equal(missedStatus(a, { ...away, accuracy: 10, timestamp: at(14, 7).getTime() - 5000 }, at(14, 7)), 'missed');
  assert.equal(missedStatus(a, { ...away, accuracy: 150 }, at(14, 7)), 'unsure', 'too vague');
  assert.equal(missedStatus(a, null, at(14, 7)), 'unsure');
});

test('times are Swedish whatever the phone is set to', async () => {
  const { toDate } = await import('../js/trips.js');
  assert.equal(toDate('2026-12-08', '14:05:00').toISOString(), '2026-12-08T13:05:00.000Z');
  assert.equal(toDate('2026-07-08', '14:05:00').toISOString(), '2026-07-08T12:05:00.000Z');
  assert.equal(toDate('2026-03-29', '03:30:00').toISOString(), '2026-03-29T01:30:00.000Z'); // after the spring change
});

test('realtime departure just after midnight without its own date', () => {
  const trip = { LegList: { Leg: [{ type: 'JNY', Product: { catCode: '7', num: '1' },
    Origin: { lat: 59.85, lon: 17.64, date: '2026-12-09', time: '23:58:00', rtTime: '00:03:00' },
    Destination: { lat: 59.86, lon: 17.65, date: '2026-12-10', time: '00:10:00' } }] } };
  const [t] = parseResponse({ Trip: [trip] });
  assert.equal(t.rides[0].dep.toISOString(), '2026-12-09T23:03:00.000Z');
});

// ---------- Worker ----------
const APP = 'https://badbagel47.github.io';
const q = 'originCoordLat=59.858&originCoordLong=17.639&destCoordLat=59.898&destCoordLong=17.632';
const req = (path, origin = APP, method = 'GET') => new Request(`https://vilse.example.workers.dev${path}`, { method, headers: origin ? { Origin: origin } : {} });

test('worker: origin check', async () => {
  assert.ok(isAllowedOrigin(APP));
  assert.ok(isAllowedOrigin('https://vilse.trythis.one'), 'the own address (F-085)');
  assert.ok(!isAllowedOrigin('https://vilse.trythis.one.evil.example'));
  assert.ok(!isAllowedOrigin('http://vilse.trythis.one'), 'https only');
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
    assert.equal(called.searchParams.get('numF'), '6');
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

test('worker: trip with leave-at or arrive-by time (F-009)', async () => {
  const realFetch = globalThis.fetch;
  let called;
  globalThis.fetch = async (url) => { called = new URL(url); return new Response('{"Trip":[]}', { status: 200 }); };
  try {
    let res = await worker.fetch(req(`/trip?${q}&date=2026-12-10&time=07:30&searchForArrival=1`), { TRAFIKLAB_KEY: 'k' });
    assert.equal(res.status, 200);
    assert.equal(called.searchParams.get('date'), '2026-12-10');
    assert.equal(called.searchParams.get('time'), '07:30');
    assert.equal(called.searchParams.get('searchForArrival'), '1');
    res = await worker.fetch(req(`/trip?${q}&date=2026-12-10&time=7:3`), { TRAFIKLAB_KEY: 'k' });
    assert.equal(res.status, 400);
    res = await worker.fetch(req(`/trip?${q}&time=07:30`), { TRAFIKLAB_KEY: 'k' });
    assert.equal(res.status, 400);
    await worker.fetch(req(`/trip?${q}`), { TRAFIKLAB_KEY: 'k' });
    assert.equal(called.searchParams.get('date'), null);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('worker: search by name passes on only names and positions (F-010)', async () => {
  const realFetch = globalThis.fetch;
  let called;
  const answer = { stopLocationOrCoordLocation: [
    { StopLocation: { name: 'Uppsala Stora torget', lat: 59.8586, lon: 17.6389, extId: '740000005', weight: 1 } },
    { CoordLocation: { name: 'Svartbäcksgatan 10, Uppsala', lat: 59.862, lon: 17.637, type: 'ADR' } },
    { CoordLocation: { name: 'Uppsala domkyrka', lat: 59.858, lon: 17.633, type: 'POI' } },
    { CoordLocation: { name: 'broken' } },
  ], TechnicalMessages: {}, serverVersion: 'x' };
  globalThis.fetch = async (url) => { called = new URL(url); return new Response(JSON.stringify(answer), { status: 200 }); };
  try {
    const res = await worker.fetch(req('/search?q=stora%20torget'), { TRAFIKLAB_KEY: 'secret' });
    assert.equal(res.status, 200);
    assert.equal(called.pathname, '/v2.1/location.name');
    assert.equal(called.searchParams.get('input'), 'stora torget?');
    assert.equal(called.searchParams.get('type'), 'ALL');
    assert.deepEqual(await res.json(), { results: [
      { name: 'Uppsala Stora torget', lat: 59.8586, lon: 17.6389, kind: 'stop', id: '740000005' },
      { name: 'Svartbäcksgatan 10, Uppsala', lat: 59.862, lon: 17.637, kind: 'address' },
      { name: 'Uppsala domkyrka', lat: 59.858, lon: 17.633, kind: 'place' },
    ] });
    assert.equal((await worker.fetch(req('/search?q=a'), { TRAFIKLAB_KEY: 'k' })).status, 400);
    assert.equal((await worker.fetch(req(`/search?q=${'x'.repeat(81)}`), { TRAFIKLAB_KEY: 'k' })).status, 400);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(simplifyLocations({}), []);
});

test('saved trips: next occurrence in Swedish time (F-027)', () => {
  const at = (iso) => new Date(iso);
  const weekdays = { mode: 'dep', time: '07:30', days: [1, 2, 3, 4, 5] };
  // Wednesday 9 Dec 2026, 06:00 → today 07:30
  assert.deepEqual(nextOccurrence(weekdays, at('2026-12-09T06:00:00+01:00')), { mode: 'dep', date: '2026-12-09', time: '07:30', past: false });
  // Wednesday 08:00 → Thursday
  assert.equal(nextOccurrence(weekdays, at('2026-12-09T08:00:00+01:00')).date, '2026-12-10');
  // Friday evening → Monday
  assert.equal(nextOccurrence(weekdays, at('2026-12-11T20:00:00+01:00')).date, '2026-12-14');
  // Sunday only, asked on Sunday after the time → next Sunday
  assert.equal(nextOccurrence({ mode: 'arr', time: '10:00', days: [7] }, at('2026-12-13T11:00:00+01:00')).date, '2026-12-20');
  // 23:30 UTC on 9 Dec is already Thursday 00:30 in Sweden
  assert.equal(swedishNow(at('2026-12-09T23:30:00Z')).weekday, 4);
  // Once, past and future
  assert.equal(nextOccurrence({ mode: 'dep', time: '14:00', date: '2026-12-01' }, at('2026-12-09T10:00:00+01:00')).past, true);
  assert.equal(nextOccurrence({ mode: 'dep', time: '14:00', date: '2026-12-24' }, at('2026-12-09T10:00:00+01:00')).past, false);
  assert.equal(nextOccurrence(null), null);
});

test('saved trips: texts and checks (F-027, F-009)', () => {
  const now = new Date('2026-12-09T10:00:00+01:00');
  assert.equal(describeDays([1, 2, 3, 4, 5]), 'vardagar');
  assert.equal(describeDays([6, 7]), 'helger');
  assert.equal(describeDays([1, 3]), 'mån, ons');
  assert.equal(describeWhen({ mode: 'arr', time: '07:30', days: [1, 2, 3, 4, 5] }, now), 'Framme 07:30, vardagar');
  assert.equal(describeWhen({ mode: 'dep', time: '14:00', date: '2026-12-24' }, now), 'Avgår 14:00, 24 dec');
  assert.equal(describeWhen(null, now), 'Ingen tid');
  assert.equal(describeSearchTime({ mode: 'dep', date: '2026-12-10', time: '07:30' }, now), 'Avgår i morgon 07:30');
  assert.equal(describeSearchTime(null, now), 'Avgår nu');
  assert.equal(validateTrip({ name: ' ', when: null }), 'Ge resan ett namn.');
  assert.equal(validateTrip({ name: 'Jobbet', when: { mode: 'dep', time: '', days: [1] } }), 'Ange en tid.');
  assert.equal(validateTrip({ name: 'Jobbet', when: { mode: 'dep', time: '07:30', days: [] } }), 'Välj minst en veckodag.');
  assert.equal(validateTrip({ name: 'Jobbet', when: { mode: 'dep', time: '07:30', date: '' } }), 'Ange ett datum.');
  assert.equal(validateTrip({ name: 'Jobbet', when: null }), '');
});

test('saved trips: damaged entries in storage are skipped (F-027)', async () => {
  const mem = new Map();
  globalThis.window = { localStorage: { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) } };
  const { getTrips, setTrips } = await import('../js/store.js');
  const good = { id: 'a1', name: 'Jobbet', dest: { lat: 59.87, lon: 17.64, label: 'Svartbäcken' }, when: null };
  mem.set('vilse.trips', JSON.stringify({ v: 1, trips: [good, null, { id: 'b', name: 'x' }, { ...good, id: 'c', dest: { lat: 'x', lon: 1, label: '' } }] }));
  assert.deepEqual(getTrips(), [good]);
  mem.set('vilse.trips', 'not json');
  assert.deepEqual(getTrips(), []);
  assert.equal(setTrips([good]), true);
  globalThis.window.localStorage.setItem = () => { throw new Error('full'); };
  assert.equal(setTrips([good]), false);
  delete globalThis.window;
});

test('worker: paging token for more trips (F-029)', async () => {
  const realFetch = globalThis.fetch;
  let called;
  globalThis.fetch = async (url) => { called = new URL(url); return new Response('{"Trip":[]}', { status: 200 }); };
  try {
    const token = '3|OF|MTµ14µ9757µ9757|PDHµc6da|RDµ9122026|RTµ182530|USµ1|RSµINIT';
    let res = await worker.fetch(req(`/trip?${q}&context=${encodeURIComponent(token)}`), { TRAFIKLAB_KEY: 'k' });
    assert.equal(res.status, 200);
    assert.equal(called.searchParams.get('context'), token);
    res = await worker.fetch(req(`/trip?${q}&context=${encodeURIComponent('a\u0000b')}`), { TRAFIKLAB_KEY: 'k' });
    assert.equal(res.status, 400);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('walking route along a small street grid (F-028)', () => {
  // A 3 x 3 grid of streets about 110 m apart; the middle crossing is blocked (no edges there).
  const S = 100000;
  const P = (r, c) => [Math.round((59.85 + r * 0.001) * S), Math.round((17.63 + c * 0.002) * S)];
  const id = (r, c) => r * 3 + c;
  const raw = [];
  const edge = (r1, c1, r2, c2) => {
    const [a0, a1] = P(r1, c1); const [b0, b1] = P(r2, c2);
    raw.push([id(r1, c1), id(r2, c2), 111, [a0, a1, b0 - a0, b1 - a1]]);
  };
  for (let r = 0; r < 3; r++) for (let c = 0; c < 2; c++) if (!(r === 1)) edge(r, c, r, c + 1);
  for (let c = 0; c < 3; c++) for (let r = 0; r < 2; r++) if (!(c === 1)) edge(r, c, r + 1, c);
  const edges = raw.map((e) => decodeEdge(e, S));
  assert.deepEqual(edges[0].pts[1], { lat: 59.85, lon: 17.632 });
  const g = buildGraph(edges);
  const from = { lat: 59.8500, lon: 17.6301 }; // near the bottom-left corner
  const to = { lat: 59.8520, lon: 17.6339 };   // near the top-right corner
  const pts = route(g, from, to);
  assert.ok(pts && pts.length >= 4, 'a route is found');
  assert.deepEqual(pts[0], from);
  assert.deepEqual(pts[pts.length - 1], to);
  // It goes round the edge of the grid, never through the blocked middle crossing.
  assert.ok(!pts.some((p) => Math.abs(p.lat - 59.851) < 1e-6 && Math.abs(p.lon - 17.632) < 1e-6));
  // Too far from any street: no route, keep the straight line.
  assert.equal(route(g, { lat: 59.80, lon: 17.50 }, to), null);
});

test('worker: departure board for a stop (F-033)', async () => {
  const realFetch = globalThis.fetch;
  let called;
  const answer = { Departure: [
    { name: 'Länstrafik buss 3', time: '14:05:00', date: '2026-12-09', rtTime: '14:07:00', rtDate: '2026-12-09', direction: 'Gottsunda', track: 'B', stop: 'Stora torget',
      Product: [{ displayNumber: '3', catCode: '7', operator: 'UL', name: 'Länstrafik buss 3' }], JourneyDetailRef: { ref: 'x' } },
    { name: 'broken' },
  ], TechnicalMessages: {} };
  globalThis.fetch = async (url) => { called = new URL(url); return new Response(JSON.stringify(answer), { status: 200 }); };
  try {
    const res = await worker.fetch(req('/departures?id=740000005'), { TRAFIKLAB_KEY: 'k' });
    assert.equal(res.status, 200);
    assert.equal(called.pathname, '/v2.1/departureBoard');
    assert.equal(called.searchParams.get('id'), '740000005');
    assert.equal(called.searchParams.get('duration'), '120');
    assert.deepEqual(await res.json(), { id: '740000005', departures: [{ date: '2026-12-09', time: '14:05:00', rtDate: '2026-12-09', rtTime: '14:07:00', line: '3', catCode: '7',
      operator: 'UL', name: 'Länstrafik buss 3', direction: 'Gottsunda', track: 'B', stop: 'Stora torget' }] });
    assert.equal((await worker.fetch(req('/departures?id=abc'), { TRAFIKLAB_KEY: 'k' })).status, 400);
    await worker.fetch(req('/departures?id=740000005&date=2026-12-09&time=16:00'), { TRAFIKLAB_KEY: 'k' });
    assert.equal(called.searchParams.get('time'), '16:00');
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(simplifyDepartures({}), []);
});

test('live trip view: what to do now (D-035)', () => {
  const [a] = parseResponse(fixture);
  const at = (t) => new Date(`2026-12-08T${t}+01:00`);
  const origin = { lat: 59.858, lon: 17.639, accuracy: 8 };
  const stop = { lat: 59.8586, lon: 17.6389, accuracy: 8 };
  const live = (fix, t) => liveStatus(a, fix, at(t));
  let s = live(null, '13:55:00');
  assert.equal(s.phase, 'before');
  assert.equal(s.title, 'Gå om 6 min');
  s = live(origin, '14:02:00');
  assert.equal(s.phase, 'walk');
  assert.equal(s.title, 'Buss 3 går om 3 min');
  assert.match(s.sub, /^Buss 3 · \d+ m kvar · du hinner$/);
  // Q43: what to do in the title, the time on its own.
  assert.equal(s.action, 'Gå till Stora torget');
  assert.ok(s.untilMs > 150000 && s.untilMs <= 180000);
  s = live(origin, '14:04:30');
  assert.equal(s.phase, 'hurry');
  assert.equal(s.tone, 'warn');
  assert.equal(s.title, 'Skynda: Buss 3 går om 1 min');
  s = live(stop, '14:04:00');
  assert.equal(s.phase, 'atstop');
  assert.equal(s.sub, 'Du är vid Stora torget, läge B');
  s = live({ lat: 59.8583, lon: 17.6430, accuracy: 10 }, '14:08:00');
  assert.equal(s.phase, 'ride');
  assert.equal(s.title, 'Kliv av vid nästa hållplats');
  // F-087: when to get off, also in minutes; F-088: the last stop passed, for the stop list.
  assert.equal(s.sub, 'Buss 3 mot Gottsunda · Uppsala Centralstation kl. 14:12, om 4 min');
  assert.equal(s.left, 1);
  assert.equal(s.passed, 1);
  assert.equal(live({ lat: 59.8583, lon: 17.6430, accuracy: 10 }, '14:11:50').sub, 'Buss 3 mot Gottsunda · Uppsala Centralstation kl. 14:12, om 1 min');
  s = live({ lat: 59.8580, lon: 17.6466, accuracy: 10 }, '14:15:00');
  assert.equal(s.phase, 'change');
  assert.equal(s.title, 'Byte: Tåg 40 går om 5 min');
  assert.equal(s.action, 'Byt till Tåg 40');
  s = live(null, '14:33:00');
  assert.equal(s.phase, 'final');
  assert.equal(live(null, '14:45:00').phase, 'arrived');
  s = live({ ...origin, timestamp: at('14:07:00').getTime() }, '14:07:00');
  assert.equal(s.phase, 'missed');
  assert.equal(s.tone, 'bad');
  assert.equal(s.title, 'Du hann inte med Buss 3 kl. 14:05');
  assert.ok(live(null, '14:19:00').progress > 0.45 && live(null, '14:19:00').progress < 0.5);
  assert.equal(inText(65 * 60000), '1 h 5 min');
  const [, b] = parseResponse(fixture);
  assert.deepEqual(alternatives('Buss 2', [a, b]).map((x) => x.why), ['Nästa Buss 2', 'Snabbast']);
  assert.deepEqual(alternatives('Buss 3', [b, a]).map((x) => x.why), ['Nästa Buss 3'], 'the same trip is not offered twice');
});

test('live trip view: review cases (D-035)', () => {
  const [a] = parseResponse(fixture);
  const at = (t) => new Date(`2026-12-08T${t}+01:00`);
  // Bus 3: Stora torget (59.8586, 17.6389) → Kungsgatan (59.8583, 17.6430) → Centralstationen.
  // 60 % of the way to Kungsgatan: two stops left (Kungsgatan, then Centralstationen).
  const p60 = { lat: 59.8586 + (59.8583 - 59.8586) * 0.6, lon: 17.6389 + (17.6430 - 17.6389) * 0.6, accuracy: 5 };
  assert.equal(liveStatus(a, p60, at('14:07:00')).title, 'Kliv av om 2 hållplatser');
  // Still at the stop after the planned departure (bus late): waiting, not "on board".
  const s = liveStatus(a, { lat: 59.8586, lon: 17.6389, accuracy: 5 }, at('14:05:30'));
  assert.equal(s.phase, 'atstop');
  assert.equal(s.title, 'Buss 3 går nu');
  // 250 m from the stop during the grace minute: hurry.
  assert.equal(liveStatus(a, { lat: 59.8586 - 250 / 110540, lon: 17.6389, accuracy: 5 }, at('14:05:30')).phase, 'hurry');
  // Missed stays missed when the app says so, even with no position.
  assert.equal(liveStatus(a, null, at('14:08:00'), { missed: true }).phase, 'missed');
  // A ride without a stop list names the stop.
  const trip = { LegList: { Leg: [{ type: 'JNY', Product: { catCode: '7', num: '1', operator: 'UL' }, direction: 'X',
    Origin: { name: 'A', lat: 59.85, lon: 17.64, date: '2026-12-08', time: '14:00:00' },
    Destination: { name: 'B (Uppsala kn)', lat: 59.86, lon: 17.65, date: '2026-12-08', time: '14:10:00', rtTime: '14:14:00' } }] } };
  const [t] = parseResponse({ Trip: [trip] });
  const r = liveStatus(t, null, at('14:05:00'));
  assert.equal(r.title, 'Kliv av vid B');
  assert.equal(r.arrTime, '14:14', 'realtime arrival');
});

test('worker: departures for a stop from the map by position and name (F-025)', async () => {
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    calls.push(u);
    if (u.pathname.endsWith('location.nearbystops')) {
      return new Response(JSON.stringify({ stopLocationOrCoordLocation: [
        { StopLocation: { name: 'Uppsala Svandammen (Uppsala kn)', lat: 59.857, lon: 17.640, extId: '740000111' } },
        { StopLocation: { name: 'Uppsala Stora torget (Uppsala kn)', lat: 59.8586, lon: 17.6389, extId: '740000005' } },
      ] }), { status: 200 });
    }
    return new Response(JSON.stringify({ Departure: [] }), { status: 200 });
  };
  try {
    const res = await worker.fetch(req('/departures?lat=59.8585&lon=17.6390&name=Uppsala%20Stora%20torget%20(Uppsala)'), { TRAFIKLAB_KEY: 'k' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.id, '740000005', 'matched by name, not the nearest');
    assert.equal(body.matched, true);
    assert.equal(calls[1].searchParams.get('id'), '740000005');
    assert.equal((await worker.fetch(req('/departures?lat=999&lon=1'), { TRAFIKLAB_KEY: 'k' })).status, 400);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('stops on the map: data, filter and clusters (F-025)', () => {
  const { stations, lines } = readTransit(
    { v: 1, s: [['a', 'Centralstationen', 59.858, 17.647, [0, 1]], ['b', 'Stora torget', 59.8586, 17.6389, [0]], ['c', 'Gamla Uppsala', 59.898, 17.632, [2]]] },
    { v: 1, l: [['3', 700, '3'], ['40', 101, '../x'], ['5', 900]] },
  );
  assert.deepEqual(lines.map((l) => l.kind), ['bus', 'train', 'tram']);
  assert.deepEqual(lines.map((l) => l.file), ['3', '', ''], 'a route file name, nothing odd');
  assert.equal(kindOfRouteType(1501), 'taxi');
  assert.equal(filterStations(stations, new Set()).length, 3, 'no choice: all');
  assert.deepEqual(filterStations(stations, new Set([1])).map((s) => s.id), ['a']);
  assert.deepEqual(filterStations(stations, new Set([0, 2])).map((s) => s.id), ['a', 'b', 'c']);
  // Screen positions: a and b 10 px apart, c far away → two groups with a cell of 50 px.
  const pos = { a: { x: 100, y: 100 }, b: { x: 110, y: 104 }, c: { x: 300, y: 20 } };
  const groups = cluster(stations, (s) => pos[s.id], 50);
  assert.deepEqual(groups.map((g) => g.items.length).sort(), [1, 2]);
});

test('worker: earlier trips and change limit (F-036, F-037)', async () => {
  const realFetch = globalThis.fetch;
  let called;
  globalThis.fetch = async (url) => { called = new URL(url); return new Response('{"Trip":[]}', { status: 200 }); };
  try {
    await worker.fetch(req(`/trip?${q}&numB=1&maxChange=0`), { TRAFIKLAB_KEY: 'k' });
    assert.equal(called.searchParams.get('numB'), '1');
    assert.equal(called.searchParams.get('numF'), '5');
    assert.equal(called.searchParams.get('maxChange'), '0');
    assert.equal((await worker.fetch(req(`/trip?${q}&numB=9`), { TRAFIKLAB_KEY: 'k' })).status, 400);
    assert.equal((await worker.fetch(req(`/trip?${q}&maxChange=x`), { TRAFIKLAB_KEY: 'k' })).status, 400);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('line routes: decode and ride along the street (F-032, F-018)', () => {
  // A route north along 17.60 then east along 59.81: an L shape, about 1.1 km + 1.1 km.
  const flat = [5980000, 1760000, 1000, 0, 0, 2000];
  const [dir0] = decodeShapes({ v: 1, line: '7', d: [{ dir: 0, p: flat }, { dir: 1, p: ['x'] }] });
  assert.deepEqual(dir0.pts, [{ lat: 59.8, lon: 17.6 }, { lat: 59.81, lon: 17.6 }, { lat: 59.81, lon: 17.62 }]);
  assert.equal(decodeShapes({ d: [{ dir: 1, p: ['x', 1] }] }).length, 0, 'bad numbers: left out');
  // Stops a little off the street; the ride follows the corner instead of cutting it.
  const stops = [{ lat: 59.802, lon: 17.6003 }, { lat: 59.81, lon: 17.61 }, { lat: 59.8102, lon: 17.618 }];
  const pts = sliceShape(dir0.pts, stops);
  assert.ok(pts.some((p) => p.lat === 59.81 && p.lon === 17.6), 'passes the corner');
  assert.ok(Math.abs(pts[0].lat - 59.802) < 1e-6 && pts[0].lon === 17.6);
  // The wrong way along the shape, or a stop far from it: no route.
  assert.equal(sliceShape(dir0.pts, [...stops].reverse()), null);
  assert.equal(sliceShape(dir0.pts, [stops[0], { lat: 59.9, lon: 17.7 }]), null);
  // rideAlong picks the shape that fits.
  const back = { dir: 1, pts: [...dir0.pts].reverse() };
  assert.ok(rideAlong([dir0, back], [...stops].reverse()));
  assert.equal(rideAlong([], stops), null);
  // B-048: a stop off every shape (a route variant): along the shape where it fits, a straight
  // line to and from that stop; with no stretch fitting at all, nothing.
  const off = { lat: (stops[0].lat + stops.at(-1).lat) / 2 + 0.01, lon: (stops[0].lon + stops.at(-1).lon) / 2 };
  const pieces = rideAlong([dir0], [stops[0], stops[1], off, stops[2]]);
  assert.ok(pieces && pieces.some((p) => p.lat === off.lat && p.lon === off.lon), 'goes to the stop the shape misses');
  assert.ok(pieces.some((p) => p.lat === 59.81 && p.lon === 17.6), 'along the shape before it (the corner)');
  assert.equal(ridePieces([dir0], [{ lat: 59.9, lon: 17.7 }, { lat: 59.95, lon: 17.75 }]), null);
});

// A tiny protobuf writer for test feeds.
const pbVar = (n) => { const out = []; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 0x80; out.push(b); } while (n); return out; };
const pbLen = (no, bytes) => [...pbVar(no * 8 + 2), ...pbVar(bytes.length), ...bytes];
const pbStr = (no, s) => pbLen(no, [...new TextEncoder().encode(s)]);
const pbF32 = (no, x) => { const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, x, true); return [...pbVar(no * 8 + 5), ...b]; };
const pbInt = (no, n) => [...pbVar(no * 8), ...pbVar(n)];

test('worker: live bus positions from GTFS Realtime (F-020)', async () => {
  const vehicle = (trip, lat, lon, bearing) => pbLen(2, [...pbStr(1, 'e'), ...pbLen(4, [
    ...(trip ? pbLen(1, [...pbStr(1, trip), ...pbInt(6, 1)]) : []),
    ...pbLen(2, [...pbF32(1, lat), ...pbF32(2, lon), ...(bearing == null ? [] : pbF32(3, bearing)), ...pbF32(5, 7.5)]),
    ...pbInt(5, 1765290000),
    ...pbLen(8, pbStr(1, 'bus 1')),
  ])]);
  const feed = new Uint8Array([
    ...pbLen(1, [...pbStr(1, '2.0'), ...pbInt(3, 1765290005)]),
    ...vehicle('33010000222680209', 59.8586, 17.6389, 90),
    ...vehicle('', 59.9, 17.7, null), // no trip: left out
    ...vehicle('33010000222680210', 59.81, 17.62, null),
  ]);
  const { time, vehicles } = readVehicles(feed);
  assert.equal(time, 1765290005);
  assert.deepEqual(vehicles, [['33010000222680209', 59.8586, 17.6389, 90, 1765290000], ['33010000222680210', 59.81, 17.62, null, 1765290000]]);
  assert.throws(() => readVehicles(new Uint8Array([0x12, 0x09, 0x01])), 'cut off');

  const realFetch = globalThis.fetch;
  let calls = 0;
  let asked;
  globalThis.fetch = async (url) => { calls++; asked = new URL(url); return new Response(feed, { status: 200 }); };
  try {
    assert.equal((await worker.fetch(req('/vehicles?op=sl'), { TRAFIKLAB_GTFS_RT_KEY: 'k' })).status, 400);
    assert.equal((await worker.fetch(req('/vehicles?op=ul'), {})).status, 500);
    const res = await worker.fetch(req('/vehicles?op=ul'), { TRAFIKLAB_GTFS_RT_KEY: 'k' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).vehicles.length, 2);
    assert.equal(asked.pathname, '/gtfs-rt/ul/VehiclePositions.pb');
    await worker.fetch(req('/vehicles?op=ul'), { TRAFIKLAB_GTFS_RT_KEY: 'k' });
    assert.equal(calls, 1, 'held for a while: one call to Trafiklab');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('live buses: the line in the ride direction near the ride (F-020)', () => {
  const ids = readTripIds({ v: 1, t: [['a', 'b'], ['c', 5]] });
  assert.deepEqual([...ids[1]], ['c'], 'only text ids');
  const stops = [{ lat: 59.85, lon: 17.636 }, { lat: 59.82, lon: 17.624 }];
  const t = 1765290000;
  const vs = [['a', 59.86, 17.64, 180, t - 10], ['b', 59.86, 17.64, null, t - 600], ['c', 59.86, 17.64, 0, t], ['a', 60.5, 17.64, 0, t]];
  assert.deepEqual(busesFor(vs, ids[0], stops, t), [{ trip: 'a', lat: 59.86, lon: 17.64, bearing: 180 }],
    'old position, other direction and far away left out');
  const back = { dir: 1, pts: [{ lat: 59.81, lon: 17.62 }, { lat: 59.86, lon: 17.64 }] };
  const fwd = { dir: 0, pts: [...back.pts].reverse() };
  assert.equal(rideMatch([back, fwd], stops).dir, 0);
});

test('worker: the transport map key (F-019)', async () => {
  assert.equal((await worker.fetch(req('/mapkey'), {})).status, 500, 'not set up');
  assert.equal((await worker.fetch(req('/mapkey'), { THUNDERFOREST_KEY: 'bad key!' })).status, 500);
  const res = await worker.fetch(req('/mapkey'), { THUNDERFOREST_KEY: 'abcdef0123456789abcdef0123456789' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { thunderforest: 'abcdef0123456789abcdef0123456789' });
});

test('change information: same platform, other platform, walk (F-056)', () => {
  const d = (h, m) => new Date(2026, 11, 8, h, m);
  const ride = (a, b, from, to) => ({ type: 'ride', start: a, end: b, from, to });
  const S = (id, name, track) => ({ id, name, track });
  const one = (parts) => changeInfo(parts)[0];
  const r1 = ride(d(14, 5), d(14, 12), S('1', 'A', ''), S('2', 'Uppsala C', 'B'));
  assert.equal(one([r1, ride(d(14, 20), d(14, 30), S('2', 'Uppsala C', 'B'), S('3', 'D', ''))]).text, 'Stanna kvar vid läge B · 8 min att byta');
  assert.match(one([r1, ride(d(14, 20), d(14, 30), S('2', 'Uppsala C', 'D'), S('3', 'D', ''))]).short, /^byte: läge B → D, \d+ min$/, 'with the minutes (B-032)');
  assert.equal(one([r1, ride(d(14, 20), d(14, 30), S('2', 'Uppsala C', ''), S('3', 'D', ''))]).text, 'Byt på samma hållplats · 8 min att byta');
  const w = one([r1, { type: 'walk', start: d(14, 12), end: d(14, 15), meters: 180 }, ride(d(14, 20), d(14, 30), S('5', 'Centralstationen', 'C'), S('3', 'D', ''))]);
  assert.equal(w.kind, 'walk');
  assert.equal(w.text, 'Gå 180 m till Centralstationen, läge C (ca 3 min) · 5 min över');
  assert.equal(changeInfo([r1]).length, 0, 'one ride: no change');
});

test('change information: unknown walk and a change that is missed (F-056)', () => {
  const d = (h, m) => new Date(2026, 11, 8, h, m);
  const ride = (a, b, from, to) => ({ type: 'ride', start: a, end: b, from, to });
  const A = { id: '1', name: 'A', track: '', lat: 59.8586, lon: 17.6389 };
  const C = { id: '2', name: 'Uppsala C (buss)', track: '', lat: 59.8586, lon: 17.6389 };
  const T = { id: '9', name: 'Uppsala C (tåg)', track: '3', lat: 59.8586, lon: 17.6429 };
  const c = changeInfo([ride(d(14, 5), d(14, 12), A, C), ride(d(14, 20), d(14, 30), T, A)])[0];
  assert.equal(c.kind, 'walk');
  assert.ok(c.meters > 200 && c.meters < 400, `distance from the stops (${c.meters} m)`);
  const late = changeInfo([ride(d(14, 5), d(14, 22), A, C), ride(d(14, 20), d(14, 30), C, A)])[0];
  assert.ok(late.risky);
  assert.match(late.text, /hinns inte/);
});

test('worker: less walking (F-064)', async () => {
  const realFetch = globalThis.fetch;
  let called;
  globalThis.fetch = async (url) => { called = new URL(url); return new Response('{"Trip":[]}', { status: 200 }); };
  try {
    await worker.fetch(req(`/trip?${q}&walk=short`), { TRAFIKLAB_KEY: 'k' });
    assert.equal(called.searchParams.get('originWalk'), '1,0,600,100');
    assert.equal(called.searchParams.get('destWalk'), '1,0,600,100');
    assert.equal((await worker.fetch(req(`/trip?${q}&walk=long`), { TRAFIKLAB_KEY: 'k' })).status, 400);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('platforms from the timetable (F-069)', () => {
  // As built for line 11 at Slottsbacken: A towards Trädgårdsgatan, B towards Gottsunda.
  const pl = readPlatforms({ v: 1, line: '11', s: {
    S65: [['A', ['S64'], ['S66'], ['Boländerna', 'Centralstationen', 'Fyrislund']], ['B', ['S66'], ['S64'], ['Rosendal Vårdsätra Gottsunda']]],
    S99: [['C', [], [], [], 1]],
    S50: [['A', ['N1'], ['P1'], ['Gottsunda']]], // the other way had no platform to trust
    S70: [['A', [], [], ['Stenhagens centrum']], ['B', [], [], ['Gränbystaden']]],
    bad: 'x',
  } });
  assert.equal(pl.has('bad'), false);
  const rows = pl.get('S65');
  assert.equal(platformAt(rows, { next: 'S66' }), 'B');
  assert.equal(platformAt(rows, { prev: 'S66' }), 'A');
  assert.equal(platformAt(rows, { head: 'Uppsala Gottsunda torg (Uppsala kn)' }), 'B', 'by the sign');
  assert.equal(platformAt(rows, { next: 'nowhere', head: 'Uppsala Gottsunda torg' }), '', 'a known next station that names no platform decides');
  assert.equal(platformAt(pl.get('S50'), { next: 'OTHER', head: 'Uppsala Stenhagen' }), '', 'no guess for the other way');
  assert.equal(platformAt(pl.get('S50'), {}), '', 'a single row is not "the only platform" unless built so');
  assert.equal(platformAt(pl.get('S70'), { head: 'Uppsala Gränby centrum' }), '', '"centrum" alone is no match');
  // B-023: the board by the end stop (Kungsgärdets vårdcentral, line 6); F-071: positions.
  const k = readPlatforms({ s: { K: [['A', ['n'], ['p'], ['Södra Årsta Slavsta'], 0, [59.8559, 17.6207], ['Södra Slavstavägen']],
    ['B', ['p'], ['n'], ['Flogsta Centrum'], 0, [59.8561, 17.621], ['Säves väg']]] } }).get('K');
  assert.equal(platformAt(k, { dir: 'Uppsala Södra Slavstavägen' }), 'A');
  assert.equal(platformAt(k, { dir: 'Säves väg (Uppsala) (Uppsala kn)' }), 'B');
  assert.equal(platformAt(k, { dir: 'Uppsala Stenhagen' }), '');
  assert.deepEqual(platformPos(k, 'B'), { lat: 59.8561, lon: 17.621 });
  assert.equal(platformPos(rows, 'A'), null, 'old files without positions');
  assert.equal(platformAt(rows, { head: 'Uppsala Centralstationen' }), 'A');
  assert.equal(platformAt(rows, { head: 'Uppsala Stenhagen' }), '', 'no match: nothing rather than a guess');
  assert.equal(platformAt(rows, {}), '', 'two platforms and nothing to tell them apart');
  assert.equal(platformAt(pl.get('S99'), {}), 'C', 'the only platform');
  assert.equal(platformAt(undefined, { next: 'S66' }), '');
  const stations = [
    { id: 'S65', lat: 59.855349, lon: 17.631721, lines: [3] },
    { id: 'S64', lat: 59.857053, lon: 17.63567, lines: [3, 4] },
    { id: 'X', lat: 59.85536, lon: 17.63173, lines: [9] },
  ];
  assert.equal(stationAt(stations, { lat: 59.855349, lon: 17.631721 }, 3)?.id, 'S65');
  assert.equal(stationAt(stations, { lat: 59.855349, lon: 17.631721 }, 4), null, 'only stations the line stops at');
  assert.equal(stationAt(stations, { lat: 59.9, lon: 17.7 }, 3), null);
});

test('shared trips and riding together (F-072, F-073)', () => {
  const ride = (l, n, t, at, k) => ({ l, n, op: 'UL', d: '2026-12-11', t, at, f: { n: 'Trädgårdsgatan (Uppsala)', a: 59.85705, o: 17.63567, t: 'B' }, e: { n: 'Lyssnavägen (Uppsala)', a: 59.78666, o: 17.63436 }, dir: 'Uppsala Gottsunda torg', k });
  const s = { v: 1, r: [ride('Buss 11', '11', '16:51', '17:18', 1)] };
  assert.ok(validShared(s));
  const code = encodeShare(s);
  assert.match(code, /^[A-Za-z0-9_-]+$/, 'safe in a link');
  assert.deepEqual(decodeShare(code), s, 'å, ä, ö survive');
  assert.equal(decodeShare(code.slice(0, 20)), null, 'cut off');
  assert.equal(decodeShare('!!'), null);
  assert.equal(validShared({ v: 1, r: [{ ...s.r[0], t: '25:00' }] }), false);
  assert.equal(validShared({ v: 1, r: [{ ...s.r[0], f: { n: 'x', a: 200, o: 1 } }] }), false);
  assert.equal(validShared({ ...s, to: { n: 'Hem', a: 59.8, o: 17.6 } }), true);
  // Runs of locked rides that follow each other.
  assert.deepEqual(blocksOf([{ k: 1 }, { k: 1 }, { k: 0 }, { k: 1 }]), [[0, 1], [3]]);
  assert.deepEqual(blocksOf([{ k: 0 }]), []);
  // ResRobot-shaped legs: the shared bus found by line and planned time, else the next one.
  const leg = (type, name, num, dep, arr, extra = {}) => ({ type, name, Product: [{ name, num, catCode: '7', operator: 'UL' }],
    Origin: { name: 'A', date: '2026-12-11', time: `${dep}:00`, lat: 59.85, lon: 17.63 }, Destination: { name: 'B', date: '2026-12-11', time: `${arr}:00`, lat: 59.78, lon: 17.63 }, ...extra });
  const walk = (dep, arr, dist) => ({ ...leg('WALK', 'Promenad', '', dep, arr), dist });
  const trips = [
    { legs: [walk('16:40', '16:45', 300), leg('JNY', 'Länstrafik - Buss 11', '11', '16:51', '17:18')] },
    { legs: [walk('16:55', '17:00', 300), leg('JNY', 'Länstrafik - Buss 11', '11', '17:06', '17:33')] },
  ];
  const exact = matchBlock(trips, [s.r[0]], { exact: true });
  assert.equal(exact.legs.length, 1, 'only the shared ride, not the walk to it');
  assert.equal(exact.legs[0].Origin.time, '16:51:00');
  const late = new Date('2026-12-11T16:55:00+01:00').getTime();
  assert.equal(matchBlock(trips, [s.r[0]], { exact: true, earliest: late }), null, 'gone: not the same bus');
  assert.equal(matchBlock(trips, [s.r[0]], { exact: false, earliest: late }).legs[0].Origin.time, '17:06:00', 'the next on the line (Q51)');
  assert.equal(matchBlock(trips, [{ ...s.r[0], l: 'Buss 12' }]), null);
  // To the shared stop in time; on from it.
  const by = new Date('2026-12-11T17:20:00+01:00').getTime();
  assert.equal(pickArriveBy(trips, by).legs[1].Origin.time, '16:51:00', 'the last that arrives in time');
  assert.equal(pickArriveBy(trips, by, late), null, 'none leaves after you can and arrives in time');
  assert.equal(pickFirstAfter(trips, late).legs[1].Origin.time, '17:06:00');
  assert.equal(trimWalks({ legs: [walk('16:40', '16:41', 50), trips[0].legs[1]] }, { start: true }).length, 1, 'a short walk to the stop dropped');
  assert.equal(trimWalks(trips[0], { start: true }).length, 2, 'a real walk stays');
  // Review fixes: a ride on its own date (not moved to today); arrival past midnight.
  const [d0, a0] = sharedTimes({ d: '2026-12-10', t: '23:50', at: '00:10' });
  assert.equal(new Date(d0).toISOString(), '2026-12-10T22:50:00.000Z');
  assert.equal(a0 - d0, 20 * 60000);
  // Realtime past midnight without a date of its own.
  assert.equal(legDep({ Origin: { date: '2026-12-10', time: '23:58:00', rtTime: '00:03:00' } }).toISOString(), '2026-12-10T23:03:00.000Z');
  // A bus running early is shared with the timetable's time.
  const early = shareFromTrip({ parts: [{ type: 'ride', start: new Date('2026-12-11T15:50:00Z'), planned: new Date('2026-12-11T15:51:00Z'), end: new Date('2026-12-11T16:18:00Z'), late: 0,
    vehicle: { label: 'Buss 11', line: '11' }, from: { name: 'A', lat: 59.8, lon: 17.6 }, to: { name: 'B', lat: 59.7, lon: 17.6 } }] },
  { locked: new Set([0]), dateOf: () => '2026-12-11', hmOf: (ms) => new Date(ms).toISOString().slice(11, 16) });
  assert.equal(early.r[0].t, '15:51');
  // The shared bus itself from further back on its route.
  const upTrip = { legs: [walk('16:30', '16:35', 200), { ...leg('JNY', 'Länstrafik - Buss 11', '11', '16:44', '17:18'),
    Stops: { Stop: [{ name: 'Råby (Uppsala)', depTime: '16:44:00' }, { name: 'Trädgårdsgatan (Uppsala) (Uppsala kn)', depTime: '16:51:00', depDate: '2026-12-11' }] } }] };
  assert.equal(sameVehicleFrom([upTrip], s.r[0]).length, 2, 'walk and the same bus');
  assert.equal(sameVehicleFrom([upTrip], { ...s.r[0], t: '17:06' }), null, 'another departure');
  // F-091: the same vehicle is known by its stops and times, wherever you board or get off.
  const shared = { ...leg('JNY', 'Länstrafik - Buss 11', '11', '16:51', '17:18'), Origin: { name: 'Trädgårdsgatan (Uppsala) (Uppsala kn)', date: '2026-12-11', time: '16:51:00' },
    Stops: { Stop: [{ name: 'Trädgårdsgatan (Uppsala)', depTime: '16:51:00', depDate: '2026-12-11' }, { name: 'Centralstationen', depTime: '16:56:00', depDate: '2026-12-11' }] } };
  const ref = rideStops(shared);
  assert.deepEqual(ref.map((x) => x.n).slice(0, 3), ['Trädgårdsgatan (Uppsala)', 'Trädgårdsgatan (Uppsala)', 'Centralstationen']);
  const later = { ...leg('JNY', 'Länstrafik - Buss 11', '11', '16:56', '17:10'), Origin: { name: 'Centralstationen', date: '2026-12-11', time: '16:56:00' } };
  assert.equal(sameRide(later, 'Buss 11', ref), true, 'boarding later on the same bus');
  assert.equal(sameRide({ ...later, Origin: { ...later.Origin, time: '17:11:00' } }, 'Buss 11', ref), false, 'the next bus on the line');
  assert.equal(sameRide(later, 'Buss 12', ref), false, 'another line');
  assert.equal(sameRide({ ...later, direction: 'Gottsunda' }, 'Buss 11', ref, 'Gottsunda'), true);
  assert.equal(sameRide({ ...later, direction: 'Fyrislund (Uppsala kn)' }, 'Buss 11', ref, 'Gottsunda'), false, 'the same line the other way');
  const hit = withSameRide([trips[1], { legs: [walk('16:50', '16:55', 400), later, walk('17:10', '17:15', 300)] }], 'Buss 11', ref);
  assert.equal(hit.before.length, 1);
  assert.equal(hit.ride, later);
  assert.equal(hit.after.length, 1, 'the walk on to your own destination');
  assert.equal(withSameRide([{ legs: [walk('16:50', '16:55', 400), later] }], 'Buss 11', ref, { from: new Date('2026-12-11T17:00:00+01:00').getTime() }), null, 'leaves before you can');
  // B-051: of two ways to the same bus, the one that leaves latest (the least waiting).
  const byNine = { legs: [walk('16:20', '16:25', 200), leg('JNY', 'Länstrafik - Buss 9', '9', '16:26', '16:32'), walk('16:32', '16:35', 100), later] };
  const direct = { legs: [walk('16:50', '16:55', 400), later] };
  assert.equal(withSameRide([byNine, direct], 'Buss 11', ref).trip, direct);
  assert.equal(withSameRide([direct, byNine], 'Buss 11', ref).trip, direct);
});
