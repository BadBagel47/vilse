import { GeoKit, mountGeoKitUI } from 'https://cdn.jsdelivr.net/gh/BadBagel47/geo-kit@v0.6.0/dist/index.js';
import { WORKER_URL } from './config.js';
import { parseResponse, distanceMeters, formatDuration, missedStatus } from './trips.js';
import { KIND_COLORS, DARK, DARK_PANEL, needsRing } from './colors.js';
import { parseCoords } from './coords.js';

const L = window.L;
const PRIVACY = 'Din position används bara för att söka resan och sparas inte.';
const TOO_CLOSE_M = 100;
const TIMEOUT_MS = 20000;

const $ = (sel) => document.querySelector(sel);
const panel = $('#panel');
const hint = $('#hint');
const content = $('#content');
const locateBtn = $('#locate');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Light or dark (F-024) ----------
const darkScheme = window.matchMedia('(prefers-color-scheme: dark)');
const isDark = () => darkScheme.matches;

// ---------- Map ----------
const map = L.map('map', { zoomControl: false, attributionControl: false }).setView([62.0, 15.0], 5);
L.control.attribution({ position: 'bottomleft', prefix: false }).addTo(map);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);

new ResizeObserver(() => {
  document.documentElement.style.setProperty('--panel-height', `${panel.offsetHeight}px`);
  map.invalidateSize({ pan: false });
}).observe(panel);

const meLayer = L.layerGroup().addTo(map);
const routeLayer = L.layerGroup().addTo(map);
let meDot = null;
let meRing = null;
let destMarker = null;

const destIcon = L.divIcon({
  className: 'dest-pin',
  iconSize: [34, 44],
  iconAnchor: [17, 42],
  html: '<svg viewBox="0 0 34 44" aria-hidden="true"><path d="M17 1C8.2 1 1 8 1 16.8 1 28.5 17 43 17 43s16-14.5 16-26.2C33 8 25.8 1 17 1z" fill="#0f766e" stroke="#fff" stroke-width="2"/><circle cx="17" cy="16.5" r="6" fill="#fff"/></svg>',
});

// ---------- State ----------
const state = {
  fix: null,          // latest GPS fix from geo-kit
  locStatus: 'off',
  dest: null,         // { lat, lon }
  trips: null,
  selected: null,
  pending: false,     // destination set while waiting for GPS
  request: 0,         // id of the latest search, to drop stale answers
  centered: false,
};

// ---------- GPS via geo-kit ----------
const kit = new GeoKit({ heading: false });
mountGeoKitUI(kit, {
  lang: 'sv',
  noGps: 'warn',
  waitForFix: false,
  barPosition: 'top',
  theme: { accent: '#0f766e', z: '2000' },
  texts: {
    app: 'Vilse',
    introBody: '{app} visar hur du åker kollektivt dit du trycker på kartan. Appen använder:',
    introLocation: 'Plats, som startpunkt för resan.',
    introPrivacy: PRIVACY,
    desktopBody: '{app} fungerar bäst i en telefon med GPS. Här kan du ändå titta på kartan.',
    noGpsBody: 'Den vet bara ungefär var du är (±{accuracy} m), utifrån wifi eller internetanslutningen. Resorna utgår från den ungefärliga positionen.',
  },
});

kit.subscribe(() => {
  const { location } = kit.getState();
  state.locStatus = location.status;
  if (location.fix && location.fix !== state.fix) {
    state.fix = location.fix;
    showMe(location.fix);
    if (state.pending && state.dest) search();
    checkMissed();
  }
  if (!location.fix && (location.status === 'denied' || location.status === 'blocked' || location.status === 'unsupported' || location.status === 'insecure') && state.pending) {
    renderNoGps();
  }
});

function showMe(fix) {
  const ll = [fix.lat, fix.lon];
  if (!meDot) {
    meRing = L.circle(ll, { radius: fix.accuracy, color: '#2563eb', weight: 1, opacity: 0.4, fillOpacity: 0.12, interactive: false }).addTo(meLayer);
    meDot = L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1, interactive: false }).addTo(meLayer);
  } else {
    meDot.setLatLng(ll);
    meRing.setLatLng(ll).setRadius(fix.accuracy);
  }
  locateBtn.hidden = false;
  if (!state.centered && !state.dest) {
    state.centered = true;
    map.setView(ll, 15);
  }
}

