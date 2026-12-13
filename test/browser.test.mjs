// Opens the app in Chromium on a phone-sized screen with a simulated GPS position and a
// mocked Worker, then taps the map, opens a trip and checks errors. Screenshots go to
// test/out/ (not committed).
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import assert from 'node:assert/strict';

// Uses the project's playwright if installed, otherwise a globally installed one.
const { chromium } = createRequire(import.meta.url)('playwright');

const root = new URL('..', import.meta.url).pathname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  try {
    const body = await readFile(join(root, path));
    res.writeHead(200, { 'Content-Type': types[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
}).listen(0);
const base = `http://localhost:${server.address().port}`;
const WORKER = 'https://vilse-test.example.workers.dev';
const fixture = await readFile(new URL('./fixture-trip.json', import.meta.url), 'utf8');
await mkdir(new URL('./out/', import.meta.url), { recursive: true });

const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;
const browser = await chromium.launch({ proxy });
const errors = [];
let workerMode = 'ok';
let searchFails = false;
let paging = false;

async function newPage() {
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    geolocation: { latitude: 59.858, longitude: 17.639, accuracy: 8 }, permissions: ['geolocation'], locale: 'sv-SE',
    timezoneId: 'Europe/Stockholm',
  });
  const page = await context.newPage();
  await page.addInitScript(() => { window.__vilseNoRefresh = true; window.__vilseNoTips = !window.__vilseTips; window.__vilseNoCompass = true; }); // the clock jumps in these tests; tips tested on their own
  // The sample trips leave at 14:05 on 8 Dec 2026: start the page's clock before that.
  await page.clock.install({ time: new Date('2026-12-08T13:55:00+01:00') });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/tile\.openstreetmap|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.route('**/js/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: `export const WORKER_URL = '${WORKER}';` }));
  await page.route(`${WORKER}/search**`, (r) => (searchFails ? r.abort('internetdisconnected') : r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify({ results: [
      { name: 'Stora torget, Borås', lat: 57.72, lon: 12.94, kind: 'address' },
      { name: 'Uppsala Stora torget', lat: 59.8736, lon: 17.6386, kind: 'stop' },
    ] }) })));
  await page.route(`${WORKER}/departures**`, (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify({ departures: [
      { date: '2026-12-08', time: '14:05:00', rtDate: '2026-12-08', rtTime: '14:07:00', line: '3', catCode: '7', operator: 'UL', name: 'Länstrafik buss 3', direction: 'Gottsunda', track: 'B', stop: 'Stora torget' },
      { date: '2026-12-08', time: '14:09:00', rtDate: '', rtTime: '', line: '40', catCode: '4', operator: 'UL', name: 'Länstrafik tåg 40', direction: 'Tierp', track: '', stop: 'Stora torget' },
      { date: '2026-12-08', time: '14:20:00', rtDate: '', rtTime: '', line: '3', catCode: '7', operator: 'UL', name: 'Länstrafik buss 3', direction: 'Gottsunda', track: 'B', stop: 'Stora torget' },
    ] }) }));
  await page.route(`${WORKER}/trip**`, (r) => {
    if (workerMode === 'network') return r.abort('internetdisconnected');
    if (workerMode === 'none') return r.fulfill({ status: 400, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"errorCode":"SVC_NO_RESULT","errorText":"No trips found"}' });
    if (paging) {
      // F-029: each page shifts the sample trips by one hour and points to the next page.
      const n = Number(new URL(r.request().url()).searchParams.get('context') || '0');
      const body = fixture.replace(/"(\d\d):(\d\d):00"/g, (m, h, mm) => `"${String((Number(h) + n) % 24).padStart(2, '0')}:${mm}:00"`);
      return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({ ...JSON.parse(body), scrF: String(n + 1) }) });
    }
    return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: fixture });
  });
  // Map tiles are not needed for the checks.
  if (!process.env.REAL_TILES) await page.route('https://tile.openstreetmap.org/**', (r) => r.fulfill({ status: 204 }));
  return page;
}

// F-086: the trip has no "Avgångar härifrån" any more; boards are opened from the map, "Nära
// dig" or the search. The board tests put the same kind of stop button in the panel instead.
async function openBoardFrom(page, { id = '740000005', name = 'Stora torget', lat = 59.8586, lon = 17.6389 } = {}) {
  await page.evaluate((st) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'test-board';
    Object.assign(b.dataset, { boardId: st.id, boardName: st.name, boardLat: String(st.lat), boardLon: String(st.lon) });
    (document.querySelector('.trip-body') || document.querySelector('#content')).append(b);
  }, { id, name, lat, lon });
  await page.locator('.test-board').click();
}

async function start(page) {
  await page.goto(base);
  const startBtn = page.locator('.gk-btn--primary');
  if (await startBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
    await page.screenshot({ path: new URL('./out/1-intro.png', import.meta.url).pathname });
    await startBtn.click();
  }
  await page.waitForFunction(() => !!document.querySelector('.leaflet-interactive, path.leaflet-interactive') || document.querySelectorAll('.leaflet-overlay-pane path, .leaflet-me-pane path').length >= 2, null, { timeout: 15000 }); // the accuracy circle and the dot (B-020: its own pane)
}