locateBtn.addEventListener('click', () => {
  if (state.fix) map.setView([state.fix.lat, state.fix.lon], Math.max(map.getZoom(), 15));
});

// ---------- Destination ----------
function setDest(dest) {
  state.dest = dest;
  if (!destMarker) destMarker = L.marker([dest.lat, dest.lon], { icon: destIcon, keyboard: false, interactive: false }).addTo(map);
  else destMarker.setLatLng([dest.lat, dest.lon]);
  search();
}

map.on('click', (e) => setDest({ lat: e.latlng.lat, lon: e.latlng.lng }));

function clearAll() {
  state.request++;
  state.dest = null;
  state.trips = null;
  state.selected = null;
  state.pending = false;
  routeLayer.clearLayers();
  if (destMarker) { destMarker.remove(); destMarker = null; }
  content.hidden = true;
  content.innerHTML = '';
  hint.hidden = false;
}

// ---------- Search ----------
async function search({ notice = null } = {}) {
  const id = ++state.request;
  state.trips = null;
  state.selected = null;
  state.notice = notice;
  routeLayer.clearLayers();

  if (!state.fix) {
    state.pending = true;
    const blocked = ['denied', 'blocked', 'unsupported', 'insecure'].includes(state.locStatus);
    return blocked ? renderNoGps() : renderWaitingForGps();
  }
  state.pending = false;

  const from = { lat: state.fix.lat, lon: state.fix.lon };
  if (distanceMeters(from, state.dest) < TOO_CLOSE_M) return renderTooClose();
  if (!WORKER_URL) return renderMessage({ error: true, title: 'Reseplaneraren är inte uppkopplad än', text: 'Appen är klar men kopplingen till Trafiklab är inte inställd. Följ stegen du har fått för att slå på den.' });

  renderLoading();
  const url = new URL('/trip', WORKER_URL);
  url.search = new URLSearchParams({
    originCoordLat: from.lat.toFixed(6),
    originCoordLong: from.lon.toFixed(6),
    destCoordLat: state.dest.lat.toFixed(6),
    destCoordLong: state.dest.lon.toFixed(6),
  });

  let body;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
    body = await res.json().catch(() => null);
    if (!body) throw Object.assign(new Error(`HTTP ${res.status}`), { type: res.ok ? 'server' : 'server', code: `HTTP ${res.status}` });
    if (!res.ok && !body.errorCode && !body.error) throw Object.assign(new Error(`HTTP ${res.status}`), { type: 'server', code: `HTTP ${res.status}` });
    const trips = parseResponse(body, 3);
    if (id !== state.request) return;
    state.trips = trips;
    renderList();
    fitToTrip(null);
  } catch (err) {
    if (id !== state.request) return;
    renderError(err);
  }
}

// ---------- Missed departure (F-021) ----------
// While trips are shown, look every half minute (and when the page wakes up) whether the
// first vehicle has left without you; if so, search again from where you are.
const MISSED_CHECK_MS = 30000;
const MIN_AUTO_GAP_MS = 90000;
let lastAutoSearch = 0;

function checkMissed() {
  if (!state.trips || !state.dest || document.visibilityState === 'hidden') return;
  const trip = state.selected != null ? state.trips[state.selected] : state.trips[0];
  if (!trip || missedStatus(trip, state.fix, new Date()) !== 'missed') return;
  if (Date.now() - lastAutoSearch < MIN_AUTO_GAP_MS) return;
  lastAutoSearch = Date.now();
  const first = trip.rides[0];
  const notice = state.selected != null
    ? `Du hann inte med ${first.label} kl. ${first.time}. Här är nya förslag.`
    : `${first.label} kl. ${first.time} har redan gått. Här är nya förslag.`;
  search({ notice });
}
setInterval(checkMissed, MISSED_CHECK_MS);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkMissed(); });

// ---------- Rendering ----------
function show(html) {
  hint.hidden = true;
  content.hidden = false;
  content.innerHTML = html;
  panel.scrollTop = 0;
}

const closeButton = '<button class="icon-btn" type="button" data-action="close" aria-label="Stäng och ta bort resmålet"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></button>';
const backButton = '<button class="icon-btn" type="button" data-action="back" aria-label="Tillbaka till alla resor"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>';

function renderLoading() {
  show(`<div class="status"><span class="spinner" aria-hidden="true"></span><p>Söker resor…</p></div>`);
}

function renderWaitingForGps() {
  show(`<div class="message"><div class="status"><span class="spinner" aria-hidden="true"></span><h2>Väntar på din position</h2></div>
    <p>Resan söks automatiskt när GPS:en har hittat dig. Gå gärna ut i det fria.</p>
    <div class="actions"><button class="btn" type="button" data-action="close">Avbryt</button></div></div>`);
}

function renderNoGps() {
  renderMessage({
    error: true,
    title: 'Ingen GPS-position',
    text: 'Appen får inte veta var du är, så den kan inte söka en resa. Tillåt plats för sidan i webbläsaren (hänglåset bredvid adressen → Behörigheter → Plats) och ladda om sidan.',
    retry: false,
  });
}

function renderTooClose() {
  renderMessage({ title: 'Du är nästan framme', text: 'Resmålet ligger bara ett par minuters promenad bort. Tryck längre bort på kartan för att söka en resa.', retry: false });
}

function renderError(err) {
  const type = err?.type || (err?.name === 'TimeoutError' || err?.name === 'TypeError' || err?.name === 'AbortError' ? 'network' : 'server');
  const texts = {
    noTrip: ['Ingen resa hittades', 'Det finns ingen kollektivtrafik dit just nu, eller så är det för långt till närmaste hållplats. Prova en annan plats eller sök igen senare.'],
    tooClose: ['Du är nästan framme', 'Start och mål ligger för nära varandra för en resa. Tryck längre bort på kartan.'],
    network: ['Ingen kontakt med reseplaneraren', 'Kontrollera att du är uppkopplad mot internet och försök igen.'],
    quota: ['För många sökningar just nu', 'Trafiklabs gräns för sökningar är nådd. Vänta en stund och försök igen.'],
    setup: ['Reseplaneraren är inte rätt inställd', 'Kopplingen till Trafiklab tar inte emot nyckeln. Nyckeln behöver kontrolleras.'],
    server: ['Reseplaneraren svarade med ett fel', 'Försök igen om en stund.'],
  };
  const [title, text] = texts[type] || texts.server;
  renderMessage({ error: type !== 'noTrip' && type !== 'tooClose', title, text, code: err?.code, retry: type !== 'tooClose' });
}

function renderMessage({ error = false, title, text, code, retry = true }) {
  show(`<div class="message${error ? ' message--error' : ''}"><div class="head"><h2>${esc(title)}</h2>${closeButton}</div>
    <p>${esc(text)}</p>${code ? `<p class="trip-meta">Felkod: ${esc(code)}</p>` : ''}
    ${retry ? '<div class="actions"><button class="btn btn--primary" type="button" data-action="retry">Försök igen</button></div>' : ''}</div>`);
}

function badge(v) {
  return `<span class="badge" style="background:${esc(v.color)};color:${esc(v.text)}">${esc(v.label)}</span>`;
}

// A bar per trip: walks, rides and waits in proportion to their time. The same facts are
// in the text next to it, so screen readers skip it.
function timeline(t) {
  if (!t.timeline.length) return '';
  const parts = t.timeline.map((p) => {
    const ride = p.type === 'ride';
    const text = ride && p.share >= 0.12 ? esc(p.label) : '';
    return `<span class="tl tl--${p.type}" style="flex-grow:${p.share.toFixed(3)}${ride ? `;background:${esc(p.color)};color:${esc(p.text)}` : ''}">${text}</span>`;
  }).join('');
  return `<span class="timeline" aria-hidden="true">${parts}</span>`;
}

// UL publishes no link to the ticket screen, so this opens the UL app (Android) or its
// App Store page (iPhone); the user then taps Biljett → Köp biljett.
const UL_PLAY = 'https://play.google.com/store/apps/details?id=se.ul.app';
const UL_APPSTORE = 'https://apps.apple.com/se/app/ul/id885812551';
const UL_WEB = 'https://www.ul.se/biljetter/sa-har-koper-du-biljett/ul-appen/';

function ulTicketLink() {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) {
    return { href: `intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=se.ul.app;S.browser_fallback_url=${encodeURIComponent(UL_PLAY)};end`, newTab: false };
  }
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return { href: UL_APPSTORE, newTab: true };
  return { href: UL_WEB, newTab: true };
}