try {
  const page = await newPage();
  await start(page);
  assert.equal(await page.locator('#hint p').textContent(), 'Eller tryck på kartan där du vill åka.');
  assert.ok(await page.locator('#locate').isVisible(), 'locate button visible after fix');
  await page.screenshot({ path: new URL('./out/2-map.png', import.meta.url).pathname });
  // D-034: times under the bar is a setting now (F-055).
  await page.locator('[data-action="settings"]').click();
  await page.locator('input[name="show-times"]').check();
  assert.equal(await page.evaluate(() => localStorage.getItem('vilse.times')), '1');
  // B-041: the settings opened tall (a form view); back on the start view the map is back.
  await page.locator('[data-action="restore"]').first().click();
  await page.waitForFunction(() => !document.documentElement.classList.contains('sheet-moving') && document.querySelector('#panel').getBoundingClientRect().top > 500, null, { timeout: 3000 });

  // Tap the map somewhere away from the position.
  const box = await page.locator('#map').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + 80);
  await page.locator('.trip').first().waitFor({ timeout: 10000 });
  assert.equal(await page.locator('.trip').count(), 2);
  assert.ok(await page.locator('.dest-pin').isVisible());
  const first = await page.locator('.trip').first().innerText();
  // F-042: by default the vehicles' own times (Buss 3 14:05 → Tåg 40 14:30).
  assert.match(first, /14:05 – 14:30/);
  assert.match(first, /25\smin/);
  assert.match(first, /1 byte/);
  assert.match(first, /Buss\s*3/);
  // F-080 (Q58): the other trips folded: times, lines, when to leave; "Visa detaljer" unfolds all.
  assert.equal(await page.locator('.trip').nth(1).evaluate((b) => b.classList.contains('trip--folded')), true);
  assert.doesNotMatch(await page.locator('.trip').nth(1).innerText(), /inga byten/);
  // F-093 (Q66): the choices row holds the time and "Val", with no sideways scrolling; "Val"
  // opens the other choices, which wrap.
  assert.equal(await page.locator('.toolbar > *').count(), 2);
  // F-094: smaller choices: 34 px to the eye, still 44 px to tap.
  {
    const r = await page.locator('.toolbar .cp').first().boundingBox();
    assert.ok(r.height <= 36, `small chip (${r.height})`);
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.cp') != null, { x: r.x + r.width / 2, y: r.y - 4 });
    assert.ok(hit, 'a tap just above the chip still hits it');
  }
  assert.ok(await page.locator('.toolbar').evaluate((t) => t.scrollWidth <= t.clientWidth), 'the row fits');
  assert.equal(await page.locator('#list-opts').isHidden(), true);
  await page.locator('[data-action="list-opts"]').click();
  assert.equal(await page.locator('[data-action="list-opts"]').getAttribute('aria-expanded'), 'true');
  assert.ok(await page.evaluate(() => document.querySelector('#list-opts').getAnimations().length > 0), 'opens softly (F-097)');
  assert.ok(await page.locator('#list-opts').evaluate((o) => o.scrollWidth <= o.clientWidth), 'the choices wrap');
  await page.screenshot({ path: new URL('./out/3d-val.png', import.meta.url).pathname });
  await page.locator('[data-action="list-details"]').click();
  assert.match(await page.locator('[data-action="list-opts"]').innerText(), /Val \(1\)/, 'the number of choices changed');
  assert.match(await page.locator('.trip').nth(1).innerText(), /inga byten/);
  assert.equal(await page.evaluate(() => localStorage.getItem('vilse.details')), '1');
  await page.locator('[data-action="list-details"]').click();
  assert.equal(await page.locator('.trip--folded').count(), 1);
  // D-016: a timeline bar per trip; the bus part carries its line number.
  assert.equal(await page.locator('.trip').first().locator('.tl').count(), 3, 'ride, wait, ride');
  // F-038: an icon in the ride part, the number is in the badge above.
  assert.equal(await page.locator('.trip').first().locator('.tl--ride .mode-icon').count(), 2);
  await page.screenshot({ path: new URL('./out/3-list.png', import.meta.url).pathname });
  // WEB.md 8: the list at computer width too.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: new URL('./out/3w-list-wide.png', import.meta.url).pathname });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scrolling at computer width');
  // F-099: a side panel on the left with the map beside it.
  {
    const r = await page.evaluate(() => { const p = document.querySelector('#panel').getBoundingClientRect(); const m = document.querySelector('#map').getBoundingClientRect(); return { left: p.left, width: p.width, top: p.top, mapW: m.width }; });
    assert.ok(r.left >= 8 && r.width <= 440 && r.top <= 24 && r.mapW >= 1200, `side panel ${JSON.stringify(r)}`);
  }
  await page.setViewportSize({ width: 412, height: 915 });
  await page.waitForTimeout(400);
  // F-042: "Räkna med gångtid" shows door to door, and is kept on the phone.
  await page.locator('[data-action="walk"]').click();
  assert.match(await page.locator('.trip').first().innerText(), /14:01 – 14:38[\s\S]*37\smin/);
  assert.equal(await page.evaluate(() => localStorage.getItem('vilse.walk')), '1');
  await page.locator('[data-action="walk"]').click();
  assert.match(await page.locator('.trip').first().innerText(), /14:05 – 14:30/);
  // D-034: when each ride leaves and arrives, under the bar.
  assert.deepEqual((await page.locator('.trip').first().locator('.ticks span').allInnerTexts()), ['14:05', '14:12', '14:20', '14:30']);
  // F-055: the parts in order, and when to leave.
  assert.match(first, /Gå 14:01, om 6\smin/);
  // Where to board: the platform on the card and on the map.
  assert.match(first, /från läge B/);
  await page.screenshot({ path: new URL('./out/3b-times.png', import.meta.url).pathname });
  // F-037/F-058: the recommended trip is chosen among the next trips (the 23:50 one is
  // too far off) and comes first.
  assert.equal(await page.locator('.trip').nth(0).locator('.flag', { hasText: 'Rekommenderad' }).count(), 1);
  assert.equal(await page.locator('.flag', { hasText: 'Rekommenderad' }).count(), 1);
  let tripUrl37 = '';
  const watch37 = (r) => { if (r.url().startsWith(`${WORKER}/trip`)) tripUrl37 = r.url(); };
  page.on('request', watch37);
  await page.locator('select[name="changes"]').selectOption('0');
  await page.locator('.trip').first().waitFor();
  assert.match(tripUrl37, /maxChange=0/);
  assert.equal(await page.locator('select[name="changes"]').inputValue(), '0');
  await page.locator('select[name="changes"]').selectOption('');
  await page.locator('.trip').first().waitFor();
  // F-064: "Mindre gång" asks for at most 600 m of walking, and is kept on the phone.
  await page.locator('[data-action="short-walk"]').click();
  await page.locator('.trip').first().waitFor();
  assert.match(tripUrl37, /walk=short/);
  assert.equal(await page.evaluate(() => localStorage.getItem('vilse.shortwalk')), '1');
  await page.locator('[data-action="short-walk"]').click();
  await page.locator('.trip').first().waitFor();
  assert.doesNotMatch(tripUrl37, /walk=short/);
  await page.locator('.trip').first().waitFor();
  // F-092 (Q65): longer changes: off until chosen, then 5 minutes extra, 10 when picked; kept.
  assert.doesNotMatch(tripUrl37, /minChangeTime/);
  await page.locator('[data-action="chg-extra"]').click();
  await page.locator('.trip').first().waitFor();
  assert.match(tripUrl37, /minChangeTime=5/);
  await page.locator('select[name="chg-min"]').selectOption('10');
  await page.locator('.trip').first().waitFor();
  assert.match(tripUrl37, /minChangeTime=10/);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('vilse.chgextra'))), { on: true, min: 10 });
  await page.locator('[data-action="chg-extra"]').click();
  await page.locator('.trip').first().waitFor();
  assert.doesNotMatch(tripUrl37, /minChangeTime/);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('vilse.chgextra'))), { on: false, min: 10 }, 'the minutes kept for next time');
  page.off('request', watch37);

  await page.locator('.trip').first().click();
  await page.locator('.it').waitFor();
  // F-055: one line from top to bottom; F-056: the change says where.
  assert.deepEqual(await page.locator('.it-n').allInnerTexts(), ['Din position', 'Stora torget, läge B', 'Uppsala Centralstation', 'Uppsala Centralstation', 'Gamla Uppsala station', 'Framme']);
  assert.equal(await page.locator('.chg').innerText(), 'Byt på samma hållplats\n8\u00a0min att byta');
  assert.match(await page.locator('.start-leave').innerText(), /Gå 14:01,\s+om 6\smin/);
  // F-067: a ride opens to the stops it passes, with their times.
  const pass = page.locator('.pass').first();
  assert.match(await pass.locator('summary').innerText(), /^7\smin, \d+ hållplats/);
  await pass.locator('summary').click();
  assert.ok((await pass.locator('.pass-list li').count()) >= 1);
  assert.match(await pass.locator('.pass-list li').first().innerText(), /Kungsgatan/);
  // D-016: line names and the transfer time on the map.
  assert.deepEqual(await page.locator('.map-tag').allInnerTexts(), ['3', '40', 'Läge B', 'Byte 8\u00a0min']);
  assert.equal(await page.locator('.map-tag .mode-icon').count(), 2);
  // F-017: the trip has a UL bus, so the ticket button shows.
  assert.equal(await page.locator('.btn--ticket').innerText(), 'Köp biljett i UL-appen');
  assert.match(await page.locator('.btn--ticket').getAttribute('href'), /^intent:#Intent;.*package=se\.ul\.app;S\.browser_fallback_url=https%3A%2F%2Fplay\.google\.com/);
  // B-021: each row's line runs from its dot's centre to the next row's dot centre.
  const gaps = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.it-row')];
    const centre = (row) => { const d = row.querySelector('.it-d').getBoundingClientRect(); return d.top + d.height / 2; };
    return rows.slice(0, -1).map((row, k) => {
      const r = row.querySelector('.it-r');
      const cs = getComputedStyle(r, '::before');
      const box = r.getBoundingClientRect();
      return [Math.round(box.top + parseFloat(cs.top) - centre(row)), Math.round(box.bottom - parseFloat(cs.bottom) - centre(rows[k + 1]))];
    });
  });
  assert.ok(gaps.length >= 3 && gaps.every(([a, b]) => Math.abs(a) <= 1 && Math.abs(b) <= 1), `line meets the dots: ${JSON.stringify(gaps)}`);
  // B-020: the position dot lies above the route.
  assert.equal(await page.locator('.leaflet-me-pane path').count(), 1, 'the dot in its own pane');
  assert.ok(await page.evaluate(() => Number(getComputedStyle(document.querySelector('.leaflet-me-pane')).zIndex) > Number(getComputedStyle(document.querySelector('.leaflet-overlay-pane')).zIndex)));
  // B-018: walks as round teal dots with an edge.
  assert.ok(await page.locator('.leaflet-overlay-pane path[stroke-dasharray="0.1 13"][stroke="#0f766e"]').count() >= 1, 'walk dots');
  assert.ok(await page.locator('.leaflet-overlay-pane path[stroke-dasharray="0.1 13"][stroke="#ffffff"]').count() >= 1, 'their edge');
  // B-031: the chosen lines' layer lies under the trip, and is paler while a trip shows.
  assert.ok(await page.evaluate(() => Number(getComputedStyle(document.querySelector('.leaflet-lines-pane')).zIndex) < Number(getComputedStyle(document.querySelector('.leaflet-overlay-pane')).zIndex)));
  assert.ok(await page.locator('#map.has-trip').count() === 1, 'paler lines while a trip shows');
  const routePaths = await page.locator('.leaflet-overlay-pane path').count();
  assert.ok(routePaths >= 8, `route drawn (${routePaths} paths)`);
  await page.waitForTimeout(800);
  await page.screenshot({ path: new URL('./out/4-detail.png', import.meta.url).pathname });

  // F-033: departure board from the bus stop, filtered on a line.
  assert.equal(await page.locator('.it [data-board-id]').count(), 0, 'no "Avgångar härifrån" in the trip (F-086)');
  await openBoardFrom(page);
  await page.locator('.dep').first().waitFor();
  assert.equal(await page.locator('.dep').count(), 3);
  assert.match(await page.locator('.dep').first().innerText(), /14:07[\s\S]*14:05[\s\S]*\+2\smin/);
  // F-044: "mot" before the end stop, a chip per direction.
  assert.match(await page.locator('.dep').first().innerText(), /mot Gottsunda/);
  assert.equal(await page.locator('[data-board-dir]').count(), 2);
  await page.locator('[data-board-dir="Tierp"]').click();
  assert.equal(await page.locator('.dep').count(), 1, 'only towards Tierp');
  await page.locator('[data-board-dirs-all]').click();
  assert.equal(await page.locator('.dep').count(), 3);
  // Q33: "Res hit" when the stop has a position; from a trip it now has (B-022).
  assert.equal(await page.locator('[data-action="board-go"]').count(), 1);
  await page.locator('[data-board-line="Buss 3"]').click();
  assert.equal(await page.locator('.dep').count(), 2, 'only line 3');
  await page.screenshot({ path: new URL('./out/12-board.png', import.meta.url).pathname });
  await page.locator('.board [data-action="restore"]').click();
  await page.locator('.it').waitFor();

  // D-035: live trip view.
  await page.locator('[data-action="live"]').click();
  await page.locator('.live-title').waitFor();
  // Q43: what to do in the title, the time in the box.
  assert.equal(await page.locator('.live-title').innerText(), 'Gå till Stora torget');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: new URL('./out/13a-live-start.png', import.meta.url).pathname });
  // B-050: before the trip starts the position dot stays inside the bar (and the margins).
  assert.ok(await page.evaluate(() => { const d = document.querySelector('.prog-you').getBoundingClientRect(); const b = document.querySelector('.prog--track').getBoundingClientRect(); return d.left >= b.left - 0.5 && d.right <= b.right + 0.5; }), 'dot inside the bar');
  // F-090 (Q63): the live view over the whole screen; the handle brings the map back.
  await page.waitForFunction(() => document.querySelector('#panel').getBoundingClientRect().top < 2, null, { timeout: 3000 }); // the panel reaches the top
  await page.locator('#sheet-handle').click();
  await page.waitForFunction(() => document.querySelector('#panel').getBoundingClientRect().top > 200, null, { timeout: 3000 }); // half height: the map shows
  await page.locator('#sheet-handle').click();
  await page.waitForFunction(() => document.querySelector('#panel').getBoundingClientRect().top < 2, null, { timeout: 3000 });
  assert.equal((await page.locator('.live-big').innerText()).replace(/\s+/g, ' '), '6 min tills du går');
  // F-074: the same screen as the details: the whole trip below, the part you are in marked.
  assert.equal(await page.locator('.live .it-row').count(), await page.locator('.it-row').count());
  assert.ok((await page.locator('.live .it-row').count()) >= 5, 'the whole trip');
  assert.equal(await page.locator('.it-row--now').count(), 1);
  assert.match(await page.locator('.it-row--now').innerText(), /Din position/);
  assert.equal(await page.locator('[data-action="live-full"]').count(), 0, 'no "Visa hela resan"');
  assert.equal(await page.locator('.live [data-action="back"]').count(), 1, 'a back button (B-025)');
  await page.locator('[name="alert-live"]').focus();
  // B-019: a redraw with the tapped button focused keeps the place you scrolled to (on a
  // shorter screen, where the button is out of sight at the top).
  await page.setViewportSize({ width: 412, height: 700 });
  await page.waitForTimeout(300);
  const jump = await page.evaluate(() => {
    const body = document.querySelector('#sheet-body');
    body.scrollTop = 0;
    const btn = document.querySelector('[name="alert-live"]');
    const below = btn.getBoundingClientRect().top > body.getBoundingClientRect().bottom;
    document.dispatchEvent(new Event('visibilitychange'));
    return { below, focused: document.activeElement?.name, top: body.scrollTop };
  });
  assert.ok(jump.below, 'the button is below the visible part, so a focus that scrolls would move');
  assert.equal(jump.focused, 'alert-live', 'focus kept');
  assert.equal(jump.top, 0, 'not scrolled down to the button');
  await page.setViewportSize({ width: 412, height: 915 });
  await page.screenshot({ path: new URL('./out/13-live.png', import.meta.url).pathname });
  // Q52: back to the list with the trip going on, and one tap back to it.
  await page.locator('.live [data-action="back"]').click();
  await page.locator('.live-bar').waitFor();
  assert.match(await page.locator('.live-bar').innerText(), /Resa pågår[\s\S]*Gå till Stora torget/);
  // F-090: the list starts at half again (the map shows); the running trip's card opens the
  // live view over the whole screen too (review finding).
  await page.waitForFunction(() => document.querySelector('#panel').getBoundingClientRect().top > 200, null, { timeout: 3000 });
  await page.locator('.trip').first().click();
  await page.locator('.live-title').waitFor();
  await page.waitForFunction(() => document.querySelector('#panel').getBoundingClientRect().top < 2, null, { timeout: 3000 });
  await page.locator('.live [data-action="back"]').click();
  await page.locator('.live-bar').waitFor();
  // B-052 (Q67): with a trip running, the × asks first; Avbryt keeps everything.
  assert.equal(await page.locator('.head [data-action="close"]').first().getAttribute('aria-label'), 'Stäng och avsluta resan');
  await page.locator('.head [data-action="close"]').first().click();
  await page.locator('dialog.confirm[open]').waitFor();
  assert.match(await page.locator('dialog.confirm').innerText(), /avslutar också din pågående resa/);
  await page.locator('dialog.confirm [value="no"]').click();
  assert.equal(await page.locator('dialog.confirm').count(), 0);
  assert.equal(await page.locator('.live-bar').count(), 1, 'the trip goes on');
  // The phone's back button from the list returns to the running trip.
  await page.goBack();
  await page.locator('.live-title').waitFor();
  await page.locator('.live [data-action="back"]').click();
  await page.locator('.live-bar').waitFor();
  // Another trip's details while the trip runs: a side view and back work (restore).
  await page.locator('.trip').nth(1).click();
  await page.locator('.it').waitFor();
  assert.equal(await page.locator('.live-title').count(), 0, 'another trip: plain details');
  await page.locator('[data-action="share"]').click();
  await page.locator('form.shareform').waitFor();
  await page.locator('[data-action="restore"]').first().click();
  await page.locator('.it').waitFor();
  assert.equal(await page.locator('form.shareform').count(), 0, 'back from the side view');
  await page.locator('[data-action="back"]').first().click();
  await page.locator('.live-bar').click();
  await page.locator('.live-title').waitFor();
  await page.locator('[data-action="live-end"]').first().click();
  await page.locator('.it').waitFor();
  assert.equal(await page.locator('[data-action="live"]').count(), 1, 'details again, ready to start');

  await page.locator('[data-action="back"]').click();
  await page.locator('.trip').first().waitFor();
  // F-043: back in the list, one trip's route is on the map; the map button switches it.
  assert.equal(await page.locator('.trip-map[aria-pressed="true"]').count(), 1);
  const tagsBefore = await page.locator('.map-tag').allInnerTexts();
  // The recommended trip (first) is drawn; switch to the second.
  assert.equal(await page.locator('.trip-map').nth(0).getAttribute('aria-pressed'), 'true');
  await page.locator('.trip-map').nth(1).click();
  assert.equal(await page.locator('.trip-map').nth(1).getAttribute('aria-pressed'), 'true');
  assert.notDeepEqual(await page.locator('.map-tag').allInnerTexts(), tagsBefore, 'the other trip drawn');
  assert.ok(await page.locator('ul.trips').isVisible(), 'the list stays open');
  // The second trip has no UL leg: no ticket button.
  await page.locator('.trip').nth(1).click();
  await page.locator('.it').waitFor();
  assert.equal(await page.locator('.btn--ticket').count(), 0);
  await page.locator('[data-action="back"]').click();
  await page.locator('.trip').first().waitFor();

  // A new tap moves the destination: still one pin.
  workerMode = 'none';
  await page.mouse.click(box.x + 60, box.y + 120);
  await page.locator('.message h2').waitFor();
  assert.equal(await page.locator('.dest-pin').count(), 1);
  assert.equal(await page.locator('.message h2').innerText(), 'Ingen resa hittades');

  workerMode = 'network';
  await page.locator('[data-action="retry"]').click();
  await page.locator('.message--error h2').waitFor();
  assert.equal(await page.locator('.message h2').innerText(), 'Ingen kontakt med reseplaneraren');
  await page.screenshot({ path: new URL('./out/5-network.png', import.meta.url).pathname });
  // F-051: without a network, the last search can be read.
  await page.locator('[data-action="last-search"]').click();
  await page.locator('.trip').first().waitFor();
  assert.match(await page.locator('.notice').innerText(), /^Utan nät: sökningen från \d\d:\d\d/);
  assert.equal(await page.locator('.trip').count(), 2);

  // Close removes the destination.
  await page.locator('[data-action="close"]').first().click();
  assert.equal(await page.locator('.dest-pin').count(), 0);
  assert.ok(await page.locator('#hint').isVisible());

  // Keyboard: Tab reaches a button with a visible focus ring.
  workerMode = 'ok';
  await page.mouse.click(box.x + box.width / 2, box.y + 80);
  await page.locator('.trip').first().waitFor();
  await page.locator('.trip').first().focus();
  await page.keyboard.press('Enter');
  await page.locator('.it').waitFor();

  // F-022/F-031: coordinates in the ordinary search box show as a result; F-030: peek on the map.
  await page.locator('[data-action="close"]').first().click();
  assert.equal(await page.locator('[data-action="coords"]').count(), 0, 'no separate coordinates button');
  let searchCalls = 0;
  page.on('request', (r) => { if (r.url().startsWith(`${WORKER}/search`)) searchCalls++; });
  await page.locator('#home-search').fill('N 59° 53.880 E 017° 37.920');
  await page.keyboard.press('Enter');
  await page.locator('.result').first().waitFor();
  assert.deepEqual(await page.locator('.result-name').allInnerTexts(), ['N 59° 53.880 E 017° 37.920']);
  assert.match(await page.locator('.result .trip-meta').first().innerText(), /^Koordinater · /);
  assert.equal(searchCalls, 0, 'coordinates are not sent to ResRobot');
  await page.locator('[data-peek="0"]').click();
  assert.equal(await page.locator('.peek-pin').count(), 1);
  assert.equal(await page.locator('.result').count(), 1, 'the list stays open');
  await page.screenshot({ path: new URL('./out/6-coords.png', import.meta.url).pathname });
  await page.locator('.result').first().click();
  await page.locator('.trip').first().waitFor();
  assert.equal(await page.locator('.peek-pin').count(), 0, 'peek marker gone once chosen');
  assert.equal(await page.locator('.dest-pin').count(), 1);
  assert.equal(await page.locator('.notice').count(), 0);

  // F-021: the bus leaves 14:05; at 14:07 the traveller is still 60 m from the stop → new search with a notice.
  let searches = 0;
  page.on('request', (r) => { if (r.url().startsWith(`${WORKER}/trip`)) searches++; });
  await page.clock.fastForward('12:00');
  await page.clock.runFor(31000);
  await page.locator('.notice').waitFor({ timeout: 5000 });
  assert.equal(await page.locator('.notice').innerText(), 'Buss 3 kl. 14:05 har redan gått. Här är nya förslag.');
  assert.equal(searches, 1);
  await page.screenshot({ path: new URL('./out/7-missed.png', import.meta.url).pathname });
  // Not again within 90 s, even though the sample answer still has the old trip.
  await page.clock.runFor(31000);
  assert.equal(searches, 1);

  // F-010: search by name; the nearby result comes first.
  await page.locator('[data-action="close"]').first().click();
  // A failed name search: "Försök igen" repeats the name search, not a trip search.
  searchFails = true;
  await page.locator('#home-search').fill('stora torget');
  await page.keyboard.press('Enter');
  await page.locator('.message--error').waitFor();
  searchFails = false;
  await page.locator('[data-action="retry"]').click();
  await page.locator('.result').first().waitFor();
  assert.deepEqual(await page.locator('.result-name').allInnerTexts(), ['Uppsala Stora torget', 'Stora torget, Borås']);
  await page.screenshot({ path: new URL('./out/8-search.png', import.meta.url).pathname });
  let lastTripUrl = '';
  page.on('request', (r) => { if (r.url().startsWith(`${WORKER}/trip`)) lastTripUrl = r.url(); });
  await page.locator('.result').first().click();
  await page.locator('.trip').first().waitFor();

  // F-009: arrive by a time.
  await page.locator('[data-action="time"]').click();
  // B-041: the time form opens tall enough to show "Sök resor" without scrolling.
  await page.waitForFunction(() => { const b = document.querySelector('form.timeform [type="submit"]'); return b && b.getBoundingClientRect().bottom <= window.innerHeight; }, null, { timeout: 3000 });
  await page.locator('.timeform input[value="arr"]').check();
  // B-035: the round choices keep their size (not stretched like the text fields).
  assert.deepEqual(await page.locator('.timeform input[value="arr"]').evaluate((i) => [Math.round(i.getBoundingClientRect().width), Math.round(i.getBoundingClientRect().height)]), [20, 20]);
  // B-005: Swedish 24-hour pickers, not the phone's own.
  assert.equal(await page.locator('.timeform input[type="time"], .timeform input[type="date"]').count(), 0);
  assert.equal(await page.locator('.timeform select[name="hour"] option').count(), 24);
  assert.equal(await page.locator('.timeform select[name="minute"] option').count(), 60);
  assert.deepEqual((await page.locator('.timeform select[name="date"] option').allInnerTexts()).slice(0, 3), ['i dag', 'i morgon', 'tor 10 dec']);
  await page.locator('.timeform select[name="date"]').selectOption('2026-12-09');
  await page.locator('.timeform select[name="hour"]').selectOption('07');
  await page.locator('.timeform select[name="minute"]').selectOption('30');
  await page.locator('.timeform button[type="submit"]').click();
  await page.locator('.trip').first().waitFor();
  assert.match(lastTripUrl, /date=2026-12-09&time=07%3A40&searchForArrival=1/);
  assert.equal(await page.locator('[data-action="time"]').innerText(), 'Framme i morgon 07:30');

  // F-027: save it as a recurring trip, then use it from the list.
  await page.locator('[data-action="save-trip"]').click();
  await page.locator('.tripform input[name="name"]').fill('Jobbet');
  await page.locator('.tripform input[value="repeat"]').check();
  assert.equal(await page.locator('.tripform select[name="hour"]').inputValue(), '07');
  await page.screenshot({ path: new URL('./out/9-save.png', import.meta.url).pathname });
  await page.locator('.tripform button[type="submit"]').click();
  await page.locator('.notice').waitFor();
  assert.equal(await page.locator('.notice').innerText(), 'Sparad som "Jobbet".');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('vilse.trips')));
  assert.equal(stored.trips[0].name, 'Jobbet');
  assert.deepEqual(stored.trips[0].when, { mode: 'arr', time: '07:30', days: [1, 2, 3, 4, 5] });
  await page.locator('[data-action="close"]').first().click();
  await page.locator('[data-action="saved"]').click();
  assert.match(await page.locator('.saved-item').innerText(), /Jobbet[\s\S]*Framme 07:30, vardagar[\s\S]*nästa framme i morgon 07:30/);
  await page.screenshot({ path: new URL('./out/10-saved.png', import.meta.url).pathname });
  await page.locator('.result[data-saved]').click();
  await page.locator('.trip').first().waitFor();
  assert.match(lastTripUrl, /date=2026-12-09&time=07%3A40&searchForArrival=1/);
  // Edit and delete.
  await page.locator('[data-action="close"]').first().click();
  await page.locator('[data-action="saved"]').click();
  await page.locator('[data-edit]').click();
  await page.locator('[data-action="delete-trip"]').click();
  assert.equal(await page.locator('.saved-item').count(), 0);
  await page.locator('[data-action="restore"]').click();

  // F-026: theme setting, kept on the phone.
  await page.locator('[data-action="settings"]').click();
  await page.locator('input[name="theme"][value="dark"]').check();
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('theme-dark')), true);
  assert.equal(await page.evaluate(() => localStorage.getItem('vilse.theme')), 'dark');
  await page.screenshot({ path: new URL('./out/11-settings-dark.png', import.meta.url).pathname });
  await page.reload();
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('theme-dark')), true, 'kept after reload');
  await page.evaluate(() => localStorage.removeItem('vilse.theme'));

  // B-044: dragging the panel slides it: the map and the panel's laid-out height stay the
  // same while the finger moves; it settles at a step when let go. B-046: the panel reaches
  // over the map by its corners' rounding.
  {
    await page.waitForTimeout(400);
    const at = () => page.evaluate(() => ({ map: document.querySelector('#map').getBoundingClientRect().height, h: document.querySelector('#panel').offsetHeight, top: document.querySelector('#panel').getBoundingClientRect().top }));
    const before = await at();
    assert.ok(await page.evaluate(() => document.querySelector('#map').getBoundingClientRect().bottom - document.querySelector('#panel').getBoundingClientRect().top) >= 20, 'the map under the rounded corners');
    const hb = await page.locator('#sheet-handle').boundingBox();
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2, hb.y - 40, { steps: 4 });
    const mid1 = await at();
    await page.mouse.move(hb.x + hb.width / 2, hb.y - 160, { steps: 6 });
    const mid2 = await at();
    assert.equal(mid1.map, mid2.map, 'the map is not resized while dragging');
    // Down below where it started: the map (not the page's grey) shows above the panel.
    await page.mouse.move(hb.x + hb.width / 2, hb.y + 60, { steps: 6 });
    assert.ok(await page.evaluate(() => document.querySelector('#map').getBoundingClientRect().bottom >= document.querySelector('#panel').getBoundingClientRect().top), 'map under the panel when dragged down');
    assert.equal(mid1.h, mid2.h, 'the panel is not laid out again while dragging');
    assert.ok(mid2.top < mid1.top - 60, `it follows the finger (${mid1.top} → ${mid2.top})`);
    await page.mouse.move(hb.x + hb.width / 2, 20, { steps: 6 });
    await page.mouse.up();
    await page.waitForFunction(() => !document.documentElement.classList.contains('sheet-moving') && document.querySelector('#panel').getBoundingClientRect().top < 2, null, { timeout: 3000 });
    // Back down by the handle, sliding too (a tap right after a drag is ignored).
    await page.waitForTimeout(350);
    await page.locator('#sheet-handle').click();
    await page.waitForFunction(() => !document.documentElement.classList.contains('sheet-moving') && document.querySelector('#panel').getBoundingClientRect().top > 300, null, { timeout: 3000 });
    const back = await at();
    assert.equal(Math.round(back.map), Math.round(915 - back.h + 24), 'the map fills the rest, under the corners');
  }

  // F-029: about ten trips at once, more with "Visa fler resor".
  paging = true;
  await page.mouse.click(box.x + box.width / 2, box.y + 80);
  await page.waitForFunction(() => document.querySelectorAll('.trip').length === 4);
  await page.locator('[data-action="more"]').click();
  await page.waitForFunction(() => document.querySelectorAll('.trip').length === 8);
  paging = false;
  // F-089: the time to change sits between the vehicles in the row (Q62: not in the foot too).
  {
    const card = page.locator('.trip--folded').filter({ hasText: /Buss\s*3/ }).first();
    assert.equal(await card.locator('.legs .badge--chg').count(), 1);
    assert.match(await card.locator('.legs .badge--chg [aria-hidden="true"]').last().innerText(), /^\d+$/);
    assert.match(await card.locator('.legs .badge--chg .sr-only').textContent(), /^\d+\smin att byta$/);
    assert.doesNotMatch(await card.locator('.trip-foot').innerText(), /byte/);
    // B-047: the lines row has the whole width: one line, not under the map button.
    const lr = await card.evaluate((b) => { const l = b.querySelector('.legs').getBoundingClientRect(); const m = b.parentElement.querySelector('.trip-map').getBoundingClientRect(); return { h: l.height, overlap: l.bottom > m.top + 1 && l.right > m.left }; });
    assert.ok(lr.h < 40, `one line (${lr.h})`);
    assert.equal(lr.overlap, false, 'the map button beside the foot only');
    // In order: bus 3, the change, train 40.
    assert.deepEqual(await card.locator('.legs .badge').evaluateAll((els) => els.map((e) => (e.classList.contains('badge--chg') ? 'chg' : e.classList.contains('badge--walk') ? 'walk' : 'ride'))), ['walk', 'ride', 'chg', 'ride', 'walk']);
  }
  // B-034: the duration at the right edge of a folded card, as on the open ones.
  {
    const f = await page.locator('.trip--folded').first().evaluate((b) => [b.getBoundingClientRect().right, b.querySelector('.trip-times > span').getBoundingClientRect().right]);
    assert.ok(f[0] - f[1] <= 20, `duration at the edge ${JSON.stringify(f)}`);
  }
  await page.locator('.trip--folded').filter({ hasText: /Buss\s*3/ }).first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: new URL('./out/3c-folded.png', import.meta.url).pathname });

  // F-039: with the alert on, one stop before getting off it speaks (and chimes).
  const pa = await newPage();
  await start(pa);
  const ba = await pa.locator('#map').boundingBox();
  await pa.mouse.click(ba.x + ba.width / 2, ba.y + 80);
  await pa.locator('.trip').first().click();
  await pa.locator('[data-action="live"]').click();
  await pa.locator('input[name="alert-live"]').check();
  await pa.evaluate(() => { window.__spoken = ''; window.speechSynthesis.speak = (u) => { window.__spoken = u.text; }; });
  await pa.context().setGeolocation({ latitude: 59.8583, longitude: 17.6430, accuracy: 8 });
  await pa.clock.fastForward('13:00');
  await pa.clock.runFor(16000);
  await pa.waitForFunction(() => window.__spoken, null, { timeout: 5000 });
  assert.equal(await pa.evaluate(() => window.__spoken), 'Nästa hållplats: Uppsala Centralstation. Dags att gå av.');
  assert.equal(await pa.locator('.live-title').innerText(), 'Kliv av vid nästa hållplats');
  // F-087: when to get off, also in minutes.
  assert.match(await pa.locator('.live-sub').innerText(), /^Buss 3 mot Gottsunda · Uppsala Centralstation kl\. 14:12, om \d+\smin$/);
  // F-088: the ride's stop list opened by itself, passed stops grey, "Du är här" before the next.
  assert.equal(await pa.locator('.live details.pass[open]').count(), 1, 'the ride you are on opens');
  assert.ok(await pa.locator('.pass-here').count() === 1, '"Du är här" in the stop list');
  // B-039: the bar in parts like the cards (walk, ride, wait, ride, walk), the dot where you are.
  assert.ok(await pa.locator('.prog--track .tl--walk').count() >= 2, 'walks at the start and the end');
  assert.ok(await pa.locator('.prog--track .tl--wait').count() >= 1, 'the wait when changing');
  assert.equal(await pa.locator('.prog--track .prog-you').count(), 1);
  await pa.locator('.pass-here').scrollIntoViewIfNeeded();
  await pa.screenshot({ path: new URL('./out/15b-live-stops.png', import.meta.url).pathname });
  // Closed by hand, it stays closed through the redraws.
  await pa.locator('.live details.pass[open] summary').click();
  await pa.clock.runFor(16000);
  assert.equal(await pa.locator('.live details.pass[open]').count(), 0, 'stays closed');
  // Opened again, it stays open after leaving the live view and coming back (review finding).
  await pa.locator('.live details.pass summary').first().click();
  await pa.locator('.live [data-action="back"]').click();
  await pa.locator('.live-bar').waitFor();
  await pa.locator('.live-bar').click();
  await pa.locator('.live-title').waitFor();
  assert.equal(await pa.locator('.live details.pass[open]').count(), 1, 'still open after coming back');
  assert.ok(await pa.locator('.pass-gone .sr-only').count() >= 1, 'passed stops said to screen readers');
  await pa.screenshot({ path: new URL('./out/15-alert.png', import.meta.url).pathname });

  // F-041: double tap and drag down zooms in, without setting a destination.
  const gz = await newPage();
  await start(gz);
  const zoomOf = () => gz.evaluate(() => document.querySelector('.leaflet-tile-container')?.style.transform || '');
  const z0 = await gz.evaluate(() => window.__vilseZoom?.() ?? null);
  const box2 = await gz.locator('#map').boundingBox();
  const cx = box2.x + box2.width / 2; const cy = box2.y + 200;
  await gz.evaluate(([x, y]) => {
    const el = document.querySelector('#map');
    const t = (yy) => [new Touch({ identifier: 1, target: el, clientX: x, clientY: yy })];
    const fire = (type, yy) => el.dispatchEvent(new TouchEvent(type, { touches: type === 'touchend' ? [] : t(yy), changedTouches: t(yy), bubbles: true, cancelable: true }));
    fire('touchstart', y); fire('touchend', y);
    fire('touchstart', y); fire('touchmove', y + 60); fire('touchmove', y + 120); fire('touchend', y + 120);
  }, [cx, cy]);
  await gz.waitForTimeout(400);
  const z1 = await gz.evaluate(() => window.__vilseZoom?.() ?? null);
  assert.ok(z1 - z0 > 0.9 && z1 - z0 < 1.1, `zoomed in about one step (${z0} → ${z1})`);
  assert.equal(await gz.locator('.dest-pin').count(), 0, 'no destination from the gesture');
  // F-101 (geo-kit's map part): a two-finger tap zooms out one step.
  {
    const before = await gz.evaluate(() => window.__vilseZoom());
    const cdp = await gz.context().newCDPSession(gz);
    const two = [{ x: cx - 30, y: cy }, { x: cx + 30, y: cy }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: two });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await gz.waitForTimeout(600);
    const after = await gz.evaluate(() => window.__vilseZoom());
    assert.ok(before - after > 0.9 && before - after < 1.1, `two-finger tap zooms out (${before} → ${after})`);
    assert.equal(await gz.locator('.dest-pin').count(), 0, 'and sets no destination');
  }
  // Zoom buttons: one step in and out.
  const z2 = await gz.evaluate(() => window.__vilseZoom());
  await gz.locator('#zoom-in').click();
  await gz.waitForTimeout(400);
  const z3 = await gz.evaluate(() => window.__vilseZoom());
  assert.ok(z3 > z2, `zoom button zooms in (${z2} → ${z3})`);
  await gz.locator('#zoom-out').click();
  await gz.waitForTimeout(400);
  assert.ok((await gz.evaluate(() => window.__vilseZoom())) < z3, 'zoom out button');
  // F-066: the map button switches maps at once.
  const tfUrls = [];
  await gz.route(`${WORKER}/mapkey`, (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"thunderforest":"abcdef0123456789abcdef0123456789"}' }));
  await gz.route('https://tile.thunderforest.com/**', (r) => { tfUrls.push(r.request().url()); r.fulfill({ status: 204 }); });
  await gz.locator('#map-style').click();
  await gz.locator('[data-map-style="calm"]').click();
  await gz.waitForTimeout(800);
  assert.ok(tfUrls.some((u) => u.includes('/mobile-atlas/')), 'calm map tiles asked for');
  assert.equal(await gz.evaluate(() => localStorage.getItem('vilse.map')), 'calm');
  assert.ok(await gz.locator('#map-menu').isHidden(), 'menu closes after a choice');

  // F-061: the phone's back button steps back inside Vilse: details → trips → start.
  const pb = await newPage();
  await start(pb);
  const bb = await pb.locator('#map').boundingBox();
  await pb.mouse.click(bb.x + bb.width / 2, bb.y + 80);
  await pb.locator('.trip').first().click();
  await pb.locator('.it').waitFor();
  await pb.goBack();
  await pb.locator('ul.trips').waitFor();
  assert.equal(await pb.locator('.it').count(), 0, 'back to the trips');
  await pb.goBack();
  await pb.locator('#hint').waitFor();
  assert.ok(await pb.locator('#hint').isVisible(), 'back to the start view');
  assert.equal(await pb.locator('.dest-pin').count(), 0);
  assert.match(pb.url(), /^http:\/\/localhost/, 'still in the app');

  // F-068: save this very trip; opening it finds the same bus again.
  const pp = await newPage();
  await start(pp);
  const pbx = await pp.locator('#map').boundingBox();
  await pp.mouse.click(pbx.x + pbx.width / 2, pbx.y + 80);
  await pp.locator('.trip').first().click();
  await pp.locator('.it').waitFor();
  await pp.locator('[data-action="save-plan"]').click();
  assert.match(await pp.locator('.plan-sum').innerText(), /Buss 3 kl\. 14:05 från Stora torget/);
  await pp.locator('input[name="name"]').fill('Jobbet');
  await pp.locator('form.tripform [type="submit"]').click();
  await pp.locator('.it').waitFor();
  await pp.locator('[data-action="close"]').first().click();
  await pp.locator('.quick-chip', { hasText: 'Jobbet' }).click();
  // Q53: found: straight to its details, ready to start; the list one tap back.
  await pp.locator('.it').waitFor();
  assert.match(await pp.locator('.it').innerText(), /Stora torget/);
  assert.equal(await pp.locator('[data-action="live"]').count(), 1);
  await pp.locator('.detail-links [data-action="back"]', { hasText: 'Fler resor' }).click();
  await pp.locator('.trip').first().waitFor();
  assert.equal(await pp.locator('.flag--plan').innerText(), 'Din sparade resa');
  assert.match(await pp.locator('.trip').first().innerText(), /Din sparade resa[\s\S]*14:05/);
  // F-083: the destination shared with the saved trip's name and the chosen point.
  await pp.locator('.trip').first().click();
  await pp.locator('[data-action="share"]').click();
  assert.match(await pp.locator('input[name="share-to"]').locator('..').innerText(), /Jobbet/);
  await pp.locator('input[name="share-to"]').check();
  await pp.locator('form.shareform button[type="submit"]').click();
  await pp.locator('.share-out:not([hidden])').waitFor();
  const ppLink = await pp.locator('input[name="share-url"]').inputValue();
  const ppSent = JSON.parse(Buffer.from(ppLink.split('#dela=')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  assert.equal(ppSent.to.n, 'Jobbet');

  // F-081 (Q59): saved trips as chips, recent places as their own list with a × each;
  // F-082 (Q60): "Ändra ordning" with a handle (dragging and the arrow keys).
  const prc = await newPage();
  await prc.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    const dest = (label, lat, lon) => ({ label, lat, lon });
    localStorage.setItem('vilse.trips', JSON.stringify({ v: 1, trips: [
      { id: 'a', name: 'Hem', dest: dest('Luthagen', 59.86, 17.62), when: null },
      { id: 'b', name: 'Jobbet', dest: dest('Kungsgatan', 59.86, 17.64), when: null },
      { id: 'c', name: 'Gymmet', dest: dest('Fyrislund', 59.85, 17.69), when: null },
    ] }));
    localStorage.setItem('vilse.recent', JSON.stringify({ v: 1, list: [
      { name: 'Stora torget', lat: 59.8586, lon: 17.6389 }, { name: 'Uppsala Centralstation', lat: 59.858, lon: 17.6466 }, { name: 'Flogsta', lat: 59.85, lon: 17.59 },
    ] }));
  });
  await start(prc);
  assert.deepEqual(await prc.locator('.quick-chip').allInnerTexts(), ['Hem', 'Jobbet', 'Gymmet', 'Sparade resor'], 'only saved trips as chips');
  assert.equal(await prc.locator('#home-recent .recent-go').count(), 3);
  await prc.locator('[data-recent-del="Uppsala Centralstation"]').click();
  await prc.waitForFunction(() => document.querySelectorAll('#home-recent .recent-go').length === 2); // F-097: the row closes softly first
  assert.deepEqual(await prc.locator('#home-recent .recent-go').allInnerTexts(), ['Stora torget', 'Flogsta']);
  assert.equal(await prc.evaluate(() => JSON.parse(localStorage.getItem('vilse.recent')).list.length), 2);
  // In the suggestions: under "Senaste", with the same ×.
  await prc.locator('#home-search').fill('flog');
  await prc.locator('.suggest-h', { hasText: 'Senaste' }).waitFor();
  await prc.locator('.suggest [data-recent-del="Flogsta"]').click();
  assert.deepEqual(await prc.locator('#home-recent .recent-go').allInnerTexts(), ['Stora torget']);
  await prc.locator('#home-search').fill('');
  await prc.keyboard.press('Escape');
  await prc.locator('[data-action="clear-recent-home"]').click();
  assert.equal(await prc.locator('#home-recent').isHidden(), true, '"Rensa alla"');
  // Reorder: drag Gymmet to the top, then the arrow key moves it back down one.
  await prc.locator('.quick-chip', { hasText: 'Sparade resor' }).click();
  // B-041: "Ändra resa" opens tall enough to show its buttons without scrolling.
  await prc.locator('[data-edit="a"]').click();
  await prc.locator('form.tripform').waitFor();
  await prc.waitForFunction(() => { const b = [...document.querySelectorAll('form.tripform button')].pop(); return b && b.getBoundingClientRect().bottom <= window.innerHeight; }, null, { timeout: 3000 });
  await prc.screenshot({ path: new URL('./out/21-edit.png', import.meta.url).pathname });
  await prc.locator('form.tripform [data-action="restore"], .head [data-action="restore"]').first().click();
  await prc.locator('[data-action="reorder"]').waitFor();
  await prc.locator('[data-action="reorder"]').click();
  const handles = prc.locator('[data-drag]');
  assert.equal(await handles.count(), 3);
  const from = await prc.locator('[data-drag="c"]').boundingBox();
  const to = await prc.locator('[data-drag="a"]').boundingBox();
  await prc.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await prc.mouse.down();
  await prc.mouse.move(to.x + to.width / 2, to.y + 4, { steps: 8 });
  await prc.screenshot({ path: new URL('./out/20b-dragging.png', import.meta.url).pathname });
  await prc.mouse.up();
  assert.deepEqual(await prc.evaluate(() => JSON.parse(localStorage.getItem('vilse.trips')).trips.map((t) => t.id)), ['c', 'a', 'b'], 'dragged to the top');
  assert.equal(await prc.evaluate(() => document.activeElement.dataset.drag), 'c', 'focus on the dragged handle');
  await prc.locator('[data-drag="c"]').focus();
  await prc.keyboard.press('ArrowDown');
  assert.deepEqual(await prc.evaluate(() => JSON.parse(localStorage.getItem('vilse.trips')).trips.map((t) => t.id)), ['a', 'c', 'b'], 'moved by key');
  assert.equal(await prc.evaluate(() => document.activeElement.dataset.drag), 'c', 'focus kept on the handle');
  await prc.screenshot({ path: new URL('./out/20-reorder.png', import.meta.url).pathname });
  await prc.locator('[data-action="reorder-done"]').click();
  assert.deepEqual(await prc.locator('.quick-chip').allInnerTexts(), ['Hem', 'Gymmet', 'Jobbet', 'Sparade resor'], 'the chips follow the order');

  // F-096: the battery saver (off by default): the GPS rests a few minutes after it was last
  // needed (the dot paler), and a search wakes it.
  {
    const pg = await newPage();
    await start(pg);
    assert.equal(await pg.evaluate(() => document.documentElement.classList.contains('gps-rest')), false);
    await pg.locator('[data-action="settings"]').click();
    assert.equal(await pg.locator('input[name="battery-saver"]').isChecked(), false, 'off by default');
    await pg.locator('input[name="battery-saver"]').check();
    assert.equal(await pg.evaluate(() => localStorage.getItem('vilse.saver')), '1');
    await pg.locator('[data-action="restore"]').first().click();
    await pg.clock.runFor(4 * 60000);
    await pg.waitForFunction(() => document.documentElement.classList.contains('gps-rest'), null, { timeout: 5000 });
    const bg = await pg.locator('#map').boundingBox();
    await pg.waitForFunction(() => !document.documentElement.classList.contains('sheet-moving'));
    await pg.mouse.click(bg.x + bg.width / 2, bg.y + 80);
    await pg.waitForFunction(() => !document.documentElement.classList.contains('gps-rest'), null, { timeout: 10000 });
    await pg.locator('.trip').first().waitFor({ timeout: 15000 });
  }

  // F-102: the map opens where it was left; F-103: the locate button keeps the zoom.
  {
    const pv = await newPage();
    await start(pv);
    await pv.evaluate(() => window.__vilseMap?.setView([59.80, 17.60], 13));
    await pv.waitForTimeout(1200); // saved a moment after the map stops
    const saved = await pv.evaluate(() => JSON.parse(localStorage.getItem('vilse.view')));
    assert.deepEqual([saved.lat, saved.lon, saved.z], [59.8, 17.6, 13]);
    await pv.reload();
    await pv.waitForFunction(() => window.__vilseZoom?.() != null);
    await pv.waitForTimeout(1500); // the position arrives meanwhile: it must not move the map
    assert.equal(await pv.evaluate(() => window.__vilseZoom()), 13, 'the zoom kept');
    assert.ok(await pv.evaluate(() => { const c = window.__vilseMap.getCenter(); return Math.abs(c.lat - 59.8) < 0.001 && Math.abs(c.lng - 17.6) < 0.001; }), 'the place kept');
    await pv.locator('#locate').click();
    await pv.waitForTimeout(800);
    assert.equal(await pv.evaluate(() => window.__vilseZoom()), 13, 'locate keeps the zoom (F-103)');
    assert.ok(await pv.evaluate(() => { const c = window.__vilseMap.getCenter(); return Math.abs(c.lat - 59.858) < 0.002 && Math.abs(c.lng - 17.639) < 0.002; }), 'locate shows your place');
  }

  // F-054: three tips the first time, then never again.
  const pt = await newPage();
  await pt.addInitScript(() => { window.__vilseNoTips = false; });
  await start(pt);
  await pt.locator('.tips-title').waitFor();
  assert.equal(await pt.locator('.tips-title').innerText(), 'Tryck på kartan');
  await pt.locator('[data-action="tips-next"]').click();
  await pt.locator('[data-action="tips-next"]').click();
  assert.equal(await pt.locator('.tips-step').innerText(), 'Tips 3 av 3');
  await pt.locator('[data-action="tips-done"]').click();
  assert.ok(await pt.locator('#hint').isVisible());
  assert.equal(await pt.evaluate(() => localStorage.getItem('vilse.tips')), '1');

  // Too close: tap right on the position.
  const page2 = await newPage();
  await start(page2);
  // The start view grows with "Nära dig" (F-047): centre the map on the position first.
  await page2.locator('.near-title').waitFor();
  // F-047: departures from the nearest stops; F-048: suggestions while typing, Escape closes.
  assert.ok((await page2.locator('.near-dep').count()) >= 1);
  await page2.locator('#home-search').fill('stora');
  await page2.locator('.suggest-item').nth(1).waitFor();
  assert.equal(await page2.locator('.suggest-item').count(), 2);
  assert.ok(!(await page2.locator('.near').isVisible()), 'only suggestions while typing');
  await page2.locator('#home-search').press('Escape');
  assert.equal(await page2.locator('.suggest-item').count(), 0);
  await page2.locator('#home-search').fill('');
  await page2.locator('#locate').click();
  await page2.waitForTimeout(800);
  const b2 = await page2.locator('#map').boundingBox();
  await page2.mouse.click(b2.x + b2.width / 2, b2.y + b2.height / 2);
  await page2.locator('.message h2').waitFor();
  assert.equal(await page2.locator('.message h2').innerText(), 'Du är nästan framme');

  // D-035: a missed departure in the live view offers new trips; "Byt" switches.
  const page3 = await newPage();
  await start(page3);
  const b3 = await page3.locator('#map').boundingBox();
  await page3.mouse.click(b3.x + b3.width / 2, b3.y + 80);
  await page3.locator('.trip').first().click();
  await page3.locator('[data-action="live"]').click();
  await page3.locator('.live-title').waitFor();
  await page3.clock.fastForward('12:00');
  await page3.clock.runFor(16000);
  await page3.locator('.live-banner--bad').waitFor({ timeout: 5000 });
  assert.equal(await page3.locator('.live-title').innerText(), 'Du hann inte med Buss 3 kl. 14:05');
  await page3.locator('[data-alt="0"]').waitFor({ timeout: 5000 });
  await page3.screenshot({ path: new URL('./out/14-missed-live.png', import.meta.url).pathname });
  await page3.locator('[data-alt="0"]').click();
  await page3.locator('.live-title').waitFor();

  // F-069: no platform from Trafiklab: it comes from the timetable data (bus 11 at
  // Slottsbacken towards Gottsunda leaves from B, as UL's app says).
  const pf = await newPage();
  const noTrack = JSON.parse(fixture);
  const leg = noTrack.Trip[0].LegList.Leg[1];
  const slottsbacken = { lat: 59.855349, lon: 17.631721 };
  delete leg.Origin.track;
  Object.assign(leg.Origin, slottsbacken);
  Object.assign(leg.Stops.Stop[0], slottsbacken);
  leg.Product[0].num = '11';
  leg.Product[0].name = 'Länstrafik - Buss 11';
  leg.name = 'Länstrafik - Buss 11';
  await pf.route(`${WORKER}/trip**`, (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(noTrack) }));
  let platformAsks = 0;
  await pf.route('**/data/transit/ul/platforms/*.json', (r) => {
    platformAsks++;
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ v: 1, line: '11', s: {
      '9021003700065000': [['A', ['9021003700064000'], ['9021003700066000'], ['Boländerna', 'Centralstationen', 'Fyrislund'], 0, [59.85548, 17.63205], ['Fyrislund']],
        ['B', ['9021003700066000'], ['9021003700064000'], ['Rosendal Vårdsätra Gottsunda'], 0, [59.85522, 17.63139], ['Gottsunda torg']]],
    } }) });
  });
  await start(pf);
  const bf = await pf.locator('#map').boundingBox();
  await pf.mouse.click(bf.x + bf.width / 2, bf.y + 80);
  await pf.locator('.trip').first().waitFor();
  assert.ok(platformAsks >= 1, 'the platforms file was asked for');
  assert.match(await pf.locator('.trip').first().innerText(), /från läge B/);
  // B-022 / F-071: the stop of an open board is marked, with its platforms where they are.
  await pf.locator('.trip').first().click();
  await pf.locator('.it').waitFor();
  await openBoardFrom(pf, { lat: 59.855349, lon: 17.631721 });
  await pf.locator('.board').waitFor();
  assert.equal(await pf.locator('.stop-pin--on').count(), 1, 'the chosen stop marked');
  await pf.locator('.map-tag--plat').nth(1).waitFor();
  assert.deepEqual(await pf.locator('.map-tag--plat').allInnerTexts(), ['A', 'B']);
  {
    const mb = await pf.locator('#map').boundingBox();
    for (const i of [0, 1]) {
      const tb = await pf.locator('.map-tag--plat').nth(i).boundingBox();
      assert.ok(tb.x >= mb.x && tb.y >= mb.y && tb.x + tb.width <= mb.x + mb.width && tb.y + tb.height <= mb.y + mb.height, `platform tag ${i} inside the map`);
    }
  }
  await pf.waitForTimeout(600);
  await pf.screenshot({ path: new URL('./out/16-board-platforms.png', import.meta.url).pathname });
  await pf.locator('.board [data-action="restore"]').click();
  await pf.locator('.it').waitFor();
  assert.equal(await pf.locator('.stop-pin--on').count(), 0, 'gone with the board');
  assert.equal(await pf.locator('.map-tag--plat').count(), 0);

  // F-072: share a trip by link; F-073: the receiver plans around the shared buses.
  const ps = await newPage();
  await start(ps);
  const bs = await ps.locator('#map').boundingBox();
  await ps.mouse.click(bs.x + bs.width / 2, bs.y + 80);
  await ps.locator('.trip').first().click();
  await ps.locator('.it').waitFor();
  await ps.locator('[data-action="share"]').click();
  assert.equal(await ps.locator('input[name="share-lock"]:checked').count(), 2, 'both rides locked by default (Q50)');
  assert.equal(await ps.locator('input[name="share-to"]').isChecked(), false, 'no destination unless ticked (Q49)');
  // B-041: the share form shows its button without scrolling.
  await ps.waitForFunction(() => { const b = document.querySelector('form.shareform [type="submit"]'); return b && b.getBoundingClientRect().bottom <= window.innerHeight; }, null, { timeout: 3000 });
  await ps.locator('form.shareform button[type="submit"]').click();
  await ps.locator('.share-out:not([hidden])').waitFor();
  const link = await ps.locator('input[name="share-url"]').inputValue();
  assert.match(link, new RegExp(`^${base}/#dela=[A-Za-z0-9_-]+$`));
  const sent = JSON.parse(Buffer.from(link.split('#dela=')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  assert.equal(sent.to, undefined, 'no destination in the link');
  assert.deepEqual(sent.r.map((r) => [r.l, r.t, r.k]), [['Buss 3', '14:05', 1], ['Tåg 40', '14:20', 1]]);
  // F-083: only the link, no text beside it; F-084: with a share menu, no link field after
  // sharing, but it shows when the menu is closed without sharing.
  await ps.evaluate(() => { window.__shared = null; navigator.share = async (d) => { window.__shared = d; }; });
  await ps.locator('form.shareform button[type="submit"]').click();
  await ps.waitForFunction(() => window.__shared);
  assert.deepEqual(Object.keys(await ps.evaluate(() => window.__shared)), ['url'], 'only the link');
  assert.equal(await ps.locator('.share-out').isHidden(), true, 'no second way after sharing');
  await ps.evaluate(() => { navigator.share = async () => { throw new DOMException('closed', 'AbortError'); }; });
  await ps.locator('form.shareform button[type="submit"]').click();
  await ps.locator('.share-out:not([hidden])').waitFor();
  assert.deepEqual(Object.keys(sent).sort(), ['r', 'v'], 'only the rides: not where the sender starts');
  // The receiver opens the link.
  const pr = await newPage();
  let tripCalls = 0;
  pr.on('request', (r) => { if (r.url().startsWith(`${WORKER}/trip`)) tripCalls++; });
  await pr.goto(link);
  await pr.locator('.shared').waitFor({ timeout: 15000 });
  assert.equal(await pr.url(), `${base}/`, 'the address is cleaned');
  assert.equal(await pr.locator('.shared-ride').count(), 2);
  assert.match(await pr.locator('.shared-ride').first().innerText(), /14:05–14:12[\s\S]*Stora torget, läge B\s+till\s+Uppsala Centralstation/);
  assert.equal(await pr.locator(".shared-ride .icon-inline").count(), 2, "the arrow as an icon (WEB.md 4)");
  await pr.screenshot({ path: new URL('./out/17-shared.png', import.meta.url).pathname });
  await pr.locator('[data-action="shared-go"]').click();
  await pr.locator('.trip').first().waitFor({ timeout: 15000 });
  assert.equal(await pr.locator('.trip').count(), 1, 'one trip, pieced together');
  assert.match(await pr.locator('.trip').first().innerText(), /Tillsammans[\s\S]*14:05/);
  // F-100: around shared buses "Val" shows only the longer changes (no time chip).
  assert.equal(await pr.locator('.toolbar [data-action="time"]').count(), 0);
  await pr.locator('[data-action="list-opts"]').click();
  assert.equal(await pr.locator('#list-opts [data-action="chg-extra"]').count(), 1);
  assert.equal(await pr.locator('#list-opts [data-action="short-walk"], #list-opts select[name="changes"]').count(), 0);
  const askedLonger = [];
  pr.on('request', (r) => { if (r.url().startsWith(`${WORKER}/trip`)) askedLonger.push(r.url()); });
  await pr.locator('#list-opts [data-action="chg-extra"]').click();
  await pr.locator('.trip').first().waitFor({ timeout: 15000 });
  assert.ok(askedLonger.length && askedLonger.every((u) => /minChangeTime=5/.test(u)), 'every joint search asks for the longer changes');
  await pr.locator('#list-opts [data-action="chg-extra"]').click(); // off again for the next checks
  await pr.locator('.trip').first().waitFor({ timeout: 15000 });
  assert.ok(tripCalls >= 1);
  await pr.locator('.trip').first().click();
  await pr.locator('.it').waitFor();
  assert.equal(await pr.locator('.it-line .flag--plan').count(), 2, 'both shared rides marked');
  await pr.screenshot({ path: new URL('./out/18-together.png', import.meta.url).pathname });
  // Only the train together, and your own destination: to its stop in time, then onwards.
  const pr2 = await newPage();
  const asked = [];
  pr2.on('request', (r) => { if (r.url().startsWith(`${WORKER}/trip`)) asked.push(new URL(r.url()).searchParams); });
  // "Arrive by" answers: a walk to the shared stop that arrives in time.
  await pr2.route(`${WORKER}/trip**`, (r) => {
    const q = new URL(r.request().url()).searchParams;
    if (q.get('searchForArrival') !== '1') return r.fallback();
    const end = (lat, lon, time) => ({ name: 'x', lat: Number(lat), lon: Number(lon), date: '2026-12-08', time });
    return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ Trip: [{ LegList: { Leg: [
      { type: 'WALK', name: 'Promenad', dist: 600, Origin: end(q.get('originCoordLat'), q.get('originCoordLong'), '14:08:00'), Destination: end(q.get('destCoordLat'), q.get('destCoordLong'), '14:15:00') }] } }] }) });
  });
  await pr2.goto(link);
  await pr2.locator('.shared').waitFor({ timeout: 15000 });
  await pr2.locator('input[name="lock"]').first().uncheck();
  assert.equal(await pr2.locator('input[name="lock"]:checked').count(), 1);
  await pr2.locator('[data-action="shared-own"]').click();
  await pr2.locator('.together-hint').waitFor();
  await pr2.waitForFunction(() => !!document.querySelector('.leaflet-overlay-pane path, .leaflet-me-pane path'), null, { timeout: 15000 });
  const b2b = await pr2.locator('#map').boundingBox();
  await pr2.mouse.click(b2b.x + 60, b2b.y + 100);
  await pr2.locator('.trip').first().waitFor({ timeout: 15000 });
  assert.match(await pr2.locator('.trip').first().innerText(), /Tillsammans/);
  assert.ok(asked.length >= 2, `pieced from several searches (${asked.length})`);
  assert.ok(asked.every((q) => q.get('date') && q.get('time')), 'each at its own time');

  // F-091: the same buses, but your own stops: on the bus further along its route (Kungsgatan),
  // and off the train where it suits your own destination (Uppsala Nord), then a walk.
  {
    const p3 = await newPage();
    await p3.context().setGeolocation({ latitude: 59.8583, longitude: 17.6430, accuracy: 8 });
    const ok = (body) => ({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
    const pt = (name, lat, lon, time) => ({ name, lat, lon, date: '2026-12-08', time });
    await p3.route(`${WORKER}/trip**`, (r) => {
      const q = new URL(r.request().url()).searchParams;
      const from = [Number(q.get('originCoordLat')), Number(q.get('originCoordLong'))];
      const to = [Number(q.get('destCoordLat')), Number(q.get('destCoordLong'))];
      if (q.get('searchForArrival') === '1' && Math.abs(to[0] - 59.858) < 1e-4 && Math.abs(to[1] - 17.6466) < 1e-4) {
        // Boarding: bus 3 from Kungsgatan, where it passes at 14:07 (it reaches Centralstation at 14:12).
        return r.fulfill(ok({ Trip: [{ LegList: { Leg: [
          { type: 'WALK', name: 'Promenad', dist: 60, Origin: pt('x', from[0], from[1], '14:05:00'), Destination: pt('Kungsgatan', 59.8583, 17.643, '14:06:00') },
          { type: 'JNY', name: 'Länstrafik - Buss 3', direction: 'Gottsunda', Product: [{ name: 'Länstrafik - Buss 3', num: '3', catCode: '7', operator: 'UL' }],
            Origin: pt('Kungsgatan', 59.8583, 17.643, '14:07:00'), Destination: pt('Uppsala Centralstation', 59.858, 17.6466, '14:12:00'),
            Stops: { Stop: [{ name: 'Kungsgatan', lat: 59.8583, lon: 17.643, depTime: '14:07:00', depDate: '2026-12-08' }, { name: 'Uppsala Centralstation', lat: 59.858, lon: 17.6466, arrTime: '14:12:00', arrDate: '2026-12-08' }] } },
        ] } }] }));
      }
      if (q.get('searchForArrival') !== '1' && Math.abs(from[0] - 59.858) < 1e-4 && Math.abs(from[1] - 17.6466) < 1e-4) {
        // Getting off: the same train 40 to Uppsala Nord, then a walk to your own destination.
        return r.fulfill(ok({ Trip: [{ LegList: { Leg: [
          { type: 'JNY', name: 'Länstrafik - Tåg 40', direction: 'Tierp', Product: [{ name: 'Länstrafik - Tåg 40', num: '40', catCode: '4', operator: 'UL' }],
            Origin: pt('Uppsala Centralstation', 59.858, 17.6466, '14:20:00'), Destination: pt('Uppsala Nord', 59.875, 17.64, '14:24:00'),
            Stops: { Stop: [{ name: 'Uppsala Centralstation', lat: 59.858, lon: 17.6466, depTime: '14:20:00', depDate: '2026-12-08' }, { name: 'Uppsala Nord', lat: 59.875, lon: 17.64, arrTime: '14:24:00', arrDate: '2026-12-08' }] } },
          { type: 'WALK', name: 'Promenad', dist: 500, Origin: pt('Uppsala Nord', 59.875, 17.64, '14:24:00'), Destination: pt('x', to[0], to[1], '14:31:00') },
        ] } }] }));
      }
      if (q.get('searchForArrival') === '1') {
        // To the sender's stop: a walk that arrives in time.
        return r.fulfill(ok({ Trip: [{ LegList: { Leg: [
          { type: 'WALK', name: 'Promenad', dist: 300, Origin: pt('x', from[0], from[1], '13:58:00'), Destination: pt('x', to[0], to[1], '14:02:00') }] } }] }));
      }
      return r.fallback();
    });
    await p3.goto(link);
    await p3.locator('.shared').waitFor({ timeout: 15000 });
    assert.match(await p3.locator('.shared').innerText(), /kliver på och av där det passar/);
    await p3.locator('[data-action="shared-own"]').click();
    await p3.locator('.together-hint').waitFor();
    await p3.waitForFunction(() => !!document.querySelector('.leaflet-overlay-pane path, .leaflet-me-pane path'), null, { timeout: 15000 });
    const b3 = await p3.locator('#map').boundingBox();
    await p3.mouse.click(b3.x + 60, b3.y + 100);
    await p3.locator('.trip').first().waitFor({ timeout: 15000 });
    await p3.locator('.trip').first().click();
    await p3.locator('.it').waitFor();
    const it = await p3.locator('.it').innerText();
    assert.match(it, /Kungsgatan[\s\S]*Buss\s*3/, 'on the same bus at Kungsgatan');
    assert.match(it, /Uppsala Nord/, 'off the same train at Uppsala Nord');
    assert.doesNotMatch(it, /Gamla Uppsala/, 'not on to the sender\'s stop');
    assert.equal(await p3.locator('.it-line .flag--plan').count(), 2, 'both still marked as shared');
    assert.equal(await p3.locator('.notice').filter({ hasText: /omväg/ }).count(), 0);
    await p3.screenshot({ path: new URL('./out/18b-together-own-stops.png', import.meta.url).pathname });
  }

  // B-024 / B-026: the panel scrolls only up and down, nothing is cut off at the right, with large text too.
  {
    const pw = await newPage();
    await pw.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '135%'; }); });
    await start(pw);
    const bw = await pw.locator('#map').boundingBox();
    const noSideways = async (what) => {
      const r = await pw.evaluate(() => {
        const b = document.querySelector('#sheet-body');
        b.scrollLeft = 50;
        const cw = b.clientWidth, cut = [];
        for (const el of b.querySelectorAll('*')) {
          if (el.closest('.chips--row, .chips--changes, .quick-row, .toolbar')) continue; // these scroll on their own
          const q = el.getBoundingClientRect();
          if (q.width && q.right > b.getBoundingClientRect().right + 0.5) cut.push(`${el.tagName}.${el.className} ${Math.round(q.right)}`);
        }
        return { left: b.scrollLeft, ox: getComputedStyle(b).overflowX, sw: b.scrollWidth, cw, cut: cut.slice(0, 5) };
      });
      assert.equal(r.left, 0, `${what}: panel does not scroll sideways ${JSON.stringify(r)}`);
      assert.match(r.ox, /hidden|clip/, what);
      assert.ok(r.sw <= r.cw, `${what}: nothing wider than the panel ${JSON.stringify(r)}`);
      assert.deepEqual(r.cut, [], `${what}: nothing cut off at the right`);
    };
    await pw.mouse.click(bw.x + bw.width / 2, bw.y + 80);
    await pw.locator('.trip').first().waitFor({ timeout: 10000 });
    await noSideways('list');
    await pw.locator('.trip').first().click();
    await pw.locator('.it').waitFor();
    await noSideways('details');
    await openBoardFrom(pw);
    await pw.locator('.dep').first().waitFor();
    await noSideways('board');
    await pw.locator('.board [data-action="restore"]').click();
    await pw.locator('.it').waitFor();
    await pw.locator('[data-action="live"]').click();
    await pw.locator('.live-title').waitFor();
    await noSideways('live');
    await pw.screenshot({ path: new URL('./out/19-large-text-live.png', import.meta.url).pathname });
    // B-026: a notice right under the top block has room above it.
    const gap = await pw.evaluate(() => {
      const top = document.createElement('div'); top.className = 'sticky-top'; top.textContent = 'x';
      const n = document.createElement('p'); n.className = 'notice'; n.textContent = 'y';
      const host = document.querySelector('#content') || document.querySelector('#sheet-body');
      host.append(top, n);
      const g = n.getBoundingClientRect().top - top.getBoundingClientRect().bottom;
      top.remove(); n.remove();
      return g;
    });
    assert.ok(gap > 4, `notice after .sticky-top has a gap above it (${gap})`);
  }

  // B-033: "Visa tidigare" keeps the trips you look at in place; a pill says more came above.
  const pe = await newPage();
  await pe.route(`${WORKER}/trip**`, (r) => {
    const ctx = new URL(r.request().url()).searchParams.get('context');
    const shifted = fixture.replace(/"(\d\d):(\d\d):00"/g, (m, h, mm) => `"${String(Number(h) - 1).padStart(2, '0')}:${mm}:00"`);
    const body = ctx === 'B' ? JSON.parse(shifted) : { ...JSON.parse(fixture), scrB: 'B' };
    return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
  });
  await start(pe);
  const be = await pe.locator('#map').boundingBox();
  await pe.mouse.click(be.x + be.width / 2, be.y + 80);
  await pe.locator('.trip').first().waitFor();
  await pe.locator('[data-action="time"]').click();
  await pe.locator('form.timeform [type="submit"]').click();
  await pe.locator('[data-action="earlier"]').waitFor();
  await pe.waitForTimeout(1000); // the panel has settled
  const atBefore = await pe.evaluate(() => { const b = document.querySelector('.trip[data-trip]'); return { top: b.getBoundingClientRect().top, text: b.innerText.split('\n')[0] }; });
  await pe.locator('[data-action="earlier"]').dispatchEvent('click'); // a tap, no scrolling into view first
  await pe.locator('.trip-item--new').first().waitFor();
  const atAfter = await pe.evaluate((text) => { const b = [...document.querySelectorAll('.trip[data-trip]')].find((x) => x.innerText.split('\n')[0] === text); return b && b.getBoundingClientRect().top; }, atBefore.text);
  assert.ok(Math.abs(atAfter - atBefore.top) <= 3, `the card stays (${atBefore.top} → ${atAfter})`);
  // B-034: no pill about the earlier trips, whether they are in sight or not.
  assert.equal(await pe.locator('.earlier-pill').count(), 0, 'no pill');

  // F-078: lines at the stops: rings from zoom 16, labels from 17 that never overlap.
  const pl = await newPage();
  await start(pl);
  await pl.locator('#locate').click();
  await pl.evaluate(() => window.__vilseMap.setZoom(16, { animate: false })); // F-103: locate keeps the zoom, so zoom in here
  await pl.waitForTimeout(600);
  await pl.locator('.stop-ring').first().waitFor({ timeout: 10000 });
  // F-079: one step further out the stops are small plain dots.
  await pl.locator('#zoom-out').click();
  await pl.locator('.stop-pin--small').first().waitFor({ timeout: 10000 });
  assert.equal(await pl.evaluate(() => window.__vilseZoom()), 15);
  assert.equal(await pl.locator('.stop-ring').count(), 0, 'no rings at 15');
  await pl.locator('#zoom-in').click();
  await pl.locator('.stop-ring').first().waitFor({ timeout: 10000 });
  await pl.locator('#zoom-in').click();
  await pl.waitForTimeout(1200);
  const lab = await pl.evaluate(() => [...document.querySelectorAll('.stop-lines')].map((el) => el.getBoundingClientRect()).map((r) => [r.left, r.top, r.right, r.bottom]));
  assert.ok(lab.length >= 1, 'labels at zoom 17');
  // B-030: every stop stays where it is (markers are placed absolutely, not stacked).
  assert.ok(await pl.evaluate(() => [...document.querySelectorAll('.stop-pin')].every((el) => getComputedStyle(el).position === 'absolute')));
  assert.ok(lab.every((a, i) => lab.every((b, j) => i === j || a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1])), 'no labels overlap');
  await pl.locator('#lines').click();
  await pl.locator('input[name="stop-lines"]').uncheck();
  assert.equal(await pl.locator('.stop-lines').count(), 0, 'turned off');
  assert.equal(await pl.evaluate(() => localStorage.getItem('vilse.stoplines')), '0');

  // F-075: a destination by link (Pocket Brain's "Res dit med Vilse").
  const pd = await newPage();
  const destAsks = [];
  pd.on('request', (r) => { if (r.url().startsWith(`${WORKER}/trip`)) destAsks.push(new URL(r.url()).searchParams); });
  await pd.goto(`${base}/#till=59.896000,17.635000&namn=Cachens%20namn&framme=2026-12-08T15:00`);
  await pd.locator('.trip').first().waitFor({ timeout: 15000 });
  assert.equal(await pd.url(), `${base}/`, 'the address is cleaned');
  assert.equal(await pd.locator('.head h2').first().innerText(), 'Till Cachens namn');
  assert.equal(destAsks.at(-1).get('searchForArrival'), '1', 'arrive by the time in the link');
  assert.equal(destAsks.at(-1).get('destCoordLat'), '59.896000');
  const pd2 = await newPage();
  await pd2.goto(`${base}/#till=999,17.6`);
  await pd2.locator('.message h2').waitFor({ timeout: 15000 });
  assert.equal(await pd2.locator('.message h2').innerText(), 'Länken gick inte att läsa');
  // B-027 / B-028 / F-076
  {
    const pl = await newPage();
    await start(pl);
    const bl = await pl.locator('#map').boundingBox();
    await pl.mouse.click(bl.x + bl.width / 2, bl.y + 80);
    await pl.locator('.trip').first().waitFor();
    await pl.locator('.trip').first().click();
    await pl.locator('[data-action="live"]').click();
    await pl.locator('.sw').first().waitFor();
    assert.equal(await pl.getByText('I appen: Biljett').count(), 0, 'no ticket help line');
    const pad = await pl.evaluate(() => {
      const sw = getComputedStyle(document.querySelector('.sw'));
      const now = document.querySelector('.it-row--now .it-c');
      const n = now ? getComputedStyle(now) : null;
      return { sw: parseFloat(sw.paddingTop), swb: parseFloat(sw.paddingBottom), now: n && [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft].map(parseFloat) };
    });
    assert.ok(pad.sw >= 8 && pad.swb >= 8, `.sw has vertical padding (${pad.sw})`);
    if (pad.now) assert.ok(pad.now.every((v) => v >= 8), `now-box padding ${pad.now}`);
    await pl.close();
  }

  assert.deepEqual(errors, []);
  console.log('browser checks passed');
} finally {
  await browser.close();
  server.close();
}