function ticketButton(t) {
  if (!t.vehicles.some((v) => /^UL$/i.test(v.operator))) return '';
  const { href, newTab } = ulTicketLink();
  return `<div class="ticket"><a class="btn btn--ticket" href="${esc(href)}"${newTab ? ' target="_blank" rel="noopener"' : ''}>Köp biljett i UL-appen</a>
    <p class="trip-meta">I appen: Biljett → Köp biljett.</p></div>`;
}

function transfersText(n) {
  return n === 0 ? 'inga byten' : n === 1 ? '1 byte' : `${n} byten`;
}

function dayNote(trip) {
  const today = new Date();
  const d = trip.dep;
  if (!d || d.toDateString() === today.toDateString()) return '';
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  return d.toDateString() === tomorrow.toDateString() ? ' i morgon' : ` ${d.toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' })}`;
}

function renderList() {
  const items = state.trips.map((t, i) => `<li><button class="trip" type="button" data-trip="${i}">
      <span class="trip-times"><strong>${esc(t.depTime)} → ${esc(t.arrTime)}${esc(dayNote(t))}</strong><span>${esc(formatDuration(t.minutes))}</span></span>
      <span class="badges">${t.vehicles.length ? t.vehicles.map(badge).join('') : '<span class="badge badge--walk">Gå hela vägen</span>'}</span>
      ${timeline(t)}
      <span class="trip-meta">${t.vehicles.length ? esc(transfersText(t.changes)) : ''}</span>
    </button></li>`).join('');
  show(`<div class="head"><h2>Resor dit</h2>
      <button class="icon-btn" type="button" data-action="retry" aria-label="Sök igen från där du är nu"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      ${closeButton}</div>
    ${state.notice ? `<p class="notice" role="status">${esc(state.notice)}</p>` : ''}
    <ul class="trips">${items}</ul><p class="privacy">${esc(PRIVACY)}</p>`);
}

// A ring around a step dot that would not show against the panel.
function ring(color) {
  const panelColor = isDark() ? DARK_PANEL : '#ffffff';
  if (!needsRing(color, panelColor)) return '';
  return `;box-shadow:0 0 0 2px ${isDark() ? '#eef1f5' : DARK}`;
}

function renderDetail(i) {
  const t = state.trips[i];
  state.selected = i;
  const steps = t.steps.map((s) => `<li class="step step--${s.kind}">
      <span class="step-dot"${s.vehicle ? ` style="background:${esc(s.vehicle.color)}${ring(s.vehicle.color)}"` : ''}></span>
      <div><div class="step-title">${esc(s.title)}</div>${s.detail ? `<div class="step-detail">${esc(s.detail)}</div>` : ''}</div></li>`).join('');
  show(`<div class="head">${backButton}<h2>${esc(t.depTime)} → ${esc(t.arrTime)}${esc(dayNote(t))}</h2>${closeButton}</div>
    <p class="summary">${esc(formatDuration(t.minutes))}${t.vehicles.length ? ` · ${esc(transfersText(t.changes))}` : ''}</p>
    ${timeline(t)}
    <ol class="steps">${steps}</ol>${ticketButton(t)}`);
  drawTrip(t);
}

// ---------- Route drawing ----------
// Rides get a casing so every colour shows on every map ground: dark on the light map
// (B-003), light on the darkened map (F-024).

// A small text tag on the map (line name or transfer time). Not clickable: it only labels.
function mapTag(latlng, html, cls) {
  L.marker(latlng, {
    icon: L.divIcon({ className: `map-tag-anchor ${cls}`, iconSize: [0, 0], html }),
    interactive: false,
    keyboard: false,
  }).addTo(routeLayer);
}

// The point halfway along a line, measured in metres.
function midpoint(points) {
  const d = [0];
  for (let i = 1; i < points.length; i++) d.push(d[i - 1] + distanceMeters(points[i - 1], points[i]));
  const half = d[d.length - 1] / 2;
  const i = Math.max(1, d.findIndex((x) => x >= half));
  const a = points[i - 1];
  const b = points[i];
  const f = d[i] > d[i - 1] ? (half - d[i - 1]) / (d[i] - d[i - 1]) : 0;
  return [a.lat + (b.lat - a.lat) * f, a.lon + (b.lon - a.lon) * f];
}

function drawTrip(trip) {
  routeLayer.clearLayers();
  for (const s of trip.shapes) {
    const latlngs = s.points.map((p) => [p.lat, p.lon]);
    const color = s.walk ? (isDark() ? '#9aa3af' : KIND_COLORS.walk) : s.color;
    if (!s.walk) L.polyline(latlngs, { color: isDark() ? '#ffffff' : DARK, weight: 9, opacity: isDark() ? 0.85 : 0.75, interactive: false }).addTo(routeLayer);
    L.polyline(latlngs, {
      color,
      weight: s.walk ? 4 : 6,
      dashArray: s.walk ? '2 8' : null,
      lineCap: 'round',
      interactive: false,
    }).addTo(routeLayer);
    if (!s.walk) {
      for (const p of [latlngs[0], latlngs[latlngs.length - 1]]) {
        L.circleMarker(p, { radius: 5, color, weight: 3, fillColor: '#fff', fillOpacity: 1, interactive: false }).addTo(routeLayer);
      }
    }
  }
  for (const s of trip.shapes) {
    if (s.walk || !s.label) continue;
    mapTag(midpoint(s.points), `<span class="map-tag" style="background:${esc(s.color)};color:${esc(s.text)}">${esc(s.label)}</span>`, 'map-tag--line');
  }
  for (const x of trip.transfers) {
    if (x.minutes == null) continue;
    mapTag([x.point.lat, x.point.lon], `<span class="map-tag map-tag--change">Byte ${x.minutes} min${x.walk ? ', gå' : ''}</span>`, 'map-tag--side');
  }
  fitToTrip(trip);
}

function fitToTrip(trip) {
  const pts = [];
  if (state.fix) pts.push([state.fix.lat, state.fix.lon]);
  if (state.dest) pts.push([state.dest.lat, state.dest.lon]);
  if (trip) for (const s of trip.shapes) for (const p of s.points) pts.push([p.lat, p.lon]);
  if (pts.length < 2) return;
  // The panel has just changed height: measure the map again before fitting.
  map.invalidateSize({ pan: false });
  map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 17 });
}

// ---------- Coordinates (F-022) ----------
function renderCoords(value = '', error = '') {
  show(`<form class="coords" novalidate>
      <div class="head"><h2>Koordinater för resmålet</h2>${closeButton}</div>
      <label for="coord-input">Skriv eller klistra in koordinater</label>
      <input id="coord-input" name="coords" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false"
        placeholder="N 59° 51.123 E 017° 38.456" value="${esc(value)}"${error ? ' aria-invalid="true" aria-describedby="coord-error"' : ''}>
      <p class="trip-meta">Även 59.85205, 17.64093 och länkar från kartappar fungerar.</p>
      ${error ? `<p id="coord-error" class="coord-error" role="alert">${esc(error)}</p>` : ''}
      <div class="actions"><button class="btn btn--primary" type="submit">Sök resa dit</button></div>
    </form>`);
  const input = $('#coord-input');
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

content.addEventListener('input', (e) => {
  if (e.target.id !== 'coord-input') return;
  e.target.removeAttribute('aria-invalid');
  $('#coord-error')?.remove();
});

content.addEventListener('submit', (e) => {
  if (!e.target.matches('form.coords')) return;
  e.preventDefault();
  const value = $('#coord-input').value;
  const pos = parseCoords(value);
  if (!pos) return renderCoords(value, 'Hittar inga koordinater i texten. Exempel: N 59° 51.123 E 017° 38.456');
  setDest(pos);
});

darkScheme.addEventListener('change', () => {
  if (state.trips && state.selected != null) renderDetail(state.selected);
});

// ---------- Panel actions ----------
panel.addEventListener('click', (e) => {
  const tripBtn = e.target.closest('[data-trip]');
  if (tripBtn) return renderDetail(Number(tripBtn.dataset.trip));
  const action = e.target.closest('[data-action]')?.dataset.action;
  if (action === 'close') clearAll();
  else if (action === 'coords') renderCoords();
  else if (action === 'retry') search();
  else if (action === 'back') {
    state.selected = null;
    routeLayer.clearLayers();
    renderList();
    fitToTrip(null);
  }
});
