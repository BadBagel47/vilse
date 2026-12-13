import { GeoKit, mountGeoKitUI } from 'https://cdn.jsdelivr.net/gh/BadBagel47/geo-kit@v0.8.0/dist/index.js';
import { WORKER_URL } from './config.js';
import { parseResponse, parseTrip, vehicle as legVehicle, toDate, distanceMeters, formatDuration, missedStatus, changeInfo, MODE_KIND, MODES } from './trips.js';
import { DARK, DARK_PANEL, needsRing, vehicleColor, labelColors } from './colors.js';
import { parseCoords, formatDDM } from './coords.js';
import { walkRoute } from './walk.js';
import { icon } from './icons.js';
import { liveStatus, alternatives, inText } from './live.js';
import { unlock, alertNow, keepScreenOn, screenLockSupported, swedishVoice, chime, vibrate, speak } from './alert.js';
import { readTransit, filterStations, cluster, GROUPS } from './stops.js';
import { decodeShapes, rideAlong, rideMatch, readTripIds, busesFor } from './shapes.js';
import { readPlatforms, stationAt, platformAt, platformPos } from './platforms.js';
import { validShared, encodeShare, decodeShare, shareFromTrip, blocksOf, matchBlock, pickArriveBy, pickFirstAfter, trimWalks, legDep, legArr, near as nearPlace, sharedTimes, rideStops, withSameRide } from './share.js';
import { getShortWalk, setShortWalk, getTipsSeen, setTipsSeen, getLastSearch, setLastSearch, getRecent, addRecent, removeRecent, clearRecent, getNearOn, setNearOn, getStopLines, setStopLines, getListDetails, setListDetails, getMapStyle, setMapStyle, getTheme, setTheme, getTrips, setTrips, getStopChoice, setStopChoice, getWalkTimes, setWalkTimes, getShowTimes, setShowTimes, getAlertOn, setAlertOn, getChgExtra, setChgExtra, getBatterySaver, setBatterySaver, getMapView, setMapView } from './store.js';
import { nextOccurrence, describeWhen, describeSearchTime, describeDate, dateChoices, validateTrip, newId, swedishNow, DATE_RE, TIME_RE } from './saved.js';

const L = window.L;
const PRIVACY = 'Din position används bara för att söka resor och avgångar nära dig, och sparas inte.';
const TOO_CLOSE_M = 100;
const TIMEOUT_MS = 20000;

const $ = (sel) => document.querySelector(sel);
const panel = $('#panel');
const hint = $('#hint');
const content = $('#content');
const sheetBody = $('#sheet-body');
const homeSearch = $('#home-search');
const locateBtn = $('#locate');
// Zoom buttons (owner, 2026-12-10): one whole step around the middle of the map.
$('#zoom-in').addEventListener('click', () => { if (state.live?.follow) pauseFollow(); map.zoomIn(1); });
$('#zoom-out').addEventListener('click', () => { if (state.live?.follow) pauseFollow(); map.zoomOut(1); });

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  // WEB.md 5: a number and its unit stay on one line ("12 min", "300 m", "1 h").
  .replace(/(\d) (min|h|m|km|kr|s)(?![\wåäö])/g, '$1\u00a0$2');
// WEB.md 4: an arrow drawn as an icon, centred on the text (a text arrow sits too high or low
// depending on the phone's font), with words for screen readers.
const arrowSvg = '<svg class="icon-inline" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const arrow = (say = 'till') => `${arrowSvg}<span class="sr-only"> ${say} </span>`;
// Already escaped text: its " → " as the icon.
const arrows = (html, say) => html.replace(/ → /g, ` ${arrow(say)} `);

// ---------- Light or dark (F-024, F-026) ----------
const darkScheme = window.matchMedia('(prefers-color-scheme: dark)');
let themeChoice = getTheme(); // 'auto' follows the phone
const isDark = () => themeChoice === 'dark' || (themeChoice === 'auto' && darkScheme.matches);
const themeMeta = document.querySelector('meta[name="theme-color"]');
function applyTheme() {
  document.documentElement.classList.toggle('theme-dark', isDark());
  themeMeta?.setAttribute('content', isDark() ? '#16191e' : '#0f766e');
}
applyTheme();

// ---------- Map ----------
// F-102: the map opens where it was left (kept on the phone), else all of Sweden.
const savedView = getMapView();
const map = L.map('map', { zoomControl: false, attributionControl: false, doubleClickZoom: false })
  .setView(savedView ? [savedView.lat, savedView.lon] : [62.0, 15.0], savedView ? savedView.z : 5);
let viewSaveTimer = null;
let viewTouched = false;
map.getContainer().addEventListener('pointerdown', () => { viewTouched = true; }, { once: true });
map.on('moveend', () => {
  clearTimeout(viewSaveTimer);
  viewSaveTimer = setTimeout(() => { const c = map.getCenter(); setMapView(c.lat, c.lng, map.getZoom()); }, 800);
});
L.control.attribution({ position: 'bottomleft', prefix: false }).addTo(map);
const osmTiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);

// The map buttons sit above the panel, and the map is fitted to what shows above it. Not while
// the panel slides (B-044): then once, when it has settled.
// F-099: on a wide screen the panel is a side panel beside the map (CSS), not a sheet.
const wideMq = window.matchMedia('(min-width: 900px)');
const wide = () => wideMq.matches;
const mapLeft = () => (wide() ? panel.offsetWidth + 16 : 0); // the part of the map the side panel covers
function panelResized() {
  document.documentElement.style.setProperty('--panel-height', `${wide() ? 0 : panel.offsetHeight}px`);
  map.invalidateSize({ pan: false });
  // F-102: while the page settles, the remembered place stays in the middle of the map
  if (savedView && !viewTouched && performance.now() < 3000) map.setView([savedView.lat, savedView.lon], savedView.z, { animate: false });
}
new ResizeObserver(() => { if (!sheet.tall) panelResized(); }).observe(panel);

// ---------- The panel as a sheet (F-046) ----------
// Three heights: 'peek' (a strip), 'half' (half the screen, or less when the view is short)
// and 'full'; null fits the content (the start view). Drag the handle, or tap it.
const sheetGrip = $('#sheet-grip');
const sheetHandle = $('#sheet-handle');
const SHEET_LABEL = { peek: 'liten', half: 'halv', full: 'hel' };
const sheet = { mode: null };
// The top safe area (a notch or a status bar drawn over the page), from a probe element.
let safeProbe = null;
function safeTop() {
  if (!safeProbe) {
    safeProbe = document.createElement('div');
    safeProbe.style.cssText = 'position:fixed;top:0;left:0;width:0;visibility:hidden;pointer-events:none;height:env(safe-area-inset-top, 0px)';
    document.body.append(safeProbe);
  }
  return safeProbe.offsetHeight || 0;
}
function sheetHeights() {
  // B-045: the page's own height (100dvh), rounded up: in a browser tab it can be a fraction
  // of a pixel more than the window's inner height, which left a hairline of map at the top.
  const vh = Math.ceil($('#app').getBoundingClientRect().height) || window.innerHeight;
  // The view's own height (not the body's, which is never smaller than the panel).
  const pad = parseFloat(getComputedStyle(sheetBody).paddingBottom) || 0;
  const natural = sheetHandle.offsetHeight + (hint.hidden ? content : hint).offsetHeight + pad;
  // F-065 (Q44): the start view starts small: the search field and the chips, more map.
  const homePeek = () => {
    const quick = $('#home-quick'); // (the start view's own constant is set up further down)
    const last = !quick.hidden && quick.offsetHeight ? quick : hint.querySelector('form.search');
    return last.offsetTop + last.offsetHeight + 14; // offsetTop counts from the panel, handle included
  };
  const peek = !hint.hidden ? Math.min(natural, homePeek()) : Math.min(132, natural);
  // F-090 (Q63): the highest step goes all the way up, below the phone's status bar.
  const top = vh - safeTop();
  // B-041: a view with a form (the time, a saved trip, sharing, settings) opens tall enough
  // for the whole form with its buttons, up to the top; other views at half as before.
  const form = hint.hidden && !!content.querySelector('form.timeform, form.tripform, form.shareform, input[name="theme"]');
  const half = Math.max(peek, Math.min(form ? top : Math.round(vh * 0.5), natural));
  const full = Math.max(half, top);
  return { peek, half, full };
}
// B-044: the panel moves by sliding (a transform: no new layout of the page or the map while it
// moves). It is laid out at the taller of the two heights, reaching over the map by the
// difference (a negative top margin, so the map keeps its size), and slid down to show the
// height wanted; the real height is set once, at the end.
const SLIDE_MS = 220;
const visual = () => {
  if (!sheet.tall) return panel.offsetHeight;
  const t = getComputedStyle(panel).transform; // mid-slide: where it is now, not where it goes
  return t && t !== 'none' ? sheet.tall - new DOMMatrixReadOnly(t).m42 : sheet.vis;
};
// `low`: the lowest height it will show; the map is sized down to there once, at the start,
// so the map (not the page's grey) shows wherever the panel goes.
function layTall(tall, from, low = from) {
  panel.style.marginTop = '';
  const base = parseFloat(getComputedStyle(panel).marginTop) || 0; // B-046: the corners' overlap
  sheet.tall = tall;
  sheet.vis = from;
  document.documentElement.classList.add('sheet-moving');
  panel.style.height = `${tall}px`;
  panel.style.marginTop = `${base - (tall - low)}px`;
  panel.style.transform = `translateY(${tall - from}px)`;
  if (low < from) map.invalidateSize({ pan: false });
}
function showHeight(h) {
  if (!sheet.tall) return; // settled meanwhile (a new view): the next slide starts from there
  sheet.vis = h;
  panel.style.transform = `translateY(${sheet.tall - h}px)`;
}
function settle(h, final = true) {
  clearTimeout(sheet.slideTimer);
  const was = sheet.tall;
  sheet.tall = 0;
  panel.classList.remove('sheet--slide');
  panel.style.transform = '';
  panel.style.marginTop = '';
  panel.style.height = h == null ? '' : `${h}px`;
  document.documentElement.classList.remove('sheet-moving');
  if (was) panelResized();
  if (final && sheet.refollow) { sheet.refollow = false; refollow(); } // F-090: the map shows again
  if (final && was && sheet.mode !== 'full' && typeof updateVehicles === 'function') updateVehicles(); // F-095: buses at once
}
function slideTo(h) {
  if (sheet.tall && sheet.slideTimer && Math.abs(sheet.vis - h) < 2) return; // already going there
  clearTimeout(sheet.slideTimer);
  sheet.slideTimer = 0;
  const from = visual();
  if (h == null || window.matchMedia('(prefers-reduced-motion: reduce)').matches || !panel.offsetHeight || Math.abs(from - h) < 2) { settle(h); return; }
  settle(from, false);
  layTall(Math.max(from, h), from, Math.min(from, h));
  void panel.offsetHeight; // the start position is drawn before the slide begins
  panel.classList.add('sheet--slide');
  showHeight(h);
  // The view may have changed size meanwhile: settle at its height for the mode then.
  sheet.slideTimer = setTimeout(() => { sheet.slideTimer = 0; settle(sheet.mode ? sheetHeights()[sheet.mode] : h); }, SLIDE_MS + 30);
}
function setSheet(mode, { animate = true, say = false } = {}) {
  const wasFull = sheet.mode === 'full';
  sheet.mode = mode;
  if (wide()) { // F-099: a side panel has no heights
    document.documentElement.classList.remove('sheet-full');
    settle(null);
    return;
  }
  // F-090: the map was hidden under the panel: once it shows again, follow mode places it.
  if (wasFull && mode !== 'full' && state.live && content.querySelector('.live')) sheet.refollow = true; // placed when it settles
  document.documentElement.classList.toggle('sheet-full', mode === 'full');
  if (mode === 'full' && typeof closeMapMenu === 'function' && !$('#map-menu').hidden) closeMapMenu();
  if (say && mode) announce(`Panelen: ${SHEET_LABEL[mode]} höjd`, { force: true });
  panel.classList.toggle('sheet--set', !!mode);
  const h = mode ? sheetHeights()[mode] : null;
  if (animate && !sheet.drag) slideTo(h); else settle(h);
  const now = mode ? SHEET_LABEL[mode] : 'efter innehållet';
  const next = mode === 'half' || !mode ? 'hel' : 'halv';
  sheetGrip.setAttribute('aria-label', `Panelens höjd: ${now}. Tryck för ${next} höjd.`);
}
// The view's own height can change (more trips, a message): keep 'half' fitted to it.
new ResizeObserver(() => {
  if (sheet.mode === 'half' && !sheet.drag && !sheet.tall) panel.style.height = `${sheetHeights().half}px`;
}).observe(content);
// (the start view fits its content by itself; in 'half' it is refitted the same way)
new ResizeObserver(() => {
  if (sheet.drag || sheet.tall || hint.hidden) return;
  if (sheet.mode === 'half') panel.style.height = `${sheetHeights().half}px`;
  if (sheet.mode === 'peek') panel.style.height = `${sheetHeights().peek}px`;
}).observe(hint);
window.addEventListener('resize', () => { if (sheet.mode && !sheet.drag) setSheet(sheet.mode, { animate: false }); });
wideMq.addEventListener('change', () => { setSheet(sheet.mode || 'peek', { animate: false }); panelResized(); });

sheetHandle.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || sheet.drag) return; // a second finger does not take over
  const from = visual();
  sheet.drag = { y: e.clientY, h: from, t: performance.now(), moved: false, lastY: e.clientY, lastT: performance.now(), v: 0, frame: 0 };
  sheetHandle.setPointerCapture(e.pointerId);
});
sheetHandle.addEventListener('pointermove', (e) => {
  const d = sheet.drag;
  if (!d) return;
  const dy = e.clientY - d.y;
  if (!d.moved && Math.abs(dy) <= 6) return;
  if (!d.moved) {
    // B-044: laid out once at the top height, then only slid while the finger moves.
    d.moved = true;
    d.full = sheetHeights().full;
    settle(d.h, false);
    panel.classList.add('sheet--set');
    layTall(Math.max(d.full, d.h), d.h, 64);
  }
  const now = performance.now();
  d.v = (e.clientY - d.lastY) / Math.max(1, now - d.lastT); // px per ms, down is positive
  d.lastY = e.clientY;
  d.lastT = now;
  d.want = Math.max(64, Math.min(d.full, d.h - dy));
  if (!d.frame) d.frame = requestAnimationFrame(() => { d.frame = 0; if (sheet.drag === d) showHeight(d.want); }); // at most once a frame
});
function endDrag(e) {
  const d = sheet.drag;
  if (!d) return;
  sheet.drag = null;
  if (d.frame) cancelAnimationFrame(d.frame);
  if (!d.moved) return; // a tap: the click handler below
  e.preventDefault();
  const h = d.want ?? d.h;
  sheet.vis = h;
  const hs = sheetHeights();
  const order = ['peek', 'half', 'full'];
  let mode;
  if (Math.abs(d.v) > 0.5) {
    // A flick goes one step in its direction from where the finger left it.
    const above = order.filter((m) => hs[m] > h + 4);
    const below = order.filter((m) => hs[m] < h - 4);
    mode = d.v < 0 ? (above[0] || 'full') : (below[below.length - 1] || 'peek');
  } else {
    mode = order.reduce((a, m) => (Math.abs(hs[m] - h) < Math.abs(hs[a] - h) ? m : a), 'half');
  }
  setSheet(mode, { say: true });
  sheet.liveFull = false; // a height chosen by hand stays
  sheet.justDragged = Date.now();
}
sheetHandle.addEventListener('pointerup', endDrag);
sheetHandle.addEventListener('pointercancel', endDrag);
// On the handle, not the grip: with the pointer captured, the click lands on the handle.
sheetHandle.addEventListener('click', () => {
  if (Date.now() - (sheet.justDragged || 0) < 300) return;
  setSheet(sheet.mode === 'half' || !sheet.mode ? 'full' : 'half', { say: true });
});
sheetGrip.addEventListener('keydown', (e) => {
  const order = ['peek', 'half', 'full'];
  const i = order.indexOf(sheet.mode || 'half');
  if (e.key === 'ArrowUp') { e.preventDefault(); setSheet(order[Math.min(2, i + 1)], { say: true }); }
  if (e.key === 'ArrowDown') { e.preventDefault(); setSheet(order[Math.max(0, i - 1)], { say: true }); }
});
setSheet('peek', { animate: false });

// The phone's keyboard covers the bottom of the page: while it is up, the app fits above it,
// so the search field and its suggestions stay visible (F-048).
if (window.visualViewport) {
  const vv = window.visualViewport;
  const appEl = $('#app');
  const fitKeyboard = () => {
    const up = window.innerHeight - vv.height > 120;
    appEl.style.height = up ? `${Math.round(vv.height)}px` : '';
    appEl.style.top = up ? `${Math.round(vv.offsetTop)}px` : '';
  };
  vv.addEventListener('resize', fitKeyboard);
  vv.addEventListener('scroll', fitKeyboard);
}

const meLayer = L.layerGroup().addTo(map);
const linesLayer = L.layerGroup().addTo(map);
const stopsLayer = L.layerGroup().addTo(map);
const boardLayer = L.layerGroup().addTo(map); // the chosen stop and its platforms (B-022, F-071)
let boardMarked = null;
let boardMarkToken = 0;
let boardView = null; // { before, set } while zoomed in to a board's platforms
const BOARD_ZOOM = 18;
const routeLayer = L.layerGroup().addTo(map);
const vehiclesLayer = L.layerGroup().addTo(map);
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
  destLabel: '',      // name of the destination, or its coordinates
  when: null,         // null = leave now, else { mode: 'dep'|'arr', date, time } (F-009)
  results: null,      // last name search (F-010)
  trips: null,
  selected: null,
  pending: false,     // destination set while waiting for GPS
  request: 0,         // id of the latest search, to drop stale answers
  centered: false,
};

// ---------- GPS via geo-kit ----------
// F-059 (Q42): the compass on, to show which way you face as a cone on your dot. The map
// itself is not turned (Leaflet cannot rotate it).
const kit = new GeoKit({ heading: window.__vilseNoCompass ? false : 'map' }); // the browser test has no compass
// F-098 (geo-kit F-033): the compass is a quiet extra (the cone on your dot): no compass
// cards, calibration or "hold the phone flatter" bars in a trip planner.
mountGeoKitUI(kit, {
  compassUi: false,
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
    // B-011: calmer words when the position is uncertain.
    // B-017: kept on one line (no-break spaces).
    // B-042: one short line each, so the bar fits its text.
    barWeak: 'Osäker\u00a0position\u00a0(±{accuracy}\u00a0m)',
    barStale: 'Söker GPS igen…',
    barCoarse: 'Ungefärlig\u00a0position\u00a0(±{accuracy}\u00a0m)',
    waitingBody: 'Det kan ta upp till en minut. Det går fortare utomhus.',
  },
});

kit.subscribe(() => {
  const { location, direction, compass } = kit.getState();
  showHeading(direction, compass, false);
  state.locStatus = location.status;
  document.documentElement.classList.toggle('gps-rest', location.status === 'standby'); // F-096: a paler dot
  if (location.fix && location.fix !== state.fix) {
    state.fix = location.fix;
    showMe(location.fix);
    showHeading(direction, compass, true);
    loadNear(); // once per opening (Q36), again when stale or far moved
    if (state.pending && state.dest) search();
    checkMissed();
    if (state.live) checkAlert();
    if (state.live && Date.now() - lastLiveRender > 3000 && content.querySelector('.live')) renderLive({ auto: true });
  }
  if (!location.fix && (location.status === 'denied' || location.status === 'blocked' || location.status === 'unsupported' || location.status === 'insecure') && state.pending) {
    renderNoGps();
  }
});

// F-096: the battery saver (a choice in Inställningar, off by default): outside a trip the GPS
// rests a few minutes after it was last needed, and while Vilse is not on screen; it wakes on
// a search, a started trip and the locate button (geo-kit F-034). The dot is paler meanwhile.
const GPS_IDLE_MS = 3 * 60000;
const OLD_FIX_MS = 2 * 60000; // with the saver on, an older position is fetched again before a search
let batterySaver = getBatterySaver();
let gpsNeededAt = Date.now();
let gpsWasAwake = true;
function wakeGps() {
  gpsNeededAt = Date.now();
  if (state.locStatus === 'standby') kit.wake();
}
function restGps() {
  if (!batterySaver || state.live || state.locStatus === 'standby' || !state.fix) return;
  kit.standby();
}
setInterval(() => {
  if (batterySaver && document.visibilityState === 'visible' && Date.now() - gpsNeededAt > GPS_IDLE_MS) restGps();
}, 30000);
document.addEventListener('visibilitychange', () => {
  if (!batterySaver) return;
  if (document.visibilityState === 'hidden') { gpsWasAwake = state.locStatus !== 'standby'; restGps(); }
  else if (gpsWasAwake || state.live) wakeGps();
});

// B-020: the dot in a pane of its own above the routes (vector layers sit at 400), below the
// line tags and live buses (600); the accuracy circle stays under the route.
map.createPane('me').style.zIndex = 450;
function showMe(fix) {
  const ll = [fix.lat, fix.lon];
  if (!meDot) {
    meRing = L.circle(ll, { radius: fix.accuracy, color: '#2563eb', weight: 1, opacity: 0.4, fillOpacity: 0.12, interactive: false }).addTo(meLayer);
    meDot = L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1, interactive: false, pane: 'me' }).addTo(meLayer);
  } else {
    meDot.setLatLng(ll);
    meRing.setLatLng(ll).setRadius(fix.accuracy);
  }
  locateBtn.hidden = false;
  if (!state.centered && !state.dest && !savedView) { // F-102: a remembered place stays
    state.centered = true;
    map.setView(ll, 15);
  }
}

// The direction you face, as a soft cone under your dot (F-059); hidden without a sure
// heading (compass working, or the direction of travel).
let meCone = null;
let coneShown = null; // the angle drawn, not wrapped, so it turns the short way
const coneIcon = L.divIcon({ className: 'me-cone', iconSize: [80, 80], iconAnchor: [40, 40], html: '<span></span>' });
map.createPane('cone').style.zIndex = 390; // under the route and the position dot
function showHeading(direction, compass, moved) {
  const sure = direction?.source === 'course' || (compass && compass.status === 'ok');
  const deg = sure && Number.isFinite(direction?.heading) ? direction.heading : null;
  if (deg === null || !state.fix) {
    if (meCone) { meCone.remove(); meCone = null; coneShown = null; }
    return;
  }
  if (!meCone) {
    meCone = L.marker([state.fix.lat, state.fix.lon], { icon: coneIcon, interactive: false, keyboard: false, pane: 'cone' }).addTo(meLayer);
  } else if (moved) {
    meCone.setLatLng([state.fix.lat, state.fix.lon]);
  }
  const delta = coneShown === null ? deg : ((deg - coneShown + 540) % 360) - 180;
  if (coneShown !== null && Math.abs(delta) < 2) return;
  coneShown = coneShown === null ? deg : coneShown + delta;
  const el = meCone.getElement()?.firstElementChild;
  if (el) el.style.transform = `rotate(${Math.round(coneShown)}deg)`;
}

locateBtn.addEventListener('click', () => {
  // Where the compass needs a tap (iPhone), the "show my position" tap starts it (F-059).
  const c = kit.getState().compass;
  if (c && c.needsGesture && c.status === 'off') kit.startCompass();
  wakeGps(); // F-096
  if (state.fix) map.panTo([state.fix.lat, state.fix.lon], { animate: !reduceMotion() }); // F-103: your place, at the zoom you have
});

// ---------- Destination ----------
function setDest(dest, label = '', notice = null, { plan = null, origin = null, together = null, savedName = '' } = {}) {
  clearPeek();
  state.savedName = savedName; // F-083: the saved trip's own name, for sharing the destination
  // F-068: a saved specific trip, and the place it starts from (Q45).
  state.plan = plan;
  state.originOverride = origin;
  // F-073: riding together: given, or chosen in a shared trip before picking your own place.
  state.together = together || (plan ? null : state.togetherArmed) || null; // a saved specific trip is its own plan
  state.togetherArmed = null;
  hint.querySelector('.together-hint')?.remove();
  state.maxChange = null; // a new place starts with all trips
  state.walkAll = false;
  if (!getTipsSeen()) setTipsSeen(true); // used the app: the tips have done their job
  if (label) { addRecent({ name: label, lat: dest.lat, lon: dest.lon }); renderHome(); }
  state.dest = dest;
  state.destLabel = label || formatDDM(dest);
  state.destNamed = !!label && !parseCoords(label); // coordinates read badly as a name (B-009)
  if (!destMarker) destMarker = L.marker([dest.lat, dest.lon], { icon: destIcon, keyboard: false, interactive: false }).addTo(map);
  else destMarker.setLatLng([dest.lat, dest.lon]);
  search({ notice });
}

// A tap sets the destination after a short wait (Q28), so that a double tap (zoom in) or
// double tap and drag (zoom with one finger, F-041) does not set one too.
const TAP_WAIT_MS = 250;
let tapTimer = null;
let lastGestureAt = 0;
map.on('click', (e) => {
  clearTimeout(tapTimer);
  if (Date.now() - lastGestureAt < 400) return;
  // A tap just beside a stop dot opens the stop (B-007): the dot is small for a finger.
  const st = stopNear(e.containerPoint);
  tapTimer = setTimeout(() => {
    if (st) return openStopFromMap(st);
    state.when = null;
    setDest({ lat: e.latlng.lat, lon: e.latlng.lng });
  }, TAP_WAIT_MS);
});
// Mouse double click: zoom in (Leaflet's own is off, the touch gesture below handles fingers).
map.on('dblclick', (e) => {
  clearTimeout(tapTimer);
  if (Date.now() - lastGestureAt < 600) return;
  map.setZoomAround(e.containerPoint, map.getZoom() + 1);
});

// ---------- One-finger zoom (F-041) ----------
window.__vilseZoom = () => map.getZoom(); // read by the browser test
window.__vilseMap = map; // read by the browser test (F-102)
window.__vilseKit = () => kit.getState(); // read by the browser test
// Double tap and hold, then drag down to zoom in and up to zoom out, around the finger, as
// in Google Maps. A double tap without dragging zooms in one step.
{
  const el = map.getContainer();
  let lastTap = null; // { t, x, y } of the last single-finger tap
  let g = null;       // the running gesture
  const pt = (e) => ({ x: e.touches[0].clientX, y: e.touches[0].clientY });
  el.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { if (g) stop(false); return; } // a second finger: Leaflet's pinch
    const p = pt(e);
    const now = Date.now();
    if (lastTap && now - lastTap.t < 300 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 40) {
      const rect = el.getBoundingClientRect();
      g = { y: p.y, zoom: map.getZoom(), at: L.point(p.x - rect.left, p.y - rect.top), moved: false };
      map.options.zoomSnap = 0; // smooth while the finger moves, whole steps again after
      clearTimeout(tapTimer);
      map.dragging.disable();
      e.preventDefault();
      e.stopPropagation();
      lastTap = null;
      return;
    }
    lastTap = { t: now, x: p.x, y: p.y };
  }, { passive: false, capture: true });
  el.addEventListener('touchmove', (e) => {
    if (!g) return;
    const dy = pt(e).y - g.y;
    if (Math.abs(dy) > 8) g.moved = true;
    if (g.moved) {
      const z = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), g.zoom + dy / 120));
      map.setZoomAround(g.at, z, { animate: false });
    }
    e.preventDefault();
    e.stopPropagation();
  }, { passive: false, capture: true });
  // Ends the gesture: a tap without dragging zooms in one step; the zoom ends on a whole
  // step so the map tiles stay sharp.
  function stop(zoomIn) {
    const { at, moved, zoom } = g;
    g = null;
    map.options.zoomSnap = 1;
    if (!moved && zoomIn) map.setZoomAround(at, Math.min(map.getMaxZoom(), zoom + 1));
    else map.setZoomAround(at, Math.round(map.getZoom()));
    lastGestureAt = Date.now();
    clearTimeout(tapTimer);
    map.dragging.enable();
  }
  el.addEventListener('touchend', (e) => { if (g) { stop(true); e.preventDefault(); } }, { capture: true });
  el.addEventListener('touchcancel', () => { if (g) stop(false); }, { capture: true });
}

function clearAll() {
  state.request++;
  state.dest = null;
  state.destLabel = '';
  state.when = null;
  state.maxChange = null;
  state.walkAll = false;
  state.plan = null;
  state.originOverride = null;
  state.together = null;
  state.togetherArmed = null;
  hint.querySelector('.together-hint')?.remove();
  state.trips = null;
  state.selected = null;
  state.pending = false;
  endLive();
  state.board = null;
  clearRoute();
  if (destMarker) { destMarker.remove(); destMarker = null; }
  content.hidden = true;
  content.innerHTML = '';
  hint.hidden = false;
  setSheet('peek');
  renderHome();
  disarmBack();
}

// ---------- Search ----------
async function search({ notice = null } = {}) {
  lastNameSearch = ''; // "Försök igen" now repeats this trip search
  state.offline = false;
  // A new search ends a running trip (it was the old search's): say so (F-074).
  if (state.live) notice = [notice, 'Din pågående resa avslutades.'].filter(Boolean).join(' ');
  endLive();
  const id = ++state.request;
  state.trips = null;
  state.selected = null;
  state.drawn = null;
  state.startAt = undefined; // the list's first trip is chosen again (B-014)
  state.planNoted = false;
  state.planOpened = false;
  // F-068: only the search made when the saved trip is opened can say it was not found.
  state.planSearch = !!state.planFresh;
  state.planFresh = false;
  // Q45: from where it was saved, unless you are more than a kilometre from there now.
  if (state.plan) state.originOverride = state.fix && distanceMeters(state.fix, state.plan.from) > PLAN_NEAR_M ? null : state.plan.from;
  state.notice = notice;
  clearRoute();

  wakeGps(); // F-096
  const oldFix = batterySaver && state.fix && Date.now() - (state.fix.timestamp || 0) > OLD_FIX_MS;
  if ((!state.fix || oldFix) && !state.originOverride) {
    state.pending = true;
    const blocked = ['denied', 'blocked', 'unsupported', 'insecure'].includes(state.locStatus);
    return blocked ? renderNoGps() : renderWaitingForGps();
  }
  state.pending = false;

  const from = state.originOverride ? { ...state.originOverride } : { lat: state.fix.lat, lon: state.fix.lon };
  state.from = from; // the same start for "Visa fler"
  if (distanceMeters(from, state.dest) < TOO_CLOSE_M) return renderTooClose();
  if (!WORKER_URL) return renderMessage({ error: true, title: 'Reseplaneraren är inte uppkopplad än', text: 'Appen är klar men kopplingen till Trafiklab är inte inställd. Följ stegen du har fått för att slå på den.' });

  renderLoading();
  if (state.together) return togetherSearch(id, from);
  try {
    const first = await fetchTrips(null);
    if (id !== state.request) return;
    // Kept on the phone to read without a network (F-051); only the latest search, now only.
    if (!state.when) setLastSearch({ dest: state.dest, label: state.destLabel, named: state.destNamed, body: first.body });
    state.trips = mergeTrips([], first.trips);
    state.next = first.next;
    state.earlier = state.when ? first.prev : null;
    state.shown = state.trips.length;
    renderList();
    if (listShown()) fitToTrip(null); // Q53 may have opened the saved trip's details instead
    // ResRobot gives at most six per call: fetch the next page in the background to show about ten (F-029).
    if (state.trips.length < PAGE && state.next) fillUp(id);
  } catch (err) {
    if (id !== state.request) return;
    renderError(err);
  }
}

// ---------- More trips (F-029) ----------
const PAGE = 10;

function tripUrl(context, from = state.from) {
  const url = new URL('/trip', WORKER_URL);
  url.search = new URLSearchParams({
    originCoordLat: from.lat.toFixed(6),
    originCoordLong: from.lon.toFixed(6),
    destCoordLat: state.dest.lat.toFixed(6),
    destCoordLong: state.dest.lon.toFixed(6),
  });
  if (state.when) {
    url.searchParams.set('date', state.when.date);
    url.searchParams.set('time', state.when.time);
    if (state.when.mode === 'arr') url.searchParams.set('searchForArrival', '1');
  }
  if (state.when) {
    // Off: the chosen time is the vehicle's (F-042, Q30), so ask a little wider and let
    // the list mark the trip that fits; on: door to door, as ResRobot counts.
    if (!walkTimes) {
      const shifted = shiftTime(state.when.date, state.when.time, state.when.mode === 'arr' ? 10 : -10);
      url.searchParams.set('date', shifted.date);
      url.searchParams.set('time', shifted.time);
    }
    if (state.when.mode !== 'arr' && !context) url.searchParams.set('numB', '1'); // one earlier trip too (F-036)
  }
  if (state.maxChange != null) url.searchParams.set('maxChange', String(state.maxChange));
  if (chgExtra.on) url.searchParams.set('minChangeTime', String(chgExtra.min)); // F-092: at least this long
  if (shortWalk && !state.walkAll) url.searchParams.set('walk', 'short');
  if (context) url.searchParams.set('context', context);
  return url;
}

// One call to the Worker. For "arrive by" the next page is earlier trips (scrB), otherwise later ones (scrF).
async function fetchTrips(context) {
  const res = await fetch(tripUrl(context), { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
  const body = await res.json().catch(() => null);
  if (!body) throw Object.assign(new Error(`HTTP ${res.status}`), { type: 'server', code: `HTTP ${res.status}` });
  if (!res.ok && !body.errorCode && !body.error) throw Object.assign(new Error(`HTTP ${res.status}`), { type: 'server', code: `HTTP ${res.status}` });
  const tok = (v) => (typeof v === 'string' && v ? v : null);
  const trips = parseResponse(body, 100);
  const fill = addTracks(trips);
  // Late (slow network): the trips are shown without; draw them again when it is done.
  if (!(await withinMs(fill.then(() => true), TRACKS_WAIT_MS))) fill.then(() => tracksLate(trips)).catch(() => {});
  return { trips, next: tok(body.scrF), prev: tok(body.scrB), body };
}

// ---------- Platforms from the timetable (F-069) ----------
// Trafiklab's trip search often gives no platform (UL in Uppsala). UL's own timetable data
// says which platform each line uses at each stop, by where it goes next or came from; that
// fills the gaps. The trips wait for it at most TRACKS_WAIT_MS (the files are small and kept).
const TRACKS_WAIT_MS = 1500;
const withinMs = (promise, ms) => Promise.race([promise.catch(() => null), new Promise((resolve) => { setTimeout(resolve, ms); })]);
const platformCache = new Map();
function loadPlatforms(op, file) {
  const key = `${op}/${file}`;
  if (!platformCache.has(key)) {
    platformCache.set(key, fetch(new URL(`data/transit/${op}/platforms/${file}.json`, document.baseURI))
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => (j ? readPlatforms(j) : null))
      .catch(() => { platformCache.delete(key); return null; }));
  }
  return platformCache.get(key);
}
// The line in the data: { index, line } or null.
function dataLine(data, op, name) {
  const index = data?.lines.findIndex((x) => x.op === op && x.name === name) ?? -1;
  return index >= 0 && data.lines[index].file ? { index, line: data.lines[index] } : null;
}
// All of a list's line files at once, not one after the other.
const loadAllPlatforms = (dls) => Promise.all([...new Map(dls.filter(Boolean).map((d) => [`${d.line.op}/${d.line.file}`, d])).values()]
  .map((d) => loadPlatforms(d.line.op, d.line.file)));
async function addTracks(trips) {
  // Every ride of the data's operators: the platform where it is missing, and where each
  // known platform is (Q48: the map's "Läge B" at the platform, not the stop's middle).
  const rides = trips.flatMap((t) => (t.parts || []).filter((p) => p.type === 'ride' && p.vehicle?.line
    && OPERATORS.includes(rideOp(p))));
  if (!rides.length) return;
  const data = await loadTransit();
  if (!data) return;
  await loadAllPlatforms(rides.map((p) => dataLine(data, rideOp(p), p.vehicle.line)));
  for (const p of rides) {
    const dl = dataLine(data, rideOp(p), p.vehicle.line);
    if (!dl) continue;
    const pl = await loadPlatforms(dl.line.op, dl.line.file);
    if (!pl) continue;
    const stops = p.stops?.length >= 2 ? p.stops : [p.from, p.to];
    const at = (pt) => stationAt(data.stations, pt, dl.index)?.id || '';
    if (p.from && !p.from.track) {
      const here = at(p.from);
      if (here) p.from.track = platformAt(pl.get(here), { next: at(stops[1]), head: p.direction });
    }
    if (p.to && !p.to.track) {
      const here = at(p.to);
      if (here) p.to.track = platformAt(pl.get(here), { prev: at(stops[stops.length - 2]) });
    }
    for (const end of [p.from, p.to]) {
      if (end?.track && !end.trackPos) end.trackPos = platformPos(pl.get(at(end)), end.track);
    }
  }
  for (const t of trips) t._changes = null; // the change texts say "samma läge" or not
}
// Platforms that came after the trips were shown: show them, if those trips still are.
function tracksLate(trips) {
  if (!state.trips || !trips.some((t) => state.trips.includes(t))) return;
  redrawTrips();
}
// A trip already shown keeps the platforms it has when a fresh copy of it (realtime) has none
// yet: the same ride from the same stop.
function keepTracks(old, fresh) {
  (fresh.parts || []).forEach((p, k) => {
    const o = old.parts?.[k];
    if (!o || o.type !== p.type || p.type !== 'ride') return;
    for (const k2 of ['from', 'to']) {
      const a = p[k2];
      const b = o[k2];
      if (!a || !b?.track || b.name !== a.name) continue;
      if (!a.track) a.track = b.track;
      if (a.track === b.track && !a.trackPos && b.trackPos) a.trackPos = b.trackPos;
    }
  });
}
// The same for a departure board: by the line's direction, at the board's stop.
async function addBoardTracks(stop, list) {
  const todo = list.filter((d) => !d.track && d.line && OPERATORS.includes(String(d.operator || '').toLowerCase()));
  if (!todo.length || !Number.isFinite(stop?.lat)) return;
  const data = await loadTransit();
  if (!data) return;
  await loadAllPlatforms(todo.map((d) => dataLine(data, String(d.operator).toLowerCase(), d.line)));
  for (const d of todo) {
    const dl = dataLine(data, String(d.operator).toLowerCase(), d.line);
    if (!dl) continue;
    const pl = await loadPlatforms(dl.line.op, dl.line.file);
    const here = pl && stationAt(data.stations, stop, dl.index, 150)?.id;
    if (here) d.track = platformAt(pl.get(here), { dir: d.direction }) || '';
  }
}
// The platforms of a stop with where they are (F-071), from the files of the lines that stop
// there: [{ code, lat, lon }], sorted by letter.
async function stopPlatforms(stop) {
  if (!Number.isFinite(stop?.lat)) return [];
  const data = await loadTransit();
  const st = data && stationAt(data.stations, stop, null, 150);
  if (!st) return [];
  const dls = st.lines.map((i) => data.lines[i]).filter((l) => l?.file && OPERATORS.includes(l.op)).map((line) => ({ line }));
  const files = await loadAllPlatforms(dls);
  const seen = new Map();
  for (const pl of files) {
    for (const r of pl?.get(st.id) || []) if (r.pos && !seen.has(r.code)) seen.set(r.code, { code: r.code, ...r.pos });
  }
  return [...seen.values()].sort((a, b) => a.code.localeCompare(b.code, 'sv', { numeric: true }));
}

// Adds one more page while the list is open. A late answer for a view that has moved on is dropped.
async function fillUp(id) {
  const more = await fetchTrips(state.next).catch((err) => (err?.type === 'noTrip' ? { trips: [], next: null } : null));
  if (id !== state.request || !more || !state.trips) return;
  const before = state.trips.length;
  state.trips = mergeTrips(state.trips, more.trips);
  state.next = state.trips.length > before ? more.next : null;
  state.shown = state.trips.length;
  if (listShown()) renderList(); // behind a saved trip's details (Q53) the list is ready for "Fler resor"
}

const listShown = () => !!content.querySelector('ul.trips') && state.selected == null;

const tripKey = (t) => `${t.depDate} ${t.depTime}|${t.arrTime}|${t.vehicles.map((v) => v.label).join(',')}`;

// Joined without duplicates, in time order (earliest first; the trip that fits a chosen
// time is marked, F-036).
function mergeTrips(a, b) {
  const seen = new Set(a.map(tripKey));
  const out = [...a, ...b.filter((t) => !seen.has(tripKey(t)))];
  return out.sort((x, y) => (x.dep && y.dep ? x.dep - y.dep : 0));
}

// "YYYY-MM-DD", "HH:MM" plus minutes, as Swedish date and time.
function shiftTime(date, time, minutes) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d, hh, mm + minutes));
  return { date: t.toISOString().slice(0, 10), time: t.toISOString().slice(11, 16) };
}

// "Visa tidigare": one page of earlier trips, put first.
// New trips above the list: marked for a moment, the list shows them from the top, and
// screen readers hear how many came.
// B-033: the view stays: the trips you were looking at keep their place on the screen (the
// scroll moves by the height of what came in above), and a small "N tidigare resor
// ovanför" at the top says they came; a tap on it scrolls up to them.
// The first trip card in sight and where it is, read before the list changes.
function listAnchor() {
  const top = sheetBody.getBoundingClientRect().top + (content.querySelector('.sticky-top')?.offsetHeight || 0);
  const seen = [...content.querySelectorAll('.trip[data-trip]')].find((b) => b.getBoundingClientRect().bottom > top);
  return seen ? { trip: state.trips[Number(seen.dataset.trip)], top: seen.getBoundingClientRect().top } : null;
}
function showEarlier(added, at = null) {
  state.fresh = new Set(added);
  const anchor = at?.trip || null;
  const before = at?.top || 0;
  renderList();
  const again = anchor ? content.querySelector(`.trip[data-trip="${state.trips.indexOf(anchor)}"]`) : null;
  if (again) {
    const want = sheetBody.scrollTop + again.getBoundingClientRect().top - before;
    sheetBody.scrollTop = want;
    // A short list cannot scroll that far: room at the bottom until the next new view.
    const short = want - sheetBody.scrollTop;
    if (short > 1) { content.style.paddingBottom = `${Math.ceil(short)}px`; sheetBody.scrollTop = want; }
  }
  // B-034: no pill about them: the list grows above, which shows by itself.
  announce(`${added.length} tidigare ${added.length === 1 ? 'resa visas' : 'resor visas'} ovanför`, { force: true });
  setTimeout(() => { state.fresh = null; for (const el of content.querySelectorAll('.trip-item--new')) el.classList.remove('trip-item--new'); }, 2400);
}

async function loadEarlier(button) {
  // Trips already here but before the recommended one: just show them.
  const startIdx = state.startAt ? state.trips.indexOf(state.startAt) : -1;
  const at = listAnchor(); // B-033: before the list changes
  if (startIdx > 0) {
    const added = state.trips.slice(0, startIdx);
    state.startAt = null;
    return showEarlier(added, at);
  }
  const id = state.request;
  button.disabled = true;
  button.textContent = 'Hämtar…';
  try {
    const more = await fetchTrips(state.earlier);
    if (id !== state.request || !listShown()) return;
    const before = new Set(state.trips);
    state.trips = mergeTrips(state.trips, more.trips);
    const added = state.trips.filter((t) => !before.has(t));
    state.earlier = added.length ? more.prev : null;
    state.shown = state.trips.length;
    if (listShown()) {
      if (added.length) showEarlier(added, at);
      else { state.notice = 'Inga tidigare resor hittades.'; renderList(); }
    }
    return;
  } catch (err) {
    if (id !== state.request) return;
    if (err?.type === 'noTrip') state.earlier = null;
    else state.notice = 'Kunde inte hämta tidigare resor just nu. Försök igen.';
  }
  state.shown = state.trips.length;
  if (listShown()) renderList();
}

async function loadMore(button) {
  const id = state.request;
  if (!state.next) return renderList();
  button.disabled = true;
  button.textContent = 'Hämtar fler…';
  let list = state.trips;
  let next = state.next;
  let failed = false;
  try {
    // Up to two calls (six each) for the next ten.
    for (let i = 0; i < 2 && next && list.length < state.shown + PAGE; i++) {
      const more = await fetchTrips(next);
      if (id !== state.request) return;
      const before = list.length;
      list = mergeTrips(list, more.trips);
      next = list.length > before ? more.next : null;
    }
  } catch (err) {
    if (err?.type === 'noTrip') next = null; // end of the timetable
    else failed = true;                       // keep the token that failed, to try again
  }
  if (id !== state.request || !listShown()) return;
  state.trips = list;
  state.next = next;
  state.shown = list.length;
  state.notice = failed ? 'Kunde inte hämta fler resor just nu. Försök igen.' : state.notice;
  renderList();
}

// ---------- Missed departure (F-021) ----------
// While trips are shown, look every half minute (and when the page wakes up) whether the
// first vehicle has left without you; if so, search again from where you are.
const MISSED_CHECK_MS = 30000;
const MIN_AUTO_GAP_MS = 90000;
let lastAutoSearch = 0;

function checkMissed() {
  // Only for "leave now": a chosen time is the traveller's own plan.
  if (!state.trips || !state.dest || state.when || state.live || state.offline || state.together || document.visibilityState === 'hidden') return;
  // Never replace a form the user is filling in (saving a trip, choosing a time).
  if (editing || content.querySelector('form, .board, .live')) return;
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
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  checkMissed();
  if (state.live && content.querySelector('.live')) renderLive(); // fresh text right after unlocking
  updateVehicles();
});

// ---------- Rendering ----------
// Shows a view in the panel. A re-render of the same view (keep) keeps the scroll position
// and the focused button, so a timer or GPS update does not pull the page from under you.
function show(html, { keep = false } = {}) {
  editing = null; // renderEdit sets it again after showing its form
  const top = sheetBody.scrollTop;
  const a = document.activeElement;
  const focusKey = keep && a && content.contains(a)
    ? (['data-action', 'data-changes', 'data-alt', 'data-board-line', 'data-board-all', 'data-board-dir', 'data-board-dirs-all', 'data-line-name', 'data-lines-all', 'data-line-group', 'data-show-trip', 'data-trip', 'data-board-id', 'data-near', 'data-drag', 'data-pass-sum'].map((k) => a.hasAttribute(k) && `[${k}="${CSS.escape(a.getAttribute(k))}"]`).find(Boolean)
      || (a.name ? `[name="${CSS.escape(a.name)}"]${a.type === 'radio' ? `[value="${CSS.escape(a.value)}"]` : ''}` : null))
    : null;
  hint.hidden = true;
  content.hidden = false;
  content.innerHTML = html;
  if (!keep) content.style.paddingBottom = ''; // room left by "Visa tidigare" (B-033)
  if (!keep) { content.classList.remove('view-in'); void content.offsetWidth; content.classList.add('view-in'); }
  sheetBody.scrollTop = keep ? top : 0;
  // A new view opens the panel at half height (Q37), unless it was pulled up to full.
  // F-090: the live view's whole screen is its own; the next view starts at half again.
  if (!keep && sheet.liveFull && !sheet.drag) { sheet.liveFull = false; setSheet('half'); }
  if (!keep && sheet.mode !== 'full' && !sheet.drag) setSheet('half');
  // Leaving the start view: its half-typed search and late suggestions go (F-048).
  if (homeSearch.value || hint.classList.contains('hint--typing')) { homeSearch.value = ''; closeSuggest(homeSearch); }
  // Focus back without scrolling to it (B-019): a redraw while you read further up would
  // otherwise pull the panel down to the button you last tapped.
  if (focusKey) content.querySelector(focusKey)?.focus({ preventScroll: true });
  setTimeout(updateVehicles, 0); // live buses only beside a trip's details or live view
  if (!content.querySelector('.board')) markBoardStop(null); // B-022: only while a board shows
  if (!content.querySelector('.live')) { const fb = document.querySelector('.fab--follow'); if (fb) fb.hidden = true; } // follow mode belongs to the live view
  armBack();
  // A row of buttons wider than the screen fades at the edge, so the rest can be found.
  for (const row of content.querySelectorAll('.toolbar, .chips--changes, .chips--row')) {
    const fade = () => row.classList.toggle('scrolls-more', row.scrollLeft + row.clientWidth < row.scrollWidth - 2);
    fade();
    row.addEventListener('scroll', fade, { passive: true });
  }
}

// Says changed text to screen readers once, instead of the whole panel being a live region.
const announcer = document.getElementById('announce');
let lastAnnounced = '';
function announce(text, { force = false } = {}) {
  if (!announcer || !text || (text === lastAnnounced && !force)) return;
  if (force && text === lastAnnounced) announcer.textContent = ''; // so it is read again
  lastAnnounced = text;
  announcer.textContent = text;
}

// B-052: while a trip runs, the × also ends it, and says so.
const closeButton = () => `<button class="icon-btn" type="button" data-action="close" aria-label="${state.live ? 'Stäng och avsluta resan' : 'Stäng och ta bort resmålet'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></button>`;
// B-052 (Q67): a question before something that cannot be undone, in a real dialog (focus kept
// inside, Escape closes it). → Promise<boolean>.
function confirmFirst(text, yes, no = 'Avbryt') {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'confirm';
    d.innerHTML = `<p>${esc(text)}</p><div class="actions"><button class="btn btn--primary" type="button" value="yes">${esc(yes)}</button><button class="btn" type="button" value="no">${esc(no)}</button></div>`;
    const done = (v) => { d.close(); d.remove(); resolve(v); };
    d.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) done(b.value === 'yes'); else if (e.target === d) done(false); });
    d.addEventListener('cancel', (e) => { e.preventDefault(); done(false); });
    document.body.append(d);
    d.showModal();
    d.querySelector('[value="no"]').focus();
  });
}
const liveBackButton = '<button class="icon-btn" type="button" data-action="back" aria-label="Till alla resor – resan fortsätter"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>';
const backButton = '<button class="icon-btn" type="button" data-action="back" aria-label="Tillbaka till alla resor"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>';

function renderLoading() {
  // F-052: the shape of the list while it loads, instead of a spinner.
  show(`<div class="status status--quiet" role="status"><p>Söker resor…</p></div><div class="skel" aria-hidden="true"><div class="skel-card"></div><div class="skel-card"></div><div class="skel-card"></div></div>`);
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
    text: 'Appen får inte veta var du är, så den kan inte söka en resa. Tillåt plats för sidan i webbläsaren (hänglåset bredvid adressen, sedan Behörigheter och Plats) och ladda om sidan.',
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
  const last = type === 'network' ? getLastSearch() : null;
  if (last && Date.now() - last.at < LAST_SEARCH_MAX_MS) {
    return renderMessage({ error: true, title, text, retry: true,
      extra: `<div class="actions"><button class="btn" type="button" data-action="last-search">Visa senaste sökningen (${esc(lastWhen(last.at))})</button></div>` });
  }
  if (type === 'noTrip' && shortWalk && !state.walkAll) {
    // F-064: no trip with at most 600 m of walking: say so, and offer all trips.
    return renderMessage({ title, text: 'Ingen resa hittades med högst 600 m gång till och från hållplatserna.', retry: false,
      extra: '<div class="actions"><button class="btn btn--primary" type="button" data-action="walk-all">Visa alla resor</button><button class="btn" type="button" data-action="short-walk">Stäng av Mindre gång</button></div>' });
  }
  if (type === 'noTrip' && state.maxChange != null) {
    // The change filter (F-037) found nothing: say so, and offer all trips.
    return renderMessage({ title, text: state.maxChange === 0 ? 'Det finns ingen resa utan byten dit just nu.' : 'Det finns ingen resa med högst ett byte dit just nu.', retry: false,
      extra: '<div class="actions"><button class="btn btn--primary" type="button" data-changes="">Visa alla resor</button></div>' });
  }
  renderMessage({ error: type !== 'noTrip' && type !== 'tooClose', title, text, code: err?.code, retry: type !== 'tooClose' });
}

// The last search is offered without a network for 12 hours; its day is named when not today.
const LAST_SEARCH_MAX_MS = 12 * 3600000;
const lastWhen = (at) => {
  const d = new Date(at);
  const day = swedishNow(d).date;
  return `${day === swedishNow().date ? '' : `${describeDate(day)} `}${hm(d)}`;
};

function renderMessage({ error = false, title, text, code, retry = true, extra = '' }) {
  announce(title);
  show(`<div class="message${error ? ' message--error' : ''}"><div class="head"><h2>${esc(title)}</h2>${closeButton()}</div>
    <p>${esc(text)}</p>${code ? `<p class="trip-meta">Felkod: ${esc(code)}</p>` : ''}
    ${retry ? '<div class="actions"><button class="btn btn--primary" type="button" data-action="retry">Försök igen</button></div>' : ''}${extra}</div>`);
}

// Line badge (F-038, B-006): icon and line number on a readable shade of the line's colour;
// the mode in words for screen readers.
function badge(v) {
  const text = v.line ? `<span class="sr-only">${esc(v.mode)} </span>${esc(v.line)}` : esc(v.label);
  return `<span class="badge" style="background:${esc(v.bg)};color:${esc(v.text)}">${icon(v.kind)}${text}</span>`;
}

// A bar per trip: walks, rides and waits in proportion to their time. The same facts are
// in the text next to it, so screen readers skip it.
// D-034: the times under the bar, when each ride leaves and arrives. Where two would
// collide, the departure wins.
let showTimes = getShowTimes();
let listDetails = getListDetails(); // F-080 (Q58): every card unfolded
let shortWalk = getShortWalk();
function ticks(parts) {
  let acc = 0;
  const cand = [];
  for (const p of parts) {
    if (p.type === 'ride') { cand.push([acc, p.from, 2]); cand.push([acc + p.share, p.to, 1]); }
    acc += p.share;
  }
  const kept = [];
  for (const c of cand) {
    const prev = kept[kept.length - 1];
    if (!prev || c[0] - prev[0] >= 0.15) kept.push(c);
    else if (c[2] > prev[2]) kept[kept.length - 1] = c;
  }
  return `<span class="ticks" aria-hidden="true">${kept.map(([x, t]) => `<span style="left:${(x * 100).toFixed(1)}%;transform:translateX(${x < 0.08 ? '0' : x > 0.92 ? '-100%' : '-50%'})">${esc(t)}</span>`).join('')}</span>`;
}

function timeline(t, { withTimes = false } = {}) {
  if (!t.timeline.length) return '';
  const parts = t.timeline.map((p) => {
    const ride = p.type === 'ride';
    // Icon only (the numbers are in the badges just above), where the part is wide enough.
    const mark = ride && p.share >= 0.08 ? icon(p.kind) : '';
    return `<span class="tl tl--${p.type}" style="flex-grow:${p.share.toFixed(3)}${ride ? `;background:${esc(p.bg)};color:${esc(p.text)}` : ''}">${mark}</span>`;
  }).join('');
  return `<span class="timeline" aria-hidden="true">${parts}</span>${withTimes ? ticks(t.timeline) : ''}`;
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
  return `<div class="ticket"><a class="btn btn--ticket" href="${esc(href)}"${newTab ? ' target="_blank" rel="noopener"' : ''}>Köp biljett i UL-appen</a></div>`;
}

// B-032: one change: what and how long; more: the shortest time to change (tight or missed marked).
function changeNote(ch) {
  if (!ch.length) return '';
  if (ch.length === 1) return `<span${ch[0].risky ? ' class="late"' : ''}>${arrows(esc(ch[0].short))}</span>`;
  const min = Math.min(...ch.map((c) => c.spareMin));
  return min < 0 ? '<span class="late">ett byte hinns troligen inte</span>' : `<span${min <= 2 ? ' class="late"' : ''}>kortast byte ${min} min</span>`;
}
function transfersText(n) {
  return n === 0 ? 'inga byten' : n === 1 ? '1 byte' : `${n} byten`;
}

// F-056: what each change means, worked out once per trip.
const changesOf = (t) => t._changes || (t._changes = changeInfo(t.parts || []));

// "Gå 14:01, om 3 min" (the door-to-door start); "Gå nu"; the time alone once it has passed.
function leaveText(t) {
  if (!t.dep) return '';
  return leaveAt(t.dep.getTime(), t.depTime);
}
function leaveAt(ms0, time) {
  const ms = ms0 - Date.now();
  if (ms <= 0) return ms > -60000 ? 'Gå nu' : `Skulle gå ${time}`;
  return `Gå ${time}, om ${inText(ms)}`;
}
// The same in two pieces that break between them, never inside ("Gå 16:22," / "om 6 h 19 min").
function leaveHtml(ms0, time) {
  const text = leaveAt(ms0, time);
  const k = text.indexOf(', om ');
  return k < 0 ? esc(text) : `<span class="nb">${esc(text.slice(0, k + 1))}</span> <span class="nb">${esc(text.slice(k + 2))}</span>`;
}
// The platform the first ride leaves from, when known ("B").
const firstTrack = (t) => (t.parts || []).find((p) => p.type === 'ride')?.from?.track || '';
const firstRideLabel = (t) => esc((t.parts || []).find((p) => p.type === 'ride')?.vehicle?.label || '');

// ---------- Living times (F-049) ----------
// The "Gå 14:01, om 3 min" texts tick every 15 s without redrawing the view (focus stays).
// While a list, a trip or the live view shows, the trips are asked for again every minute
// for realtime (delays, platforms), at most LIVE_REFRESHES times per search.
const LIVE_REFRESH_MS = 60000;
const LIVE_REFRESHES = 30;
setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  for (const el of content.querySelectorAll('.leave[data-leave]')) el.innerHTML = leaveHtml(Number(el.dataset.leave), el.dataset.time);
}, 15000);

let refreshCount = 0;
let refreshFor = 0;
async function refreshTrips() {
  if (window.__vilseNoRefresh || state.offline || state.together) return; // the test's clock jumps; offline copy stays; a joint trip is pieced together (F-073)
  if (document.visibilityState !== 'visible' || !state.trips?.length || !state.from || !state.dest || !WORKER_URL) return;
  const showing = content.querySelector('ul.trips, .it, .live');
  if (!showing) return;
  if (refreshFor !== state.request) { refreshFor = state.request; refreshCount = 0; }
  if (refreshCount >= LIVE_REFRESHES) return;
  // Only worth it when something leaves within the hour.
  // A search "from now" cannot find a trip whose first ride has left: then stop.
  const firstLeave = (t) => (t.parts || []).find((p) => p.type === 'ride')?.start || t.dep;
  const soon = state.trips.some((t) => firstLeave(t) > Date.now() && t.dep - Date.now() < 3600000);
  if (!soon) return;
  // Not under an open choice (the select for changes) or a form.
  if (content.querySelector('select[name="changes"]:focus, form')) return;
  refreshCount++;
  const id = state.request;
  const fresh = await fetchTrips(null).catch(() => null);
  if (!fresh || id !== state.request || !state.trips) return;
  // The same trips, updated in place (the drawn and selected trip stay the same objects).
  const byKey = new Map(fresh.trips.map((t) => [rideKey(t), t]));
  let changed = false;
  for (const t of state.trips) {
    const f = byKey.get(rideKey(t));
    if (!f) continue;
    const before = JSON.stringify([t.dep, t.arr, (t.parts || []).map((p) => [p.start, p.end, p.from?.track, p.to?.track])]);
    keepTracks(t, f);
    Object.assign(t, f, { _changes: null });
    if (JSON.stringify([t.dep, t.arr, (t.parts || []).map((p) => [p.start, p.end, p.from?.track, p.to?.track])]) !== before) changed = true;
  }
  if (!changed) return;
  const L1 = state.live;
  const lt = state.live?.trip;
  if (L1 && lt && L1.missedFor === lt && lt.rides?.[0]?.dep > Date.now() + 60000) { L1.missedFor = null; L1.altsFor = null; L1.alts = null; }
  redrawTrips();
}
// The view of the trips again, in place (realtime or late platforms).
function redrawTrips() {
  if (state.drawn && listShown()) drawTrip(state.drawn, { fit: false });
  if (content.querySelector('.live')) renderLive({ auto: true });
  else if (content.querySelector('.it') && state.selected != null) renderDetail(state.selected, { keep: true });
  else if (listShown()) renderList();
}
// A trip is the same trip when its rides are the same lines at the same planned times.
const rideKey = (t) => (t.parts || []).filter((p) => p.type === 'ride').map((p) => `${p.vehicle?.label}@${p.from?.name}@${hm(new Date(p.start - (p.late || 0) * 60000))}`).join('|') || tripKey(t);
setInterval(refreshTrips, LIVE_REFRESH_MS);

// The trip's parts in order as small badges: walks as minutes, rides as line badges (F-055).
// F-089: the time to change between the vehicles, in the row like the walks: "9 › ⇅ 6 › 3";
// with a walk between stops, the minutes left over after the walk; tight or missed marked.
function changeChip(c) {
  const min = c.kind === 'walk' ? c.spareMin : c.waitMin;
  const tight = c.risky || min <= 2;
  const text = min < 0 ? '!' : String(min);
  const say = min < 0 ? (c.kind === 'walk' ? 'bytet hinns troligen inte' : 'bytet hinns inte')
    : c.kind === 'walk' ? `${min} min över vid bytet` : `${min} min att byta`;
  return `<span class="badge badge--chg${tight ? ' badge--tight' : ''}">${swapIcon}<span aria-hidden="true">${text}</span><span class="sr-only">${esc(say)}</span></span>`;
}
function legBadges(t) {
  const sep = '<svg class="leg-sep" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const parts = t.parts || [];
  const ch = changesOf(t);
  // Each change goes right before the ride it changes to (after any walk to its stop).
  const before = new Map(ch.map((c) => [parts.findIndex((q, k) => k > c.after && q.type === 'ride'), c]));
  const out = [];
  parts.forEach((p, k) => {
    if (p.type === 'ride') {
      if (before.has(k)) out.push(changeChip(before.get(k)));
      out.push(badge(p.vehicle));
      return;
    }
    const min = Math.max(1, Math.round((p.end - p.start) / 60000));
    out.push(`<span class="badge badge--walk">${icon('walk')}<span class="sr-only">Gå </span>${min}<span class="sr-only"> min</span></span>`);
  });
  return out.join(sep);
}

// " i morgon" or " 15 dec" after the times when the trip is not today (Swedish dates).
function dayNote(trip) {
  if (!trip.dep) return '';
  const date = swedishNow(trip.dep).date;
  return date === swedishNow().date ? '' : ` ${describeDate(date)}`;
}

const clockIcon = '<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const pinIcon = '<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="10" r="2.3" fill="currentColor"/></svg>';
const mapIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4.5 3.5 6.5v13L9 17.5l6 2 5.5-2v-13L15 6.5z M9 4.5v13 M15 6.5v13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/></svg>';
const downIcon = '<svg class="cp-down" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const swapIcon = '<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16M4 17l3 3 3-3M17 20V4M14 7l3-3 3 3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const goIcon = '<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const bellIcon = '<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 20.5a2 2 0 0 0 4 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
const homeIcon = '<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
const workIcon = '<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="18" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9 7V5h6v2M3 13h18" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
const historyIcon = '<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1M3.5 4v4h4M12 8v4l3 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const listIcon = '<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="4.5" cy="6" r="1.4" fill="currentColor"/><circle cx="4.5" cy="12" r="1.4" fill="currentColor"/><circle cx="4.5" cy="18" r="1.4" fill="currentColor"/></svg>';
// F-074 (Q52): the trip going on while the list shows, one tap back to it.
function liveBar() {
  const t = state.live?.trip;
  if (!t || !state.trips?.includes(t)) return '';
  const s = liveStatus(t, state.fix, new Date(), { missed: state.live.missedFor === t });
  return `<button class="live-bar" type="button" data-action="live-open"><span class="live-dot" aria-hidden="true"></span><span class="live-bar-t"><b>Resa pågår</b><span>${esc(s.action || s.title)}</span></span><span class="live-bar-go">Öppna</span></button>`;
}
const shareIcon = '<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5.5" r="2.5" fill="none" stroke="currentColor" stroke-width="1.9"/><circle cx="6" cy="12" r="2.5" fill="none" stroke="currentColor" stroke-width="1.9"/><circle cx="18" cy="18.5" r="2.5" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M8.2 10.8l7.6-4.1M8.2 13.2l7.6 4.1" fill="none" stroke="currentColor" stroke-width="1.9"/></svg>';
const starIcon = '<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';

// ---------- Walking time switch (F-042) ----------
// Off (default): the vehicles' own times, first boarding to last alighting. On: door to door.
let walkTimes = getWalkTimes();
const shownTimes = (t) => (walkTimes || !t.vehicles.length
  ? { depTime: t.depTime, arrTime: t.arrTime, minutes: t.minutes, dep: t.dep, arr: t.arr, timeline: t.timeline }
  : t.vehicleTimes);
const walkIcon = icon('walk').replace('class="mode-icon"', 'class="mode-icon btn-icon"');

// The trip that fits the chosen time (F-036): leave at → the first leaving at or after it;
// arrive by → the last arriving by it. Measured as the switch says (vehicle or door to door).
function matchIndex(list) {
  if (!state.when) return -1;
  const target = toSwedishDate(state.when.date, state.when.time);
  if (!target) return -1;
  if (state.when.mode === 'arr') {
    let k = -1;
    list.forEach((t, i) => { const a = shownTimes(t).arr; if (a && a <= target) k = i; });
    return k;
  }
  return list.findIndex((t) => { const d = shownTimes(t).dep; return d && d >= target; });
}

// ---------- Fewer changes, recommended trip (F-037) ----------
// Chips "Alla · Utan byten · Högst 1 byte" search again with ResRobot's maxChange. The
// recommended trip: the fewest changes among those at most 5 minutes slower than the fastest.
const CHANGE_CHOICES = [[null, 'Alla byten'], [0, 'Utan byten'], [1, 'Högst 1 byte']];
// F-093 (Q66): the list's choices under one "Val" chip, with the number changed from the start.
// F-092 (Q65): at least this many minutes at each change, off until chosen (5 the first time), remembered.
let chgExtra = getChgExtra();
const optsChanged = () => (state.together ? [chgExtra.on] : [state.maxChange != null, chgExtra.on, shortWalk && !state.walkAll, walkTimes, listDetails]).filter(Boolean).length; // F-100: around shared buses only the longer changes apply
const tuneIcon = '<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="16" cy="7" r="2.2" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="10" cy="17" r="2.2" fill="none" stroke="currentColor" stroke-width="2"/></svg>';

// F-058: chosen among the trips that suit the search: the next ones from now or from the
// chosen time, or the last ones that arrive in time; trips far too early do not count.
const REC_POOL = 4;
const walkMinutes = (t) => (t.parts || []).filter((p) => p.type === 'walk').reduce((m, p) => m + Math.max(0, (p.end - p.start) / 60000), 0);
const arrModePool = () => state.when?.mode === 'arr';
function recommendedIndex(list) {
  const idx = list.map((t, i) => i).filter((i) => list[i].vehicles.length);
  let pool;
  const target = state.when ? toSwedishDate(state.when.date, state.when.time) : null;
  if (target && state.when.mode === 'arr') pool = idx.filter((i) => shownTimes(list[i]).arr <= target).slice(-REC_POOL);
  else {
    // From now: the door-to-door start (a trip you should already have left for does not count).
    pool = target ? idx.filter((i) => shownTimes(list[i]).dep >= target).slice(0, REC_POOL)
      : idx.filter((i) => list[i].dep >= Date.now() - 60000).slice(0, REC_POOL);
  }
  if (pool.length < 2) return -1; // one trip alone is not a recommendation
  // And close in time: within an hour of the first (or, arriving by a time, the last) of them.
  const WINDOW = 3600000;
  pool = arrModePool() ? pool.filter((i) => shownTimes(list[pool[pool.length - 1]]).arr - shownTimes(list[i]).arr <= WINDOW)
    : pool.filter((i) => shownTimes(list[i]).dep - shownTimes(list[pool[0]]).dep <= WINDOW);
  // F-064: walking beyond five minutes counts double, so a long walk weighs against a trip.
  const cost = (t) => (t.minutes ?? Infinity) + Math.max(0, walkMinutes(t) - 5);
  const fastest = Math.min(...pool.map((i) => cost(list[i])));
  const arrMode = state.when?.mode === 'arr';
  let best = -1;
  for (const i of pool) {
    const t = list[i];
    if (cost(t) > fastest + 5) continue;
    const b = list[best];
    // Fewest changes; then less walking; then, arriving by a time, the latest start; else the earliest arrival.
    if (best < 0 || t.changes < b.changes || (t.changes === b.changes && (walkMinutes(t) < walkMinutes(b) - 2
      || (Math.abs(walkMinutes(t) - walkMinutes(b)) <= 2 && (arrMode ? t.dep > b.dep : t.arr < b.arr))))) best = i;
  }
  return best;
}

function renderList() {
  if (state.notice) announce(state.notice);
  const again = !!content.querySelector('ul.trips'); // more trips, a switch: not a new list
  const match = matchIndex(state.trips);
  const rec = recommendedIndex(state.trips);
  // F-043: one trip's route is on the map while the list shows: the one that fits the
  // chosen time, else the recommended one, else the first; a map button switches it.
  // state.drawn is the trip itself, so it stays right when trips are added above it.
  let drawnAt = state.trips.indexOf(state.drawn);
  const pickNew = drawnAt < 0;
  if (pickNew) {
    drawnAt = rec >= 0 ? rec : match >= 0 ? match : state.trips.length ? 0 : -1;
    state.drawn = state.trips[drawnAt] || null;
  }
  // B-014 (after Q41): time order, starting at the recommended trip; trips before it wait
  // behind "Visa tidigare" and come in above it, marked as new.
  // F-068: the saved trip (or, when it was missed or is gone, the next one on its line).
  const planAt = state.plan && !state.plan.missed ? planIndex(state.trips, state.plan) : -1;
  const planNext = state.plan && planAt < 0 ? planNextIndex(state.trips, state.plan) : -1;
  // Found after all (a later page brought it): take the "not found" notice back.
  if (planAt >= 0 && state.notice?.startsWith('Din sparade resa (')) state.notice = null;
  if (state.plan && state.planSearch && !state.plan.missed && planAt < 0 && !state.planNoted) {
    state.planNoted = true;
    const r0 = state.plan.rides[0];
    state.notice = `Din sparade resa (${r0.label} kl. ${r0.time} från ${r0.from}) hittades inte. Den kan vara inställd eller ändrad. Här är andra resor vid samma tid.`;
  }
  // Start at the recommended trip, or at the one that fits a chosen time if that is earlier;
  // decided once per search (state.startAt is reset by search()).
  // Q53: a saved specific trip that is found opens straight in its details (once, when the
  // list is first shown – never over a list already being read; the list is one tap back).
  if (planAt >= 0 && state.planSearch && !state.planOpened && !again) {
    state.planOpened = true;
    state.drawn = state.trips[planAt];
    return renderDetail(planAt);
  }
  if (state.startAt === undefined && (planAt >= 0 || planNext >= 0)) {
    const k = planAt >= 0 ? planAt : planNext;
    state.startAt = k > 0 ? state.trips[k] : null;
    state.drawn = state.trips[k];
    drawnAt = k;
  }
  if (state.startAt === undefined) {
    const first = [rec, match].filter((k) => k >= 0);
    const k = first.length ? Math.min(...first) : -1;
    state.startAt = k > 0 ? state.trips[k] : null;
  }
  const startIdx = state.startAt ? state.trips.indexOf(state.startAt) : -1;
  const order = state.trips.map((t, i) => i).filter((i) => i >= Math.max(0, startIdx));
  const hiddenEarlier = Math.max(0, startIdx);
  const items = order.map((i) => {
    const t = state.trips[i];
    const st = shownTimes(t);
    const ch = changesOf(t);
    const mapBtn = `<button class="icon-btn trip-map" type="button" data-show-trip="${i}" aria-pressed="${i === drawnAt}" aria-label="Visa på kartan: ${esc(st.depTime)} till ${esc(st.arrTime)}">${mapIcon}</button>`;
    const flags = [i === planAt ? `<span class="flag flag--plan">${starIcon}Din sparade resa</span>` : '',
      i === planNext ? `<span class="flag flag--plan">Nästa ${esc(state.plan.rides[0].label)}</span>` : '',
      state.together ? `<span class="flag flag--plan">${shareIcon}Tillsammans</span>` : '',
      i === rec && i !== planAt && !state.together ? `<span class="flag">${starIcon}Rekommenderad</span>` : '', i === match && i !== planAt ? `<span class="flag">${clockIcon}Passar din tid</span>` : ''].join('');
    const late = (t.parts || []).find((p) => p.type === 'ride')?.late || 0;
    // F-080 (Q58): the recommended trip, the one that fits the time and the saved one are
    // unfolded; the others folded to times, lines and when to leave, unless "Visa detaljer".
    const open = listDetails || i === rec || i === match || i === planAt || i === planNext || (state.together && i === 0);
    const more = [late ? `<span class="late">${firstRideLabel(t)} +${late} min</span>` : '',
      firstTrack(t) ? `från läge ${esc(firstTrack(t))}` : '',
      t.vehicles.length ? esc(transfersText(t.changes)) : '', changeNote(ch)].filter(Boolean);
    const leaveSpan = t.dep ? `<span class="leave" data-leave="${t.dep.getTime()}" data-time="${esc(t.depTime)}">${leaveHtml(t.dep.getTime(), t.depTime)}</span>` : '';
    const foot = open ? [leaveSpan, ...more].filter(Boolean).join(' · ')
      : [leaveSpan, late ? `<span class="late">+${late} min</span>` : ''].filter(Boolean).join(' · '); // Q62: the change time is in the row
    return `<li class="trip-item${state.fresh?.has(t) ? ' trip-item--new' : ''}"><button class="trip${i === match ? ' trip--match' : ''}${i === drawnAt ? ' trip--drawn' : ''}${open ? '' : ' trip--folded'}" type="button" data-trip="${i}">
      ${flags ? `<span class="trip-flags">${flags}</span>` : ''}
      <span class="trip-times"><strong>${esc(st.depTime)} – ${esc(st.arrTime)}${esc(dayNote(t))}</strong><span>${esc(formatDuration(st.minutes))}</span></span>
      <span class="legs">${t.vehicles.length ? legBadges(t) : '<span class="badge badge--walk">Gå hela vägen</span>'}</span>
      ${open ? `<span class="fold-part">${timeline({ timeline: st.timeline }, { withTimes: showTimes })}</span>` : ''}
      <span class="trip-foot"><span>${foot}</span></span>
    </button>${mapBtn}</li>`;
  }).join('');
  const title = state.destNamed ? `Till ${cleanStopName(state.destLabel)}` : 'Till platsen på kartan';
  const sub = state.together ? 'Från din position, med de delade bussarna' : state.originOverride ? 'Från där resan sparades' : 'Från din position';
  show(`<div class="sticky-top"><div class="head"><div class="head-text"><h2>${esc(title)}</h2><p class="head-sub">${esc(sub)}</p></div>
      ${state.together ? '' : `<button class="icon-btn icon-btn--accent" type="button" data-action="save-trip" aria-label="Spara resan">${starIcon}</button>`}
      <button class="icon-btn" type="button" data-action="retry" aria-label="Sök igen från där du är nu"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      ${closeButton()}</div>
    <div class="toolbar">
      ${state.together ? '' : `<button class="cp${state.when ? ' cp--sel' : ''}" type="button" data-action="time" aria-label="Ändra tid: ${esc(describeSearchTime(state.when))}">${clockIcon}${esc(describeSearchTime(state.when))}${downIcon}</button>`}
      <button class="cp${optsChanged() ? ' cp--sel' : ''}" type="button" data-action="list-opts" aria-expanded="${!!state.optsOpen}" aria-controls="list-opts">${tuneIcon}Val${optsChanged() ? ` (${optsChanged()})` : ''}${downIcon}</button>
    </div>
    <div class="opts" id="list-opts"${state.optsOpen ? '' : ' hidden'}>
      ${state.together ? '' : `<label class="cp${state.maxChange != null ? ' cp--sel' : ''}">${swapIcon}<select name="changes" aria-label="Antal byten">
        ${CHANGE_CHOICES.map(([v, label]) => `<option value="${v ?? ''}"${(state.maxChange ?? null) === v ? ' selected' : ''}>${label}</option>`).join('')}
      </select>${downIcon}</label>`}
      <span class="opts-pair"><button class="cp" type="button" data-action="chg-extra" aria-pressed="${chgExtra.on}">${clockIcon}Längre byten</button>${chgExtra.on ? `<label class="cp cp--sel"><select name="chg-min" aria-label="Minsta tid vid varje byte">${[3, 5, 10].map((m) => `<option value="${m}"${chgExtra.min === m ? ' selected' : ''}>minst ${m} min</option>`).join('')}</select>${downIcon}</label>` : ''}</span>
      ${state.together ? '' : `<button class="cp" type="button" data-action="short-walk" aria-pressed="${shortWalk && !state.walkAll}">${walkIcon}Mindre gång</button>
      <button class="cp" type="button" data-action="walk" aria-pressed="${walkTimes}">${clockIcon}Med gångtid</button>
      <button class="cp" type="button" data-action="list-details" aria-pressed="${listDetails}">${listIcon}Visa detaljer</button>`}
    </div></div>
    ${liveBar()}
    ${state.notice ? `<p class="notice">${esc(state.notice)}</p>` : ''}
    ${hiddenEarlier || state.earlier ? `<div class="more more--top"><button class="btn btn--small" type="button" data-action="earlier">Visa tidigare${hiddenEarlier ? ` (${hiddenEarlier})` : ''}</button></div>` : ''}
    <ul class="trips">${items}</ul>
    ${state.next ? `<div class="more"><button class="btn" type="button" data-action="more">${state.when ? 'Visa senare' : 'Visa fler resor'}</button></div>` : ''}
    <p class="privacy">${esc(PRIVACY)}</p>`, { keep: again });
  // A new list: the drawn trip's route on the map (the list starts with the recommended trip).
  if (state.selected == null && (!again || pickNew) && state.drawn) drawTrip(state.drawn, { fit: false });
}

// A ring around a step dot that would not show against the panel.
function ring(color) {
  const panelColor = isDark() ? DARK_PANEL : '#ffffff';
  if (!needsRing(color, panelColor)) return '';
  return `;box-shadow:0 0 0 2px ${isDark() ? '#eef1f5' : DARK}`;
}

function renderDetail(i, { keep = false } = {}) {
  const t = state.trips[i];
  state.selected = i;
  if (state.live && state.live.trip === t) return renderLive(); // F-074: the same screen, live
  const st = shownTimes(t);
  const sum = [formatDuration(st.minutes), t.vehicles.length ? transfersText(t.changes) : '', state.destNamed ? `till ${cleanStopName(state.destLabel)}` : ''].filter(Boolean).join(' · ');
  const leave = leaveText(t);
  const fromPlan = state.plan && planIndex(state.trips, state.plan) === i; // Q53: opened straight from a saved trip
  const sameView = !!content.querySelector('.tripview');
  show(`<div class="tripview"><div class="trip-top${sameView && !keep ? ' trip-top--in' : ''}">
    <div class="head">${backButton}<div class="head-text"><h2>${esc(st.depTime)} – ${esc(st.arrTime)}${esc(dayNote(t))}</h2><p class="head-sub">${esc(sum)}</p></div>${closeButton()}</div>
    ${t.vehicles.length ? `<div class="start-row"><button class="btn btn--primary btn--big" type="button" data-action="live">Starta resan</button>${leave ? `<p class="start-leave"><span class="leave" data-leave="${t.dep.getTime()}" data-time="${esc(t.depTime)}">${leaveHtml(t.dep.getTime(), t.depTime)}</span></p>` : ''}</div>
      <div class="detail-links">${fromPlan ? `<button class="link-btn" type="button" data-action="back">${listIcon}Fler resor</button>` : `<button class="link-btn" type="button" data-action="save-plan">${starIcon}Spara den här resan</button>`}
      <button class="link-btn" type="button" data-action="share">${shareIcon}Dela resan</button></div>` : ''}
    </div>
    <div class="trip-body">${itinerary(t)}${ticketButton(t)}</div></div>`, { keep: keep || sameView });
  drawTrip(t, { fit: !keep && !sameView });
}

const hm = (d) => (d ? d.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Stockholm' }) : '');
// "340 m", "1,1 km" (B-009)
const fmtDist = (m) => (m < 1000 ? `${Math.max(10, Math.round((m || 0) / 10) * 10)} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);
const walkLine = (p) => `Gå ${fmtDist(p.meters || 0)}, ca ${Math.max(1, Math.round((p.end - p.start) / 60000))} min`;

// F-067: a ride's row "12 min, 5 hållplatser" opens to the stops passed, with their times.
// F-088: on the ride you are on, it opens by itself (until you close it), stops already
// passed are grey, "Du är här" sits before the next stop and the next stop is marked.
function passing(p, mins, k = -1, live = null) {
  const mid = (p.stops || []).slice(1, -1);
  if (!mid.length) return `<span class="trip-meta">${mins} min</span>`;
  const label = `${mins} min, ${mid.length} ${mid.length === 1 ? 'hållplats' : 'hållplatser'}`;
  const on = live && live.ride === k && Number.isFinite(live.passed);
  const open = live && live.open && live.open.has(k);
  const here = '<li class="pass-here"><span></span><span><span class="you" aria-hidden="true"></span>Du är här</span></li>';
  // mid[j] is stop j + 1 of the ride: passed when j + 1 <= passed, next when j + 1 === passed + 1.
  const items = mid.map((st, j) => {
    const cls = on ? (j + 1 <= live.passed ? 'pass-gone' : j + 1 === live.passed + 1 ? 'pass-next' : '') : '';
    const tag = cls === 'pass-next' ? '<span class="pass-tag"> · nästa</span>' : cls === 'pass-gone' ? '<span class="sr-only">, passerad</span>' : '';
    const li = `<li${cls ? ` class="${cls}"` : ''}><span class="tn">${esc(st.time)}</span><span>${esc(st.name)}${tag}</span></li>`;
    return (on && j + 1 === live.passed + 1 ? here : '') + li;
  }).join('') + (on && live.passed + 1 > mid.length ? here : '');
  return `<details class="pass" data-pass="${k}"${open ? ' open' : ''}><summary data-pass-sum="${k}">${esc(label)}</summary><ol class="pass-list">${items}</ol></details>`;
}

// F-055: the trip as one line from top to bottom: a time per place, the line in the
// vehicle's colour (dotted where you walk), and each change explained (F-056).
function itinerary(t, { current = null, live = null } = {}) {
  const parts = t.parts || [];
  if (!parts.length) {
    return `<ol class="steps">${t.steps.map((x) => `<li class="step step--${x.kind}"><div class="step-title">${esc(x.title)}</div></li>`).join('')}</ol>`;
  }
  const changes = changesOf(t);
  const rows = [];
  const row = (o) => rows.push(o);
  parts.forEach((p, k) => {
    const prev = parts[k - 1];
    const next = parts[k + 1];
    if (p.type === 'walk') {
      if (k === 0) row({ time: p.start, name: 'Din position', sub: esc(walkLine(p)), line: 'walk', dot: '', part: 0 });
      // A walk after a ride is told on the row where you got off.
      return;
    }
    const v = p.vehicle;
    const rideMin = Math.max(1, Math.round((p.end - p.start) / 60000));
    if (!(prev && prev.type === 'ride')) {
      // Boarding where no ride arrived: the place, the line, and its departures.
      row({
        time: p.start,
        name: `${p.from.name}${p.from.track ? `, läge ${p.from.track}` : ''}`,
        sub: `<span class="it-line">${badge(v)}${p.direction ? `<span>mot ${esc(p.direction)}</span>` : ''}${p.together ? '<span class="flag flag--plan">Tillsammans</span>' : ''}${p.late ? `<span class="late">+${p.late} min</span>` : ''}</span>${passing(p, rideMin, k, live)}`,
        line: v.color, dot: v.color, part: k,
      });
    }
    const change = changes.find((c) => c.after === k);
    const last = !parts.slice(k + 1).some((q) => q.type === 'ride');
    let sub = '';
    // B-009: what to do on the first line, the minutes on their own line.
    if (change) sub = `<span class="chg chg--${change.risky ? 'risky' : change.kind}">${change.kind === 'walk' ? icon('walk') : swapIcon}<span class="chg-t"><span class="chg-what">${esc(change.what)}</span><span class="chg-when">${esc(change.when)}</span></span></span>`;
    else if (last && next?.type === 'walk') sub = esc(walkLine(next));
    row({ time: p.end, name: p.to.name, sub, line: next?.type === 'walk' ? 'walk' : 'none', dot: v.color, end: true, part: next?.type === 'walk' ? k + 1 : null, chg: !!change });
    if (change) {
      const n = parts.slice(k + 1).find((q) => q.type === 'ride');
      const nv = n.vehicle;
      const nm = Math.max(1, Math.round((n.end - n.start) / 60000));
      row({
        time: n.start,
        name: `${n.from.name}${n.from.track ? `, läge ${n.from.track}` : ''}`,
        sub: `<span class="it-line">${badge(nv)}${n.direction ? `<span>mot ${esc(n.direction)}</span>` : ''}${n.together ? '<span class="flag flag--plan">Tillsammans</span>' : ''}${n.late ? `<span class="late">+${n.late} min</span>` : ''}</span>${passing(n, nm, parts.indexOf(n), live)}`,
        line: nv.color, dot: nv.color, board: true, part: parts.indexOf(n),
      });
    }
  });
  const lastPart = parts[parts.length - 1];
  if (lastPart.type === 'walk') {
    row({ time: lastPart.end, name: state.destNamed ? cleanStopName(state.destLabel) : 'Framme', sub: '', line: 'none', dot: 'var(--accent)' });
  }
  // A change's next ride is added twice (after the change, and as its own ride): keep one.
  const seen = new Set();
  const out = rows.filter((r) => {
    const key = `${r.time?.getTime?.()}|${r.name}|${r.line}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // F-074: in the live view, the row of the part you are in.
  const nowAt = current == null ? -1 : out.findIndex((r) => r.part === current);
  return `<ol class="it">${out.map((r, k) => `<li class="it-row${k === nowAt ? ' it-row--now' : ''}${r.chg ? ' it-row--chg' : ''}"${k === nowAt ? ' aria-current="step"' : ''}>
      <span class="it-t">${esc(hm(r.time))}</span>
      <span class="it-r it-r--${r.line === 'walk' ? 'walk' : r.line === 'none' ? 'none' : 'ride'}"${r.line !== 'walk' && r.line !== 'none' ? ` style="--c:${esc(r.line)}"` : ''}><span class="it-d"${r.dot ? ` style="--dc:${esc(r.dot)}"` : ''}></span></span>
      <div class="it-c"><div class="it-n">${esc(r.name)}${k === nowAt ? ' <span class="you" aria-label="Du är här"></span>' : ''}</div>${r.sub ? `<div class="it-s">${r.sub}</div>` : ''}</div>
    </li>`).join('')}</ol>`;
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

// B-015: the route is drawn once, along the streets: walks on OpenStreetMap paths (F-028),
// rides along the line's real route (F-018). It waits up to ROUTE_WAIT_MS for them; what is
// not ready by then is drawn straight between the stops, and stays so (no redraw that jumps).
const ROUTE_WAIT_MS = 2500;
let drawToken = 0;
let paintedTrip = null; // the trip whose route is on the map now
function clearRoute() { drawToken++; routeLayer.clearLayers(); paintedTrip = null; map.getContainer().classList.remove('has-trip'); }

async function routeOf(s) {
  if (s.walk) return walkRoute(s.points[0], s.points[s.points.length - 1]).catch(() => null);
  const op = String(s.operator || '').toLowerCase();
  if (!s.line || !OPERATORS.includes(op)) return null;
  const data = await loadTransit();
  const l = data?.lines.find((x) => x.op === op && x.name === s.line);
  const shapes = l?.file ? await loadShape(op, l.file) : null;
  return shapes ? rideAlong(shapes, s.points) : null;
}

function drawTrip(trip, { fit = true } = {}) {
  // The same trip again (a realtime update): keep it on the map until the new one is ready.
  if (trip === paintedTrip) drawToken++;
  else clearRoute();
  const token = drawToken;
  if (fit) fitToTrip(trip);
  const deadline = new Promise((resolve) => { setTimeout(() => resolve(null), ROUTE_WAIT_MS); });
  Promise.all(trip.shapes.map((s) => Promise.race([routeOf(s).catch(() => null), deadline])))
    .then((routes) => { if (token === drawToken) paintTrip(trip, routes); });
}

const WALK_LIGHT = '#0f766e'; // the app's teal (--accent)
const WALK_DARK = '#2dd4bf';
function paintTrip(trip, routes) {
  routeLayer.clearLayers();
  paintedTrip = trip;
  map.getContainer().classList.add('has-trip'); // Q56: the chosen lines paler while a trip shows
  trip.shapes.forEach((s, k) => {
    const pts = routes[k] && routes[k].length >= 2 ? routes[k] : s.points;
    const latlngs = pts.map((p) => [p.lat, p.lon]);
    // B-018: walks as round dots in the app's teal with an edge, so they stand out from the
    // maps' own dashed footpaths (grey or white); rides as a solid line with an edge.
    if (s.walk) {
      const dots = { dashArray: '0.1 13', lineCap: 'round', lineJoin: 'round', interactive: false };
      L.polyline(latlngs, { ...dots, color: isDark() ? '#0b1215' : '#ffffff', weight: 11, opacity: 0.95 }).addTo(routeLayer);
      L.polyline(latlngs, { ...dots, color: isDark() ? WALK_DARK : WALK_LIGHT, weight: 7, opacity: 1 }).addTo(routeLayer);
      return;
    }
    const color = s.color;
    L.polyline(latlngs, { color: isDark() ? '#ffffff' : DARK, weight: 9, opacity: isDark() ? 0.85 : 0.75, interactive: false }).addTo(routeLayer);
    L.polyline(latlngs, { color, weight: 6, lineCap: 'round', interactive: false }).addTo(routeLayer);
    for (const p of [latlngs[0], latlngs[latlngs.length - 1]]) {
      L.circleMarker(p, { radius: 5, color, weight: 3, fillColor: '#fff', fillOpacity: 1, interactive: false }).addTo(routeLayer);
    }
  });
  for (const s of trip.shapes) {
    if (s.walk || !s.label) continue;
    mapTag(midpoint(s.points), `<span class="map-tag" style="background:${esc(s.bg)};color:${esc(s.text)}">${icon(s.kind)}${s.line ? esc(s.line) : esc(s.label)}</span>`, 'map-tag--line');
  }
  // Where to board, when the stop has platforms: "Läge B" beside the first stop of each ride
  // that does not start with a change at the same stop (the change tag says it there).
  (trip.parts || []).forEach((p, k) => {
    if (p.type !== 'ride' || !p.from?.track || !Number.isFinite(p.from.lat)) return;
    if (k > 0 && trip.parts[k - 1].type === 'ride') return;
    const at = p.from.trackPos || p.from; // Q48: at the platform itself when known
    mapTag([at.lat, at.lon], `<span class="map-tag map-tag--change">Läge ${esc(p.from.track)}</span>`, 'map-tag--side');
  });
  const ch = changesOf(trip);
  trip.transfers.forEach((x, k) => {
    if (x.minutes == null) return;
    // F-056: on the map too, whether to stay, change platform or walk.
    const c = ch[k];
    const text = c?.kind === 'walk' ? `Byte: gå ${Math.max(10, Math.round(c.meters / 10) * 10)} m · ${c.spareMin} min över`
      : c?.kind === 'track' ? `Byte ${c.waitMin} min, samma läge` : `Byte ${c ? c.waitMin : x.minutes} min${x.walk ? ', gå' : ''}`;
    mapTag([x.point.lat, x.point.lon], `<span class="map-tag map-tag--change">${esc(text)}</span>`, 'map-tag--side');
  });
}

function fitToTrip(trip) {
  const pts = [];
  if (state.fix) pts.push([state.fix.lat, state.fix.lon]);
  if (state.dest) pts.push([state.dest.lat, state.dest.lon]);
  if (trip) for (const s of trip.shapes) for (const p of s.points) pts.push([p.lat, p.lon]);
  if (pts.length < 2) return;
  // The panel has just changed height: measure the map again before fitting.
  map.invalidateSize({ pan: false });
  // F-057: in quarter steps and with small margins, so the route fills the map; pinch and
  // one-finger zoom still end on whole steps.
  map.options.zoomSnap = 0.25;
  map.fitBounds(L.latLngBounds(pts), { paddingTopLeft: [28 + mapLeft(), 28], paddingBottomRight: [28, wide() ? 28 : 52], maxZoom: 17 }); // B-046: 24 px under the panel's corners; F-099: beside the side panel
  map.options.zoomSnap = 1;
  lastFit = { trip, at: Date.now() };
}
// The panel may still be growing when a trip is fitted: fit once more when it has settled.
let lastFit = null;
panel.addEventListener('transitionend', (e) => {
  if (e.target !== panel || e.propertyName !== 'height' || !lastFit || Date.now() - lastFit.at > 1000) return;
  if (state.live && content.querySelector('.live')) { lastFit = null; return; } // the live view's follow mode moves the map
  const { trip } = lastFit;
  lastFit = null;
  if (!trip || state.trips?.includes(trip)) fitToTrip(trip);
  lastFit = null;
});



// ---------- Departure board (F-033) ----------
// The next two hours from a stop, with a chip per line to filter on. "Visa fler" asks for
// the two hours after the last one shown.
function boardVehicle(d) {
  const code = Number(d.catCode);
  const kind = MODE_KIND[code] || 'other';
  const mode = MODES[code] || 'Linje';
  const color = vehicleColor({ kind, operator: d.operator, line: d.line, name: d.name });
  const { bg, text } = labelColors(color);
  return { kind, mode, line: d.line, label: d.line ? `${mode} ${d.line}` : mode, color, bg, text, operator: d.operator };
}

const cleanStopName = (n) => String(n || '').replace(/\s*\([^()]*\skn\)\s*$/, '').trim();
// An end stop without ResRobot's place tags: "Stenhagenskolan (Uppsala) (Uppsala kn)" →
// "Stenhagenskolan" (B-013); the board's own stop already says where it is.
const endStopName = (n) => cleanStopName(n).replace(/\s*\([^()]*\)\s*$/, '').trim() || cleanStopName(n);
const boardKey = (d) => `${d.date} ${d.time}|${d.line}|${d.direction}`;

async function openBoard(stop, from = '') {
  if (!from && content.querySelector('.lines-view')) from = 'lines';
  state.board = { stop, from, list: [], filter: new Set(), dirs: new Set(), loading: true, error: null, more: true, request: ++boardRequests };
  renderBoard();
  await loadBoard();
}
let boardRequests = 0;

async function loadBoard() {
  const b = state.board;
  if (!b || !WORKER_URL) return;
  const id = b.request;
  // Without an id, first try the name search (stops carry ResRobot's id there) and take the
  // nearest stop with that name; the Worker's own position lookup is the fallback.
  if (!b.stop.id && b.stop.name && !b.triedSearch) {
    b.triedSearch = true;
    try {
      const su = new URL('/search', WORKER_URL);
      su.searchParams.set('q', b.stop.name.replace(/\s*\([^)]*\)\s*$/, ''));
      const sr = await fetch(su, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
      const sb = await sr.json().catch(() => null);
      const near = (sb?.results || []).filter((r) => r.id).map((r) => ({ ...r, d: distanceMeters(b.stop, r) })).sort((x, y) => x.d - y.d)[0];
      if (state.board?.request !== id) return;
      if (near && near.d <= 300) b.stop.id = near.id;
    } catch { /* fall back to the position lookup */ }
  }
  const url = new URL('/departures', WORKER_URL);
  if (b.stop.id) url.searchParams.set('id', b.stop.id);
  else {
    // A stop from the map: the Worker finds ResRobot's id from the position and name.
    url.searchParams.set('lat', b.stop.lat.toFixed(6));
    url.searchParams.set('lon', b.stop.lon.toFixed(6));
    url.searchParams.set('name', b.stop.name);
  }
  const last = b.list[b.list.length - 1];
  if (last) {
    // Two more hours from one minute after the last departure shown.
    const [h, m] = last.time.split(':').map(Number);
    const next = new Date(Date.UTC(2000, 0, 1, h, m + 1));
    url.searchParams.set('date', next.getUTCDate() === 2 ? nextDate(last.date) : last.date);
    url.searchParams.set('time', `${String(next.getUTCHours()).padStart(2, '0')}:${String(next.getUTCMinutes()).padStart(2, '0')}`);
  }
  b.loading = true;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
    const body = await res.json().catch(() => null);
    if (state.board?.request !== id) return;
    if (!res.ok || !Array.isArray(body?.departures)) {
      const code = body?.errorCode || body?.error || `HTTP ${res.status}`;
      if (code === 'NO_STOP_NEAR') { b.more = false; b.note = 'Hittade ingen hållplats här hos Trafiklab.'; }
      else if (/^(SVC_NO_RESULT|H89\d)/.test(code)) b.more = false; else throw Object.assign(new Error(code), { code });
    } else {
      if (body.id && !b.stop.id) {
        b.stop.id = body.id;
        if (body.matched === false && body.name) b.note = `Visar närmaste hållplats: ${cleanStopName(body.name)}`;
      }
      const seen = new Set(b.list.map(boardKey));
      const fresh = body.departures.filter((d) => !seen.has(boardKey(d)));
      if (!fresh.length) b.more = false;
      const fill = addBoardTracks(b.stop, fresh);
      if (!(await withinMs(fill.then(() => true), TRACKS_WAIT_MS))) {
        fill.then(() => { if (state.board === b && content.querySelector('.board')) renderBoard(); }).catch(() => {});
      }
      if (state.board?.request !== id) return;
      b.list = [...b.list, ...fresh];
    }
    b.error = null;
  } catch (err) {
    if (state.board?.request !== id) return;
    b.error = err?.code || 'network';
  }
  b.loading = false;
  if (state.board === b && content.querySelector('.board')) renderBoard();
}

function nextDate(date) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

function renderBoard() {
  const b = state.board;
  const lines = new Map();
  for (const d of b.list) {
    const v = boardVehicle(d);
    if (!lines.has(v.label)) lines.set(v.label, v);
  }
  const sorted = [...lines.values()].sort((x, y) => (parseInt(x.line, 10) || 9999) - (parseInt(y.line, 10) || 9999) || x.label.localeCompare(y.label, 'sv'));
  const chips = sorted.length > 1 ? `<div class="chips chips--row" role="group" aria-label="Visa linjer">
      <button class="chip" type="button" data-board-all aria-pressed="${b.filter.size === 0}">Alla linjer</button>
      ${sorted.map((v) => `<button class="chip" type="button" data-board-line="${esc(v.label)}" aria-pressed="${b.filter.has(v.label)}">${badge(v)}</button>`).join('')}
    </div>` : '';
  // F-044: a stop picked on the map has both sides of the street; a chip per direction
  // shows only one side.
  const byLine = b.list.filter((d) => !b.filter.size || b.filter.has(boardVehicle(d).label));
  const dirNames = [...new Set(byLine.map((d) => d.direction).filter(Boolean))].sort((x, y) => x.localeCompare(y, 'sv'));
  for (const x of [...b.dirs]) if (!dirNames.includes(x)) b.dirs.delete(x);
  // B-013: "Res hit" and the directions on one row that scrolls sideways.
  const canGo = Number.isFinite(b.stop.lat) && Number.isFinite(b.stop.lon);
  const goBtn = canGo ? `<button class="btn btn--primary btn--small board-go" type="button" data-action="board-go">${goIcon}Res hit</button>` : '';
  const dirChips = dirNames.length > 1 || goBtn ? `<div class="chips chips--row chips--dirs" role="group" aria-label="Res hit och riktningar">
      ${goBtn}
      ${dirNames.length > 1 ? `<button class="chip" type="button" data-board-dirs-all aria-pressed="${b.dirs.size === 0}">Alla riktningar</button>
      ${dirNames.map((x) => `<button class="chip" type="button" data-board-dir="${esc(x)}" aria-pressed="${b.dirs.has(x)}">mot ${esc(endStopName(x))}</button>`).join('')}` : ''}
    </div>` : '';
  const now = Date.now();
  const rows = byLine.filter((d) => !b.dirs.size || b.dirs.has(d.direction)).map((d) => {
    const v = boardVehicle(d);
    const planned = d.time.slice(0, 5);
    const real = d.rtTime ? d.rtTime.slice(0, 5) : '';
    const when = toSwedishDate(d.rtDate || d.date, real || planned);
    const mins = when ? Math.round((when - now) / 60000) : null;
    const plannedAt = toSwedishDate(d.date, planned);
    const late = when && plannedAt ? Math.round((when - plannedAt) / 60000) : 0;
    const extra = [late > 0 ? `<span class="late">+${late} min</span>` : '', d.track ? `Läge ${esc(d.track)}` : ''].filter(Boolean).join(' · ');
    return `<li class="dep">
        <span class="dep-time"><b>${esc(real || planned)}</b>${real && real !== planned ? `<s><span class="sr-only">tidtabell </span>${esc(planned)}</s>` : ''}</span>
        <span class="dep-line">${badge(v)}</span>
        <span class="dep-dir">${d.direction ? `<span class="trip-meta">mot </span>${esc(endStopName(d.direction))}` : ''}${extra ? `<span class="dep-sub">${extra}</span>` : ''}</span>
        <span class="dep-in${mins != null && mins <= 0 ? ' dep-in--now' : ''}">${mins == null ? '' : inText(when - now).replace(/^nu$/, 'Nu')}</span>
      </li>`;
  }).join('');
  const keep = !!content.querySelector('.board');
  show(`<div class="board">
      <div class="sticky-top"><div class="head">${backTo()}<div class="head-text"><h2><span class="sr-only">Avgångar från </span>${esc(cleanStopName(b.stop.name))}</h2><p class="head-sub">Hållplats${state.fix && Number.isFinite(b.stop.lat) ? ` · ${esc(formatKm(distanceMeters(state.fix, b.stop)))} bort` : ''}</p></div>${closeButton()}</div>
      ${b.note ? `<p class="trip-meta">${esc(b.note)}</p>` : ''}
      ${dirChips}
      ${chips}</div>
      ${b.list.length ? `<ul class="deps">${rows}</ul>` : b.loading ? '' : `<p class="trip-meta">${b.error ? 'Kunde inte hämta avgångarna just nu.' : 'Inga avgångar de närmaste två timmarna.'}</p>`}
      ${b.loading ? '<div class="status"><span class="spinner" aria-hidden="true"></span><p>Hämtar avgångar…</p></div>' : ''}
      ${b.error && b.list.length ? '<p class="trip-meta">Kunde inte hämta fler just nu.</p>' : ''}
      ${!b.loading && (b.more || b.error) && b.list.length ? '<div class="more"><button class="btn" type="button" data-action="board-more">Visa fler avgångar</button></div>' : ''}
      ${b.error && !b.list.length ? '<div class="actions"><button class="btn btn--primary" type="button" data-action="board-more">Försök igen</button></div>' : ''}
    </div>`, { keep });
  markBoardStop(b.stop);
}

// ---------- The chosen stop on the map (B-022, F-071) ----------
// While a stop's departures show: a larger teal dot with its name, the map moved to show it,
// and each platform as a tag "A", "B" where it is. Gone when the view changes.
function markBoardStop(stop) {
  const key = stop && Number.isFinite(stop.lat) && Number.isFinite(stop.lon) ? `${stop.lat},${stop.lon}|${stop.name || ''}` : null;
  if (key === boardMarked) return;
  boardMarked = key;
  const token = ++boardMarkToken;
  boardLayer.clearLayers();
  // Zoomed in for the platforms: back to the view before, unless the map was moved since.
  if (boardView) {
    const { before, set } = boardView;
    boardView = null;
    // At once: a next board's platforms read the zoom right after (no animation in between).
    if (map.getZoom() === set.zoom && map.getCenter().distanceTo(set.center) < 5) map.setView(before.center, before.zoom, { animate: false });
  }
  if (!key) return;
  const ll = [stop.lat, stop.lon];
  L.marker(ll, { icon: L.divIcon({ className: 'stop-pin stop-pin--on', iconSize: [44, 44], iconAnchor: [22, 22], html: '<span></span>' }),
    interactive: false, keyboard: false, zIndexOffset: 900 }).addTo(boardLayer);
  const label = L.marker(ll, { icon: L.divIcon({ className: 'map-tag-anchor map-tag--side', iconSize: [0, 0],
    html: `<span class="map-tag map-tag--stop">${esc(cleanStopName(stop.name))}</span>` }), interactive: false, keyboard: false, zIndexOffset: 800 }).addTo(boardLayer);
  map.invalidateSize({ pan: false });
  if (!map.getBounds().pad(-0.12).contains(ll)) map.panTo(ll, { animate: !reduceMotion() });
  stopPlatforms(stop).then((list) => {
    if (token !== boardMarkToken || list.length < 2) return; // one platform: nothing to tell apart
    label.remove(); // the platforms' tags say where; the name is in the panel
    // Close enough that the tags stand apart (platforms are often 20–40 m from each other).
    const fitBounds = L.latLngBounds([ll, ...list.map((p) => [p.lat, p.lon])]);
    if (map.getZoom() < BOARD_ZOOM || !map.getBounds().pad(-0.1).contains(fitBounds)) {
      const before = { center: map.getCenter(), zoom: map.getZoom() };
      lastFit = null; // no late refit of a trip over it
      map.fitBounds(fitBounds, { padding: [48, 48], maxZoom: BOARD_ZOOM, animate: false });
      boardView = { before, set: { center: map.getCenter(), zoom: map.getZoom() } };
    }
    for (const p of list) {
      L.marker([p.lat, p.lon], { icon: L.divIcon({ className: 'map-tag-anchor', iconSize: [0, 0],
        html: `<span class="map-tag map-tag--plat" aria-hidden="true">${esc(p.code)}</span>` }), interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(boardLayer);
    }
  }).catch(() => {});
}

// A Swedish date and time ("2026-12-09", "14:05") as a Date.
function toSwedishDate(date, time) {
  if (!date || !time) return null;
  const now = swedishNow();
  const nowMs = Date.now();
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const [ny, nm, nd] = now.date.split('-').map(Number);
  const [nh, nmin] = now.time.split(':').map(Number);
  let diff = (Date.UTC(y, m - 1, d, hh, mm) - Date.UTC(ny, nm - 1, nd, nh, nmin));
  if (diff < -12 * 3600000) diff += 86400000; // a realtime time just after midnight on yesterday's date
  return new Date(nowMs - (nowMs % 60000) + diff);
}

// ---------- Live trip view (D-035) ----------
// "Starta resan": what to do now in large type, a bar for the trip; the whole trip one tap
// away. Updated every 15 s and with each GPS fix. A missed departure shows new suggestions;
// the traveller switches with "Byt" (never automatically).
let liveTimer = null;
let lastLiveRender = 0;

function startLive() {
  wakeGps(); // F-096: the GPS stays awake during a trip
  unlock(); // this tap lets the alert make sound later
  const alert = getAlertOn();
  // F-074: the trip itself is kept, so the trip goes on while the list is shown (Q52).
  state.live = { trip: state.trips?.[state.selected] || null, alts: null, altsFor: null, altsLoading: false, alert, screen: true, alerted: new Set(), follow: true };
  keepScreenOn(alert);
  clearInterval(liveTimer);
  liveTimer = setInterval(() => {
    if (!state.live) return;
    checkAlert();
    if (document.visibilityState === 'visible' && content.querySelector('.live')) renderLive({ auto: true });
    // The list's "Resa pågår" bar says what to do now too (Q52).
    const bar = content.querySelector('.live-bar');
    if (bar && document.visibilityState === 'visible') bar.outerHTML = liveBar();
  }, 15000);
  renderLive();
}

function endLive() {
  sheet.liveFull = false; // F-090: the next view keeps the height it gets
  followBtn.hidden = true;
  clearInterval(liveTimer);
  liveTimer = null;
  if (state.live) keepScreenOn(false);
  state.live = null;
}

async function findAlternatives(trip, missedLabel) {
  const L1 = state.live;
  if (!state.fix || !L1 || L1.altsLoading) return;
  L1.altsLoading = true;
  try {
    // Always from now and from here, whatever time the trip was searched for.
    const url = tripUrl(null, { lat: state.fix.lat, lon: state.fix.lon });
    ['date', 'time', 'searchForArrival'].forEach((k) => url.searchParams.delete(k));
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
    const body = await res.json().catch(() => null);
    if (state.live !== L1) return;
    const now = Date.now();
    const fresh = body && res.ok ? parseResponse(body, 20).filter((t) => !t.rides[0] || t.rides[0].dep > now) : null;
    L1.alts = fresh ? alternatives(missedLabel, fresh) : [];
    L1.altsError = !fresh;
  } catch (err) {
    if (state.live === L1) { L1.alts = []; L1.altsError = err?.type !== 'noTrip'; }
  }
  if (state.live === L1) { L1.altsLoading = false; renderLive(); }
}

// F-039: one stop before getting off, once per ride; later if the page was away just then
// (another view open, screen off). Checked by the timer and GPS whatever view is open.
function checkAlert() {
  const L1 = state.live;
  const t = L1?.trip;
  if (!L1?.alert || !t) return;
  const s = liveStatus(t, state.fix, new Date(), { missed: L1.missedFor === t });
  if (s.phase !== 'ride' || s.left > 1) return;
  const part = t.parts[s.current];
  const key = `${rideKey(t)}#${s.current}`; // survives a realtime update of the trip
  if (!part || L1.alerted.has(key)) return;
  L1.alerted.add(key);
  alertNow(s.left === 1 ? `Nästa hållplats: ${s.alight}. Dags att gå av.` : `Kliv av här, vid ${s.alight}.`);
}

// B-010: a redraw by a timer or GPS waits while the finger is on the panel or it is still
// scrolling (a flick goes on after the finger lifts), so the view does not jump under it.
let touchAt = 0;          // when a touch on the panel began (0: none now)
let touchTarget = null;
let panelScrolledAt = 0;
let lastTouchEnd = 0;
let liveRetry = null;
const panelBusy = () => {
  const touching = touchAt && touchTarget?.isConnected && Date.now() - touchAt < 10000;
  return touching || Date.now() - panelScrolledAt < 800;
};
sheetBody.addEventListener('touchstart', (e) => { touchAt = Date.now(); touchTarget = e.target; }, { passive: true });
const panelLetGo = () => { touchAt = 0; touchTarget = null; lastTouchEnd = Date.now(); panelScrolledAt = Date.now(); };
sheetBody.addEventListener('touchend', panelLetGo, { passive: true });
sheetBody.addEventListener('touchcancel', panelLetGo, { passive: true });
sheetBody.addEventListener('wheel', () => { panelScrolledAt = Date.now(); }, { passive: true });
// Scrolling that the user started (by finger, its flick, the wheel or the scrollbar).
sheetBody.addEventListener('scroll', () => { if (touchAt || Date.now() - lastTouchEnd < 3000 || Date.now() - panelScrolledAt < 800) panelScrolledAt = Date.now(); }, { passive: true });
sheetBody.addEventListener('pointerdown', () => { panelScrolledAt = Date.now(); });
function retryLive() {
  clearTimeout(liveRetry);
  liveRetry = setTimeout(() => {
    liveRetry = null;
    if (!state.live || !content.querySelector('.live')) return;
    if (panelBusy()) return retryLive();
    renderLive({ auto: true });
  }, 900);
}

// B-039: the live view's bar in parts like the cards' bar (walks dotted, rides in their
// colours, waits striped), from the trip's own times (realtime where given), so the walk
// at the end and the time to change show too. The progress is drawn over it.
function liveTrack(t) {
  const parts = t.parts || [];
  const dep = t.dep;
  const arr = parts[parts.length - 1]?.end || t.arr;
  if (!dep || !arr || !(arr - dep > 0)) return '';
  const segs = [];
  let cursor = dep.getTime();
  for (const p of parts) {
    const a = p.start.getTime();
    const b = p.end.getTime();
    if (a > cursor) segs.push({ type: 'wait', ms: a - cursor });
    const from = Math.max(a, cursor);
    if (b > from) segs.push({ type: p.type, ms: b - from, v: p.vehicle });
    cursor = Math.max(cursor, b);
  }
  if (arr.getTime() > cursor) segs.push({ type: 'wait', ms: arr.getTime() - cursor });
  return `<span class="timeline" aria-hidden="true">${segs.map((g) => `<span class="tl tl--${g.type}" style="flex-grow:${(g.ms / 60000).toFixed(2)}${g.type === 'ride' && g.v ? `;background:${esc(g.v.bg || g.v.color)}` : ''}"></span>`).join('')}</span>`;
}

function renderLive({ auto = false } = {}) {
  if (auto && content.querySelector('.live') && panelBusy()) { checkAlert(); retryLive(); return; }
  clearTimeout(liveRetry);
  const t = state.live?.trip;
  if (!t || state.trips?.[state.selected] !== t) return; // the list is shown: the trip goes on (Q52)
  lastLiveRender = Date.now();
  const L1 = state.live;
  const s = liveStatus(t, state.fix, new Date(), { missed: L1.missedFor === t });
  if (s.phase === 'missed') L1.missedFor = t; // stays missed until "Byt" or the end
  checkAlert();
  if (s.phase === 'missed' && L1.altsFor !== t) {
    L1.altsFor = t;
    L1.alts = null;
    findAlternatives(t, t.rides[0].label);
  }
  const banner = s.tone === 'warn' ? '<p class="live-banner live-banner--warn">Liten marginal. Gå lite fortare, eller ta nästa avgång.</p>'
    : s.tone === 'bad' ? `<p class="live-banner live-banner--bad">${esc(t.rides[0].label)} kl. ${esc(t.rides[0].time)} har gått.</p>` : '';
  let alts = '';
  if (s.phase === 'missed') {
    alts = !L1.alts ? '<div class="status"><span class="spinner" aria-hidden="true"></span><p>Söker nya förslag…</p></div>'
      : !L1.alts.length ? (L1.altsError
        ? '<p class="trip-meta">Kunde inte söka nya förslag just nu.</p><div class="actions"><button class="btn btn--primary" type="button" data-action="alts-retry">Försök igen</button></div>'
        : '<p class="trip-meta">Hittade inga nya förslag just nu.</p>')
      : `<ul class="alts">${L1.alts.map((a, k) => `<li class="alt"><div><b>${esc(a.trip.depTime)} ${arrow()} ${esc(a.trip.arrTime)}</b> <span class="trip-meta">${esc(a.why)}</span>
          <div class="badges">${a.trip.vehicles.map(badge).join('')}</div></div>
          <button class="btn btn--primary" type="button" data-alt="${k}">Byt</button></li>`).join('')}</ul>`;
  }
  const pct = Math.round(s.progress * 100);
  const now = new Date();
  const summary = s.phase === 'arrived' ? '' : `<div class="prog prog--track" role="progressbar" aria-label="Hur långt du har kommit" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}">${liveTrack(t)}<i class="prog-done" style="width:${pct}%"></i><em class="prog-you" style="left:calc(8px + (100% - 16px) * ${(pct / 100).toFixed(3)})"></em></div>
    <p class="prog-meta"><span>Nu ${esc(hm(now))}</span><span>${s.remaining ? `${esc(s.remaining)} kvar` : ''}</span></p>`;
  // Q43: the title says what to do, the box when: stops left on board, else minutes, or
  // the clock time when more than an hour away.
  const at = (ms) => new Date(now.getTime() + ms);
  const knownStops = (t.parts[s.current]?.stops?.length || 0) >= 2; // else live.js guesses
  const before = s.phase === 'before';
  const big = s.phase === 'ride' && knownStops && Number.isFinite(s.left) && s.left > 0 ? { n: String(s.left), unit: s.left === 1 ? 'hållplats' : 'hållplatser' }
    : !Number.isFinite(s.untilMs) ? null
      : s.untilMs <= 30000 ? { n: 'nu', unit: '' }
        : s.untilMs < 3600000 ? { n: String(Math.ceil(s.untilMs / 60000)), unit: before ? 'min tills du går' : 'min' }
          : { n: hm(at(s.untilMs)), pre: before ? 'gå kl.' : 'kl.', clock: true };
  // F-074: the same screen as the details: the top block turns live (animated the first
  // time), the whole trip stays below with the part you are in marked.
  const wasLive = !!content.querySelector('.live');
  const morph = !wasLive && !!content.querySelector('.tripview');
  // F-088: the stop list of the ride you are on opens by itself once; after that it stays
  // as you leave it (open or closed) through the redraws.
  // Kept on the trip (not read from the page), so it survives leaving the live view too.
  const open = L1.passOpen || (L1.passOpen = new Set());
  const ride = s.phase === 'ride' && Number.isFinite(s.passed) ? s.current : -1;
  if (ride >= 0 && L1.passAuto !== ride) { L1.passAuto = ride; open.add(ride); }
  show(`<div class="tripview live"><div class="trip-top${morph ? ' trip-top--in' : ''}">
      <div class="head live-head">${liveBackButton}<h2 class="live-to">${state.destNamed ? `Till ${esc(cleanStopName(state.destLabel))} · framme` : 'Framme'} ${esc(s.arrTime)}</h2>
        <button class="btn btn--small" type="button" data-action="live-end">Avsluta</button></div>
      ${banner}
      <div class="live-now"><div><p class="live-title">${esc(s.action || s.title)}</p>
      ${s.sub ? `<p class="live-sub">${esc(s.sub)}</p>` : ''}</div>
      ${big ? `<p class="live-big${big.clock ? ' live-big--clock' : ''}">${big.pre ? `<span>${esc(big.pre)}</span>` : ''}<b class="tn">${esc(big.n)}</b>${big.unit ? `<span>${esc(big.unit)}</span>` : ''}</p>` : ''}</div>
      ${alts}
      ${summary}
      </div>
      <div class="trip-body">${itinerary(t, { current: Math.max(0, s.current), live: { ride, passed: s.passed, open } })}
      <div class="live-switches">
        <label class="sw"><span><span class="sw-t">${bellIcon}Säg till när jag ska gå av</span><span class="sw-s">Ljud, vibration och uppläst besked en hållplats innan</span></span><input type="checkbox" role="switch" name="alert-live"${L1.alert ? ' checked' : ''}></label>
        ${L1.alert && screenLockSupported() ? `<label class="sw"><span><span class="sw-t">Håll skärmen tänd</span><span class="sw-s">Behövs för att larmet ska komma</span></span><input type="checkbox" role="switch" name="screen-live"${L1.screen ? ' checked' : ''}></label>` : ''}
      </div>
      ${s.phase === 'arrived' ? '<div class="actions"><button class="btn btn--primary" type="button" data-action="live-end">Avsluta</button></div>' : ''}
      ${ticketButton(t)}</div>
    </div>`, { keep: wasLive || morph });
  // F-090 (Q63): the live view opens over the whole screen, however it is reached; drag
  // down (or tap the handle) for the map.
  if (!wasLive) { setSheet('full'); sheet.liveFull = true; }
  announce(s.title);
  followCamera(t, s);
}

// ---------- Follow mode (F-050) ----------
// During the trip the map shows you and where you are going next: the stop to walk to,
// the stop to get off at, or the destination. Moving the map yourself pauses it; "Följ"
// on the map turns it on again. (The map is not turned with your heading: Leaflet cannot
// rotate the map.)
const followBtn = document.createElement('button');
followBtn.type = 'button';
followBtn.className = 'fab fab--follow';
followBtn.hidden = true;
followBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 18-7-4-7 4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg><span>Följ</span>';
followBtn.setAttribute('aria-label', 'Följ mig på kartan');
$('#app').append(followBtn);
let followMoving = false;
followBtn.addEventListener('click', () => {
  if (!state.live) return;
  state.live.follow = true;
  followBtn.hidden = true;
  renderLive();
});
// The user's own gestures pause following: a drag, a pinch (two fingers) or the wheel.
function pauseFollow() {
  if (state.live?.follow) { state.live.follow = false; followBtn.hidden = !content.querySelector('.live'); }
}
map.on('dragstart', pauseFollow);
map.on('zoomstart', () => { if (!followMoving) pauseFollow(); });
map.getContainer().addEventListener('touchstart', (e) => { if (e.touches.length > 1) pauseFollow(); }, { passive: true });
map.getContainer().addEventListener('wheel', pauseFollow, { passive: true });
map.on('moveend', () => { followMoving = false; });

function followTarget(t, s) {
  const parts = t.parts || [];
  const part = parts[Math.max(0, s.current)];
  if (s.phase === 'arrived' || s.phase === 'missed' || !part) return null;
  if (s.phase === 'ride') return part.to;
  if (s.phase === 'final') return parts[parts.length - 1]?.to || state.dest;
  const nextRide = parts.slice(Math.max(0, s.current)).find((p) => p.type === 'ride');
  return nextRide?.from || state.dest;
}

function followCamera(t, s) {
  if (!state.live?.follow || !state.fix) { followBtn.hidden = !state.live || !!state.live?.follow; return; }
  followBtn.hidden = true;
  if (map.getSize().y < 120) return; // hidden under the full panel (F-090): placed when it shows
  const target = followTarget(t, s);
  const me = [state.fix.lat, state.fix.lon];
  followMoving = true;
  if (target && Number.isFinite(target.lat)) {
    map.fitBounds(L.latLngBounds([me, [target.lat, target.lon]]), { paddingTopLeft: [56 + mapLeft(), 56], paddingBottomRight: [56, 56], maxZoom: 17, animate: !reduceMotion() });
  } else {
    map.setView(me, Math.max(map.getZoom(), 16), { animate: !reduceMotion() });
  }
  setTimeout(() => { followMoving = false; }, 400); // moveend clears it sooner
}
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
// F-097: things open and close softly (height and fade, the panel's easing); at once with
// reduced motion. `done` runs when it has closed.
const EASE = 'cubic-bezier(.2, .8, .2, 1)';
function openSoftly(el, ms = 220) {
  if (!el || reduceMotion()) return;
  const h = el.scrollHeight;
  el.style.overflow = 'hidden';
  el.animate([{ height: '0px', opacity: 0 }, { height: `${h}px`, opacity: 1 }], { duration: ms, easing: EASE }).onfinish = () => { el.style.overflow = ''; };
}
function closeSoftly(el, done, ms = 180) {
  if (!el || reduceMotion()) { done?.(); return; }
  el.style.overflow = 'hidden';
  const a = el.animate([{ height: `${el.offsetHeight}px`, opacity: 1 }, { height: '0px', opacity: 0 }], { duration: ms, easing: EASE, fill: 'forwards' });
  a.onfinish = () => { el.style.overflow = ''; done?.(); a.cancel(); };
}
function refollow() {
  const t = state.live?.trip;
  if (!t || !content.querySelector('.live')) return;
  map.invalidateSize();
  followCamera(t, liveStatus(t, state.fix, new Date(), { missed: state.live.missedFor === t }));
}


// ---------- The transport map (F-019) ----------
// Thunderforest Transport: lines and stops drawn from OpenStreetMap, light or dark. Its key
// comes from the Worker (not kept in the repository) and is in every tile address, as
// Thunderforest intends; their terms forbid serving the tiles through a proxy.
let mapStyle = getMapStyle();
let tfTiles = null;
let tfKey = null;
let tfFailed = false; // tiles would not load (key, quota): the usual map until chosen again
let mapNote = '';
// F-066: three maps: OpenStreetMap ("Vanlig"), Thunderforest Mobile Atlas ("Lugn", fewer
// details, darkened in the browser in dark mode like OpenStreetMap) and Thunderforest
// Transport ("Kollektivtrafik", its own dark style). Same Thunderforest key and terms.
const MAP_NAMES = { osm: 'Vanlig karta', calm: 'Lugn karta', transport: 'Kollektivtrafikkarta' };
let tfStyle = null;
async function applyMapStyle() {
  const want = mapStyle === 'transport' || mapStyle === 'calm';
  if (want && !tfKey) {
    try {
      const res = await fetch(`${WORKER_URL}/mapkey`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      const body = res.ok ? await res.json() : null;
      if (typeof body?.thunderforest === 'string') tfKey = body.thunderforest;
    } catch { /* below */ }
    if (!tfKey) {
      mapNote = `${MAP_NAMES[mapStyle]} gick inte att hämta just nu. Vanlig karta visas.`;
      if (content.querySelector('.choices')) renderSettings();
    }
  }
  // The choice may have changed while the key was on its way: read it again.
  const useTf = (mapStyle === 'transport' || mapStyle === 'calm') && !!tfKey && !tfFailed;
  const dark = isDark();
  const style = mapStyle === 'transport' ? (dark ? 'transport-dark' : 'transport') : 'mobile-atlas';
  if (useTf && (!tfTiles || tfStyle !== style)) {
    if (tfTiles) map.removeLayer(tfTiles);
    tfStyle = style;
    tfTiles = L.tileLayer(`https://tile.thunderforest.com/${style}/{z}/{x}/{y}{r}.png?apikey={k}`, {
      k: tfKey, maxZoom: 19,
      attribution: 'Karta &copy; <a href="https://www.thunderforest.com/">Thunderforest</a>, data &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    });
    let loaded = 0;
    let failed = 0;
    tfTiles.on('tileload', () => { loaded++; }).on('tileerror', () => {
      if (++failed < 4 || loaded || tfFailed) return;
      tfFailed = true;
      mapNote = `${MAP_NAMES[mapStyle]} gick inte att visa just nu. Vanlig karta visas.`;
      applyMapStyle();
      if (content.querySelector('.choices')) renderSettings();
    });
  }
  if (useTf) {
    mapNote = '';
    if (!map.hasLayer(tfTiles)) tfTiles.addTo(map);
    if (map.hasLayer(osmTiles)) map.removeLayer(osmTiles);
  } else {
    if (!map.hasLayer(osmTiles)) osmTiles.addTo(map);
    if (tfTiles && map.hasLayer(tfTiles)) map.removeLayer(tfTiles);
  }
  // Only the transport map has its own dark style; the others are darkened in the browser.
  document.documentElement.classList.toggle('map-tf', useTf && mapStyle === 'transport');
  renderMapMenu();
}
if (mapStyle !== 'osm') applyMapStyle();

// The map button (F-066): the three maps one tap away.
const mapBtn = $('#map-style');
const mapMenu = $('#map-menu');
function renderMapMenu() {
  mapMenu.innerHTML = Object.entries(MAP_NAMES).map(([k, name]) => `<button type="button" role="menuitemradio" aria-checked="${mapStyle === k}" data-map-style="${k}">${esc(name)}</button>`).join('');
}
function closeMapMenu() { mapMenu.hidden = true; mapBtn.setAttribute('aria-expanded', 'false'); }
mapBtn.addEventListener('click', () => {
  renderMapMenu();
  mapMenu.hidden = !mapMenu.hidden;
  mapBtn.setAttribute('aria-expanded', String(!mapMenu.hidden));
  if (!mapMenu.hidden) mapMenu.querySelector('[aria-checked="true"]')?.focus();
});
mapMenu.addEventListener('click', (e) => {
  const b = e.target.closest('[data-map-style]');
  if (!b) return;
  mapStyle = b.dataset.mapStyle;
  setMapStyle(mapStyle);
  mapNote = '';
  tfFailed = false;
  applyMapStyle().then(() => {
    if (mapNote) announce(mapNote, { force: true });
    if (content.querySelector('.choices')) renderSettings();
  });
  closeMapMenu();
  mapBtn.focus();
});
document.addEventListener('pointerdown', (e) => {
  if (mapMenu.hidden || mapMenu.contains(e.target) || mapBtn.contains(e.target)) return;
  closeMapMenu();
  lastGestureAt = Date.now(); // this tap only closes the menu: no destination from it
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !mapMenu.hidden) { closeMapMenu(); mapBtn.focus(); } });
mapMenu.addEventListener('focusout', (e) => { if (!mapMenu.contains(e.relatedTarget) && e.relatedTarget !== mapBtn) closeMapMenu(); });
mapMenu.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const items = [...mapMenu.querySelectorAll('button')];
  const k = items.indexOf(document.activeElement);
  items[(k + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
});

// ---------- Buses live (F-020) ----------
// Beside a trip's details or live view, from 30 min before a UL ride until it ends: the
// buses of that line in its direction near the ride, from Trafiklab's live positions via the
// Worker (/vehicles, held 30 s there). A bus is found by its trip id in data/transit/<op>/trips/.
const VEHICLES_EVERY_MS = 30000;
const VEHICLES_BEFORE_MS = 30 * 60000;
const VEHICLES_GRACE_MS = 10 * 60000; // a late bus: still shown a while after the planned arrival
let vehiclesData = null;  // { at, body: { time, vehicles } }
let vehiclesPause = 0;    // after an error: not before this time
let vehiclesBusy = false;
let vehiclesAgain = false;
const tripIdsCache = new Map();
function loadTripIds(op, file) {
  const key = `${op}/${file}`;
  if (!tripIdsCache.has(key)) {
    tripIdsCache.set(key, fetch(new URL(`data/transit/${op}/trips/${file}.json`, document.baseURI))
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => (j ? readTripIds(j) : null))
      .catch(() => { tripIdsCache.delete(key); return null; }));
  }
  return tripIdsCache.get(key);
}

const shownTrip = () => (state.trips && state.selected != null && content.querySelector('.it, .steps, .live') ? state.trips[state.selected] : null);
const rideOp = (p) => String(p.vehicle?.operator || '').toLowerCase();

// The rides that can show buses: line, direction and the line's trip ids known.
async function vehicleRides(trip, now) {
  const rides = (trip?.parts || []).filter((p) => p.type === 'ride' && p.vehicle?.line && OPERATORS.includes(rideOp(p))
    && p.end > now - VEHICLES_GRACE_MS && p.start - now < VEHICLES_BEFORE_MS);
  if (!rides.length) return [];
  const data = await loadTransit();
  const out = [];
  for (const p of rides) {
    const l = data?.lines.find((x) => x.op === rideOp(p) && x.name === p.vehicle.line);
    if (!l?.file) continue;
    const [shapes, ids] = await Promise.all([loadShape(l.op, l.file), loadTripIds(l.op, l.file)]);
    const stops = p.stops?.length >= 2 ? p.stops : [p.from, p.to];
    const m = shapes && ids ? rideMatch(shapes, stops) : null;
    if (m && ids[m.dir].size) out.push({ p, stops, ids: ids[m.dir] });
  }
  return out;
}

async function updateVehicles() {
  const trip = shownTrip();
  const now = Date.now();
  if (!trip || document.visibilityState !== 'visible' || now < vehiclesPause) {
    vehiclesLayer.clearLayers();
    return;
  }
  // F-095: nothing fetched or drawn while the panel covers the map (the live view opens so);
  // the map's own size says so, and it is asked again as soon as the map shows.
  if (map.getSize().y < 120) return;
  if (vehiclesBusy) { vehiclesAgain = true; return; }
  vehiclesBusy = true;
  try {
    // Only ask for positions when a bus could be found and drawn (Trafiklab's quota).
    const rides = await vehicleRides(trip, now);
    if (!rides.length) { vehiclesLayer.clearLayers(); return; }
    if (!vehiclesData || now - vehiclesData.at > VEHICLES_EVERY_MS - 2000) {
      const res = await fetch(`${WORKER_URL}/vehicles?op=ul`, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
      const body = res.ok ? await res.json().catch(() => null) : null;
      if (!body || !Array.isArray(body.vehicles)) {
        // Not set up yet (no key) or Trafiklab down: try again later, quietly.
        vehiclesPause = now + (res.status === 500 ? 600000 : 60000);
        vehiclesLayer.clearLayers();
        return;
      }
      vehiclesData = { at: now, body };
    }
    const marks = [];
    for (const r of rides) {
      for (const b of busesFor(vehiclesData.body.vehicles, r.ids, r.stops, vehiclesData.body.time)) marks.push({ ...b, v: r.p.vehicle });
    }
    vehiclesLayer.clearLayers();
    if (shownTrip() !== trip) { vehiclesAgain = true; return; }
    for (const b of marks) {
      const arrow = b.bearing == null ? '' : `<span class="bus-arrow" style="transform:rotate(${Math.round(b.bearing)}deg)" aria-hidden="true"></span>`;
      L.marker([b.lat, b.lon], {
        icon: L.divIcon({ className: 'map-tag-anchor bus-live', iconSize: [0, 0],
          html: `${arrow}<span class="map-tag" style="background:${esc(b.v.bg)};color:${esc(b.v.text)}">${icon(b.v.kind)}${esc(b.v.line)}<span class="live-dot" aria-hidden="true"></span></span>` }),
        title: `${b.v.label}, live`, alt: `${b.v.label}, live`, keyboard: false, interactive: false, zIndexOffset: 500,
      }).addTo(vehiclesLayer);
    }
  } catch {
    vehiclesPause = Date.now() + 60000;
    vehiclesLayer.clearLayers();
  } finally {
    vehiclesBusy = false;
    // The view changed while this ran: once more for what is shown now.
    if (vehiclesAgain) { vehiclesAgain = false; setTimeout(updateVehicles, 0); }
  }
}
setInterval(updateVehicles, VEHICLES_EVERY_MS);

// ---------- Stops on the map (F-025) ----------
// Stations from data/transit/ (Trafiklab GTFS, rebuilt weekly). Zoomed out they group into
// numbered circles; a tap zooms in. Zoomed in each stop shows; a tap opens its departures.
// The line filter shows only the stops of chosen lines, and does so from further out.
const OPERATORS = ['ul'];
const linesBtn = $('#lines');
let transit = null;
let transitPromise = null;
let transitError = false;
let stopChoice = getStopChoice();

function loadTransit() {
  if (!transitPromise) {
    const base = document.baseURI;
    transitPromise = Promise.all(OPERATORS.map(async (op) => {
      const [st, ln] = await Promise.all(['stations', 'lines'].map((f) => fetch(new URL(`data/transit/${op}/${f}.json`, base)).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })));
      const t = readTransit(st, ln);
      return { ...t, lines: t.lines.map((l) => ({ ...l, op })) };
    })).then((parts) => {
      // Several operators: one list of lines, station line indexes shifted to match.
      const lines = [];
      const stations = [];
      for (const p of parts) {
        const off = lines.length;
        lines.push(...p.lines);
        stations.push(...p.stations.map((x) => ({ ...x, lines: x.lines.map((i) => i + off) })));
      }
      transit = { lines, stations };
      transitError = false;
      // A saved line that is no longer in the data would otherwise filter nothing out.
      const known = new Set(lines.map((l) => l.name));
      if (stopChoice.lines.some((n) => !known.has(n))) {
        stopChoice.lines = stopChoice.lines.filter((n) => known.has(n));
        setStopChoice(stopChoice);
      }
      return transit;
    }).catch(() => { transitPromise = null; transitError = true; return null; });
  }
  return transitPromise;
}

// A line's route (F-032, F-018), fetched once.
const shapeCache = new Map();
function loadShape(op, file) {
  const key = `${op}/${file}`;
  if (!shapeCache.has(key)) {
    shapeCache.set(key, fetch(new URL(`data/transit/${op}/shapes/${file}.json`, document.baseURI))
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => (j ? decodeShapes(j) : null))
      .catch(() => { shapeCache.delete(key); return null; }));
  }
  return shapeCache.get(key);
}

// The chosen lines' routes under the stops (F-032). At most MAX_LINES_DRAWN one by one, so a long
// choice does not fetch every route.
const MAX_LINES_DRAWN = 15;
let linesToken = 0;
// A whole group's routes in one file (F-045): [{ line, shapes }].
const groupCache = new Map();
function loadGroup(op, g) {
  const key = `${op}/${g}`;
  if (!groupCache.has(key)) {
    groupCache.set(key, fetch(new URL(`data/transit/${op}/groups/${g}.json`, document.baseURI))
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => (Array.isArray(j?.l) ? j.l.map((x) => ({ line: String(x?.line ?? ''), shapes: decodeShapes(x) })) : null))
      .catch(() => null)
      .then((list) => { if (!list) groupCache.delete(key); return list; })); // try again next time
  }
  return groupCache.get(key);
}

// Lines in a group of the data, by operator and group.
const groupLines = (data, op, g) => data.lines.filter((l) => l.op === op && l.group === g);
const groupChosen = (data, op, g) => {
  const ls = groupLines(data, op, g);
  return ls.length > 0 && ls.every((l) => stopChoice.lines.includes(l.name));
};

// Many lines (a whole group) draw faster on one canvas than as separate shapes.
// B-031: the chosen lines in a map layer of their own under the trip (vector layers sit at
// 400), so a trip's walks and rides are always on top.
map.createPane('lines').style.zIndex = 380;
const linesRenderer = L.canvas({ padding: 0.3, pane: 'lines' });
async function drawLines() {
  const token = ++linesToken;
  if (!stopChoice.show || !stopChoice.lines.length) { linesLayer.clearLayers(); return; }
  const data = await loadTransit();
  if (!data || token !== linesToken) return;
  // Where many lines of a group are chosen, all come from the group file (one download);
  // other chosen lines one by one, at most MAX_LINES_DRAWN. A group file that fails: one by one.
  const chosenNames = new Set(stopChoice.lines);
  const handled = new Set();
  const fromGroups = [];
  for (const op of OPERATORS) {
    for (const g of GROUPS) {
      const ls = groupLines(data, op, g).filter((l) => chosenNames.has(l.name));
      if (ls.length <= MAX_LINES_DRAWN) continue;
      const list = await loadGroup(op, g);
      if (!list) continue;
      for (const x of list) {
        const l = ls.find((y) => y.name === x.line);
        if (l) { handled.add(l); fromGroups.push({ l, shapes: x.shapes }); }
      }
    }
  }
  if (token !== linesToken) return;
  const single = data.lines.filter((l) => l.file && !handled.has(l) && chosenNames.has(l.name)).slice(0, MAX_LINES_DRAWN);
  const singles = await Promise.all(single.map(async (l) => ({ l, shapes: await loadShape(l.op, l.file) })));
  // Regional lines first, so the city lines (lower numbers) lie on top in town.
  const num = (x) => parseInt(x.l.name, 10) || 9999;
  const drawn = [...fromGroups, ...singles].filter((x) => x.shapes).sort((x, y) => num(y) - num(x));
  if (token !== linesToken) return;
  linesLayer.clearLayers();
  const many = drawn.length > 40;
  const casing = { color: isDark() ? '#ffffff' : DARK, weight: many ? 5 : 7, opacity: isDark() ? 0.5 : 0.45, interactive: false, renderer: linesRenderer };
  // Casings first, so no line's casing covers another line.
  for (const x of drawn) for (const sh of x.shapes) L.polyline(sh.pts.map((p) => [p.lat, p.lon]), casing).addTo(linesLayer);
  for (const x of drawn) {
    const color = lineVehicle(x.l).color;
    for (const sh of x.shapes) {
      L.polyline(sh.pts.map((p) => [p.lat, p.lon]), { color, weight: many ? 3 : 4, opacity: 0.9, lineCap: 'round', interactive: false, renderer: linesRenderer }).addTo(linesLayer);
    }
  }
}

const chosenIndexes = () => new Set(transit ? transit.lines.map((l, i) => (stopChoice.lines.includes(l.name) ? i : -1)).filter((i) => i >= 0) : []);

function lineVehicle(l) {
  const color = vehicleColor({ kind: l.kind, operator: 'UL', line: l.name });
  const { bg, text } = labelColors(color);
  const mode = { bus: 'Buss', train: 'Tåg', tram: 'Spårvagn', metro: 'Tunnelbana', boat: 'Båt', taxi: 'Anropsstyrd' }[l.kind] || 'Linje';
  return { kind: l.kind, mode, line: l.name, label: `${mode} ${l.name}`, color, bg, text };
}

// A small dot in a finger-sized tap area (B-007).
const stopIcon = L.divIcon({ className: 'stop-pin', iconSize: [44, 44], iconAnchor: [22, 22], html: '<span></span>' });

// ---------- Lines at the stops (F-078) ----------
// Tidy by zoom level: at 16 a ring around each dot in the colours of the kinds of lines
// that stop there (green city, yellow regional, train); from 17 a small label with up to
// three line numbers on the side with room. A label that would cover another label or a
// stop is left out (busy stops and those nearest the middle first): never a map full of text.
let stopLines = getStopLines();
const LABEL_FROM_ZOOM = 17;
const MAX_LABEL_LINES = 3;
const byNumber = (a, b) => (parseInt(a.name, 10) || 9999) - (parseInt(b.name, 10) || 9999) || a.name.localeCompare(b.name, 'sv');
function stationLines(st, chosen) {
  return st.lines.filter((i) => !chosen || chosen.has(i)).map((i) => transit.lines[i]).filter(Boolean).sort(byNumber);
}
const labelText = (ls) => ls.slice(0, MAX_LABEL_LINES).map((l) => l.name).join(' · ') + (ls.length > MAX_LABEL_LINES ? ` +${ls.length - MAX_LABEL_LINES}` : '');
// Which stops get a label, and on which side: Map(station → 'r' | 'l').
function stopLabels(stations, z, chosen) {
  const out = new Map();
  if (z < LABEL_FROM_ZOOM || !stations.length) return out;
  const mid = map.latLngToContainerPoint(map.getCenter());
  const at = stations.map((st) => ({ st, p: map.latLngToContainerPoint([st.lat, st.lon]), ls: stationLines(st, chosen) })).filter((x) => x.ls.length);
  const dots = at.map((x) => ({ x1: x.p.x - 9, y1: x.p.y - 9, x2: x.p.x + 9, y2: x.p.y + 9, st: x.st }));
  const placed = [];
  const size = map.getSize();
  const hit = (r) => r.x1 < 4 || r.x2 > size.x - 4 || placed.some((q) => r.x1 < q.x2 && r.x2 > q.x1 && r.y1 < q.y2 && r.y2 > q.y1)
    || dots.some((d) => r.x1 < d.x2 && r.x2 > d.x1 && r.y1 < d.y2 && r.y2 > d.y1);
  at.sort((a, b) => b.ls.length - a.ls.length || a.p.distanceTo(mid) - b.p.distanceTo(mid));
  for (const x of at.slice(0, 200)) {
    const w = labelText(x.ls).length * 7 + 14;
    const sides = [['r', { x1: x.p.x + 12, x2: x.p.x + 12 + w }], ['l', { x1: x.p.x - 12 - w, x2: x.p.x - 12 }]];
    for (const [side, h] of sides) {
      const r = { ...h, y1: x.p.y - 11, y2: x.p.y + 11 };
      if (!hit(r)) { placed.push(r); out.set(x.st, side); break; }
    }
    if (placed.length >= 60) break;
  }
  return out;
}
const GROUP_ORDER = ['city', 'regional', 'rail'];
function stopIconFor(st, chosen, side) {
  const ls = stationLines(st, chosen);
  const colors = [...new Set(GROUP_ORDER.flatMap((g) => ls.filter((l) => l.group === g).slice(0, 1).map((l) => lineVehicle(l).color)))];
  const ring = colors.length ? `background:conic-gradient(${colors.map((c, i) => `${c} ${(i / colors.length) * 360}deg ${((i + 1) / colors.length) * 360}deg`).join(',')})` : '';
  const label = side ? `<b class="stop-lines stop-lines--${side}">${esc(labelText(ls))}</b>` : '';
  return L.divIcon({ className: 'stop-pin stop-pin--lines', iconSize: [44, 44], iconAnchor: [22, 22],
    html: `<i class="stop-ring" style="${ring}"><span></span></i>${label}` });
}
const STOP_TAP_PX = 30;
let stopsShown = []; // single stops on the map now
function openStopFromMap(st) {
  if (!formOpen()) openBoard({ id: '', lat: st.lat, lon: st.lon, name: st.name }, 'map');
}
function stopNear(pt) {
  let best = null;
  for (const st of stopsShown) {
    const d = map.latLngToContainerPoint([st.lat, st.lon]).distanceTo(pt);
    if (d <= STOP_TAP_PX && (!best || d < best.d)) best = { st, d };
  }
  return best?.st || null;
}

// Q44: fewer dots at the start: all stops show from this zoom (chosen lines from 10).
const STOPS_FROM_ZOOM = 15; // F-079 (Q57): small plain dots from 15, rings from 16, labels from 17
const RING_FROM_ZOOM = 16;
const stopIconSmall = L.divIcon({ className: 'stop-pin stop-pin--small', iconSize: [44, 44], iconAnchor: [22, 22], html: '<span></span>' });
function drawStops() {
  stopsLayer.clearLayers();
  stopsShown = [];
  const filtered = stopChoice.lines.length > 0;
  linesBtn.classList.toggle('fab--on', filtered || !stopChoice.show);
  const count = linesBtn.querySelector('.fab-count');
  count.hidden = !filtered;
  count.textContent = filtered ? String(stopChoice.lines.length) : '';
  linesBtn.setAttribute('aria-label', !stopChoice.show ? 'Hållplatser på kartan: dolda'
    : filtered ? `Hållplatser på kartan: ${stopChoice.lines.length} ${stopChoice.lines.length === 1 ? 'linje' : 'linjer'} vald` : 'Hållplatser på kartan');
  if (!stopChoice.show || !transit) return;
  const z = map.getZoom();
  if (z < (filtered ? 10 : STOPS_FROM_ZOOM)) return;
  const view = map.getBounds().pad(0.15);
  const shown = filterStations(transit.stations, chosenIndexes()).filter((x) => view.contains([x.lat, x.lon]));
  const cell = z >= 16 ? 0 : z >= 15 ? 16 : 48; // at 15 only stops nearly on top of each other merge
  const groups = cell ? cluster(shown, (x) => map.latLngToLayerPoint([x.lat, x.lon]), cell) : shown.map((x) => ({ items: [x] }));
  const chosenSet = filtered ? new Set(chosenIndexes()) : null;
  const labels = stopLines ? stopLabels(groups.filter((g) => g.items.length === 1).map((g) => g.items[0]), z, chosenSet) : new Map();
  for (const g of groups.slice(0, 600)) {
    if (g.items.length === 1) {
      const st = g.items[0];
      stopsShown.push(st);
      // Not tab stops (hundreds of them would come before the panel); keyboard users reach
      // a stop's departures through the search.
      const icon = z < RING_FROM_ZOOM ? stopIconSmall : stopLines ? stopIconFor(st, chosenSet, labels.get(st)) : stopIcon;
      L.marker([st.lat, st.lon], { icon, title: st.name, alt: st.name, riseOnHover: true, keyboard: false })
        .on('click', (e) => {
          // The same wait as a map tap (a double tap zooms), and the nearest dot: tap areas overlap.
          clearTimeout(tapTimer);
          if (Date.now() - lastGestureAt < 400) return;
          const near = stopNear(map.mouseEventToContainerPoint(e.originalEvent)) || st;
          tapTimer = setTimeout(() => openStopFromMap(near), TAP_WAIT_MS);
        })
        .addTo(stopsLayer);
    } else {
      const ll = g.items.reduce((a, x) => [a[0] + x.lat / g.items.length, a[1] + x.lon / g.items.length], [0, 0]);
      const size = g.items.length < 10 ? 26 : g.items.length < 100 ? 32 : 38;
      L.marker(ll, {
        icon: L.divIcon({ className: 'stop-cluster', iconSize: [size, size], iconAnchor: [size / 2, size / 2], html: `<span>${g.items.length}</span>` }),
        title: `${g.items.length} hållplatser`, alt: `${g.items.length} hållplatser`, keyboard: false,
      }).on('click', () => map.flyTo(ll, Math.min(z + 2, 16))).addTo(stopsLayer);
    }
  }
}

let stopsTimer = null;
function refreshStops() {
  clearTimeout(stopsTimer);
  stopsTimer = setTimeout(() => {
    const z = map.getZoom();
    if (!stopChoice.show || z < (stopChoice.lines.length ? 10 : STOPS_FROM_ZOOM)) return drawStops();
    loadTransit().then(drawStops);
  }, 120);
}
map.on('moveend zoomend', refreshStops);
drawStops(); // the button's state from the saved choice
if (stopChoice.lines.length) loadTransit().then(() => { drawStops(); drawLines(); });

// A form being filled in (saving a trip, choosing a time) is not thrown away by the map.
const formOpen = () => !!content.querySelector('form.tripform, form.timeform');

linesBtn.addEventListener('click', () => {
  if (formOpen()) return;
  renderLines();
  loadTransit().then(() => { if (content.querySelector('.lines-view')) renderLines(); });
});

// Quick choices (F-045), named after the buses' colours in Uppsala län.
const GROUP_CHOICES = [['city', 'Gröna stadsbussar'], ['regional', 'Gula regionbussar'], ['rail', 'Tåg']];
const groupDot = (g) => {
  const l = transit?.lines.find((x) => x.group === g);
  return l ? `<span class="group-dot" style="background:${esc(lineVehicle(l).color)}" aria-hidden="true"></span>` : '';
};

function renderLines() {
  const chosen = new Set(stopChoice.lines);
  const body = !transit && transitError ? '<p class="trip-meta">Kunde inte hämta hållplatserna just nu.</p><div class="actions"><button class="btn btn--primary" type="button" data-action="lines-retry">Försök igen</button></div>'
    : !transit ? '<div class="status"><span class="spinner" aria-hidden="true"></span><p>Hämtar linjer…</p></div>'
    : `<div class="chips chips--groups" role="group" aria-label="Snabbval">
        ${GROUP_CHOICES.filter(([g]) => groupLines(transit, 'ul', g).length).map(([g, label]) => `<button class="chip" type="button" data-line-group="${g}" aria-pressed="${groupChosen(transit, 'ul', g)}">${groupDot(g)}${esc(label)}</button>`).join('')}
        <button class="chip" type="button" data-lines-all aria-disabled="${chosen.size === 0}">Rensa val</button>
      </div>
      <div class="chips chips--lines" role="group" aria-label="Linjer">
        ${transit.lines.map((l) => `<button class="chip" type="button" data-line-name="${esc(l.name)}" aria-pressed="${chosen.has(l.name)}">${badge(lineVehicle(l))}</button>`).join('')}
      </div>`;
  show(`<div class="lines-view">
      <div class="head">${backTo()}<h2>Hållplatser på kartan</h2></div>
      <label class="choice"><input type="checkbox" name="show-stops"${stopChoice.show ? ' checked' : ''}> Visa hållplatser</label>
      <label class="choice"><input type="checkbox" name="stop-lines"${stopLines ? ' checked' : ''}${stopChoice.show ? '' : ' disabled'}> Visa linjer vid hållplatser</label>
      <p class="trip-meta">Välj linjer, eller en hel grupp, för att se var de går och bara deras hållplatser. Tryck på en hållplats för avgångarna. Uppsala län för närvarande.</p>
      ${body}
    </div>`, { keep: !!content.querySelector('.lines-view') });
}

function saveStopChoice() {
  setStopChoice(stopChoice);
  refreshStops();
  drawLines();
}

// ---------- Going back from a side view ----------
// Settings, saved trips and forms open over what was shown; "back" restores it.
function restore() {
  if (state.trips && state.selected != null) return renderDetail(state.selected); // live when it is the running trip (F-074)
  if (state.trips) return renderList();
  if (state.results) return renderResults();
  content.hidden = true;
  content.innerHTML = '';
  hint.hidden = false;
  setSheet('peek');
  renderHome();
  disarmBack();
}
const backTo = (label = 'Tillbaka') => `<button class="icon-btn" type="button" data-action="restore" aria-label="${esc(label)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;

// ---------- Settings (F-026) ----------
const THEMES = [['auto', 'Samma som telefonen'], ['light', 'Ljust'], ['dark', 'Mörkt']];
function renderSettings() {
  show(`<div class="head">${backTo()}<h2>Inställningar</h2></div>
    <fieldset class="choices"><legend>Utseende</legend>
      ${THEMES.map(([v, t]) => `<label class="choice"><input type="radio" name="theme" value="${v}"${themeChoice === v ? ' checked' : ''}> ${esc(t)}</label>`).join('')}
    </fieldset>
    <fieldset class="choices"><legend>Karta</legend>
      <label class="choice"><input type="radio" name="mapstyle" value="osm"${mapStyle === 'osm' ? ' checked' : ''}> Vanlig karta</label>
      <label class="choice"><input type="radio" name="mapstyle" value="calm"${mapStyle === 'calm' ? ' checked' : ''}> Lugn karta</label>
      <label class="choice"><input type="radio" name="mapstyle" value="transport"${mapStyle === 'transport' ? ' checked' : ''}> Kollektivtrafikkarta</label>
    </fieldset>
    <p class="trip-meta">Den lugna kartan har färre detaljer. Kollektivtrafikkartan visar linjer och hållplatser. Båda kommer från Thunderforest, som då ser din IP-adress. Kartan går också att byta med kartknappen.</p>
    ${mapNote ? `<p class="trip-meta" role="status">${esc(mapNote)}</p>` : ''}
    <fieldset class="choices"><legend>Under resan</legend>
      <label class="choice"><input type="checkbox" name="alert-default"${getAlertOn() ? ' checked' : ''}> Säg till när det är dags att gå av</label>
    </fieldset>
    <p class="trip-meta">En signal, vibration och en uppläst rad en hållplats innan. Skärmen hålls tänd medan larmet är på. Fungerar när Vilse är öppen.</p>
    <div class="actions"><button class="btn" type="button" data-action="alert-test">Prova larmet</button></div>
    ${alertTestResult ? `<p class="trip-meta" role="status">${esc(alertTestResult)}</p>` : ''}
    <fieldset class="choices"><legend>Batteri</legend>
      <label class="choice"><input type="checkbox" name="battery-saver"${batterySaver ? ' checked' : ''}> Spara batteri</label>
    </fieldset>
    <p class="trip-meta">GPS:en vilar mellan resorna och när Vilse inte syns. Den vaknar när du söker, startar en resa eller trycker på Hitta mig. Din prick är blekare medan den vilar.</p>
    <fieldset class="choices"><legend>Resorna</legend>
      <label class="choice"><input type="checkbox" name="show-times"${showTimes ? ' checked' : ''}> Visa tider under tidslinjen</label>
    </fieldset>
    <fieldset class="choices"><legend>Startsidan</legend>
      <label class="choice"><input type="checkbox" name="near-on"${getNearOn() ? ' checked' : ''}> Visa avgångar nära dig</label>
    </fieldset>
    <p class="trip-meta">Avgångarna hämtas från de närmaste hållplatserna när Vilse öppnas. Bara hållplatsens läge skickas, inte din exakta position.</p>
    ${getRecent().length || getLastSearch() || getMapView() ? '<div class="actions"><button class="btn" type="button" data-action="clear-recent">Rensa senaste resmål</button></div>' : ''}
    <div class="actions"><button class="btn" type="button" data-action="tips-again">Visa tipsen igen</button></div>
    <p class="trip-meta">Valen, dina sparade resor, senaste resmål, var kartan senast visades och den senaste sökningen (för att kunna läsas utan nät) finns bara i den här telefonen. "Rensa senaste resmål" tar också bort var kartan visades.</p>`, { keep: !!content.querySelector('.choices') });
}
let alertTestResult = '';

darkScheme.addEventListener('change', () => {
  applyTheme();
  drawLines();
  if (mapStyle === 'transport') applyMapStyle();
  if (state.trips && state.selected != null && content.querySelector('.it')) renderDetail(state.selected);
  else if (state.live && content.querySelector('.live')) renderLive();
});

// ---------- Peek at a search result on the map (F-030) ----------
let peekMarker = null;
const peekIcon = L.divIcon({
  className: 'peek-pin',
  iconSize: [28, 36],
  iconAnchor: [14, 34],
  html: '<svg viewBox="0 0 28 36" aria-hidden="true"><path d="M14 1C6.8 1 1 6.7 1 13.9 1 23.5 14 35 14 35s13-11.5 13-21.1C27 6.7 21.2 1 14 1z" fill="#fff" stroke="#1b1f24" stroke-width="2"/><circle cx="14" cy="13.5" r="4.5" fill="#1b1f24"/></svg>',
});
function peek(r) {
  if (!peekMarker) peekMarker = L.marker([r.lat, r.lon], { icon: peekIcon, keyboard: false, interactive: false }).addTo(map);
  else peekMarker.setLatLng([r.lat, r.lon]);
  map.invalidateSize({ pan: false });
  map.setView([r.lat, r.lon], Math.max(map.getZoom(), 16));
}
function clearPeek() {
  if (peekMarker) { peekMarker.remove(); peekMarker = null; }
}

// ---------- Search by name (F-010) ----------
const KIND_TEXT = { stop: 'Hållplats', address: 'Adress', place: 'Plats', coords: 'Koordinater' };
let lastNameSearch = '';
async function searchName(q) {
  endLive();
  const query = q.trim();
  lastNameSearch = query;
  clearPeek();
  // Coordinates are read here, without asking ResRobot (F-031).
  const pos = parseCoords(query);
  if (pos) {
    state.request++;
    state.trips = null;
    state.selected = null;
    clearRoute();
    state.results = { query, list: sortNear([{ name: formatDDM(pos), lat: pos.lat, lon: pos.lon, kind: 'coords' }]) };
    return renderResults();
  }
  if (query.length < 2) return renderMessage({ title: 'Skriv minst två tecken', text: 'Skriv namnet på en hållplats, en adress eller en plats.', retry: false });
  if (!WORKER_URL) return renderMessage({ error: true, title: 'Reseplaneraren är inte uppkopplad än', text: 'Sökningen behöver kopplingen till Trafiklab.', retry: false });
  const id = ++state.request;
  state.trips = null;
  state.selected = null;
  clearRoute();
  const cached = suggestCache.get(query.toLowerCase());
  if (cached) { state.results = { query, list: sortNear(cached) }; return renderResults(); }
  show(`<div class="status"><span class="spinner" aria-hidden="true"></span><p>Söker ${esc(query)}…</p></div>`);
  const url = new URL('/search', WORKER_URL);
  url.searchParams.set('q', query);
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
    const body = await res.json().catch(() => null);
    if (id !== state.request) return;
    if (!res.ok || !body || !Array.isArray(body.results)) {
      const code = body?.errorCode || body?.error || `HTTP ${res.status}`;
      if (/^(SVC_NO_RESULT|SVC_LOC|H89\d)/.test(code)) state.results = { query, list: [] };
      else throw Object.assign(new Error(code), { type: /not_configured|API_AUTH/.test(code) ? 'setup' : 'server', code });
    } else {
      suggestCache.set(query.toLowerCase(), body.results);
      state.results = { query, list: sortNear(body.results) };
    }
    renderResults();
  } catch (err) {
    if (id !== state.request) return;
    renderError(err);
  }
}

// Places within 50 km first (in ResRobot's order), then the rest: "Stora torget" means the nearby one.
function sortNear(list) {
  if (!state.fix) return list;
  const here = { lat: state.fix.lat, lon: state.fix.lon };
  const withD = list.map((r) => ({ ...r, d: distanceMeters(here, r) }));
  return [...withD.filter((r) => r.d <= 50000), ...withD.filter((r) => r.d > 50000)];
}

function renderResults() {
  const { query, list } = state.results;
  const items = list.map((r, i) => `<li class="saved-item"><button class="result" type="button" data-result="${i}">
      <span class="result-name">${esc(r.name)}</span>
      <span class="trip-meta">${esc(KIND_TEXT[r.kind] || 'Plats')}${r.d != null ? ` · ${esc(formatKm(r.d))}` : ''}</span>
    </button>
    ${r.id ? `<button class="icon-btn" type="button" data-board-result="${i}" aria-label="Avgångar från ${esc(r.name)}">${clockIcon.replace('btn-icon', 'btn-icon btn-icon--solo')}</button>` : ''}
    <button class="icon-btn" type="button" data-peek="${i}" aria-label="Visa ${esc(r.name)} på kartan"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4L3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z M9 4v13.5 M15 6.5V20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg></button></li>`).join('');
  show(`<div class="head"><h2>Sökresultat</h2>${closeButton()}</div>
    ${searchForm(query)}
    ${list.length ? `<ul class="results">${items}</ul>` : `<p class="trip-meta">Inget hittades för "${esc(query)}". Prova en annan stavning eller en del av namnet.</p>`}`);
}

const formatKm = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0).replace('.', ',')} km`);

function searchForm(value = '') {
  return `<form class="search" role="search">
      <label class="sr-only" for="search-input">Sök resmål</label>
      <input id="search-input" name="q" type="search" enterkeyhint="search" autocomplete="off" maxlength="80"
        placeholder="Sök plats, adress eller koordinater" value="${esc(value)}">
      <button class="btn btn--primary" type="submit">Sök</button>
    </form>`;
}

// ---------- Start view (F-047) ----------
// Under the search box: saved trips and recent places as one-tap chips, and "Nära dig":
// the next departures from the two nearest stops, fetched once each time the app opens (Q36).
const homeQuick = $('#home-quick');
const nearBox = $('#near');
// stops: [{ stop, departures, error }]; at/pos: when and where they were fetched.
const near = { loading: false, stops: [], at: 0, pos: null, failedAt: 0 };
const NEAR_STALE_MS = 10 * 60000; // fetched again when older than this (a tab lives for hours)
const NEAR_MOVED_M = 300;         // or when you have moved this far
const pinSvg = '<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="10" r="2.3" fill="currentColor"/></svg>';

// F-081 (Q59): the chips hold only saved trips; recent places are a list of their own under
// them ("Senaste", up to five), each with a × to remove just that one, and "Rensa alla".
const homeRecent = $('#home-recent');
const recentShown = () => getRecent().filter((r) => !trips.some((t) => t.dest.label === r.name)).slice(0, 5);
const shortPlace = (name) => name.replace(/\s*\([^()]*\)\s*$/, '');
const delIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
function renderHome() {
  const savedIcon = (name) => (/^hem/i.test(name) ? homeIcon : /^jobb|^arbete|^skola/i.test(name) ? workIcon : starIcon);
  const chips = [
    ...trips.slice(0, 4).map((t) => `<button class="cp quick-chip" type="button" data-saved="${esc(t.id)}">${savedIcon(t.name)}${esc(t.name)}${t.plan ? `<span class="quick-plan"> · ${esc(t.plan.rides[0].label)} ${esc(t.plan.rides[0].time)}</span>` : ''}</button>`),
    // B-012: a list for "all saved trips", the star (or house, briefcase) for each trip.
    trips.length ? `<button class="cp quick-chip" type="button" data-action="saved">${listIcon}Sparade resor</button>` : '',
  ].filter(Boolean);
  homeQuick.hidden = !chips.length;
  homeQuick.innerHTML = chips.length ? `<div class="quick-row" role="group" aria-label="Sparade resor">${chips.join('')}</div>` : '';
  const recent = recentShown();
  homeRecent.hidden = !recent.length;
  homeRecent.innerHTML = recent.length ? `<h3 class="recent-h" id="recent-h">Senaste</h3>
    <ul class="recent-list" aria-labelledby="recent-h">${recent.map((r, i) => `<li><button class="recent-go" type="button" data-recent="${i}">${historyIcon}<span>${esc(shortPlace(r.name))}</span></button><button class="icon-btn recent-del" type="button" data-recent-del="${esc(r.name)}" aria-label="Ta bort ${esc(shortPlace(r.name))} från senaste">${delIcon}</button></li>`).join('')}</ul>
    <button class="link-btn recent-clear" type="button" data-action="clear-recent-home">Rensa alla</button>` : '';
  renderNear();
}

const nearList = (now = Date.now()) => near.stops
  .map((x) => ({ ...x, future: (x.departures || []).filter((d) => d.when > now - 30000).slice(0, 2) }))
  .filter((x) => x.future.length);

function renderNear() {
  const list = nearList();
  nearBox.hidden = !list.length;
  if (!list.length) { nearBox.innerHTML = ''; return; }
  const now = Date.now();
  nearBox.innerHTML = `<div class="near-head"><h2 class="near-title">Nära dig</h2><span class="trip-meta">Realtid ${esc(hm(new Date(near.at || now)))}</span></div>${list.map((x, si) => {
    const rows = x.future.slice(0, 2).map((d) => `<li class="near-dep">${badge(boardVehicle(d))}<span class="near-dir"><span class="trip-meta">mot </span>${esc(d.direction)}</span><span class="near-in" data-when="${d.when.getTime()}">${esc(inText(d.when - now))}</span></li>`).join('');
    return `<div class="near-stop"><button class="near-name" type="button" data-near="${si}"><span class="near-stopname">${esc(cleanStopName(x.stop.name))}</span><span class="trip-meta near-dist">${icon('walk')}${esc(formatKm(x.stop.d))}<svg class="leg-sep" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span></button><ul class="near-deps">${rows}</ul></div>`;
  }).join('')}`;
}

const NEAR_MAX_ACCURACY_M = 100; // a coarse first fix would pick the wrong stops
async function loadNear() {
  const fix = state.fix;
  if (near.loading || !fix || !WORKER_URL || !getNearOn()) return;
  if (Number.isFinite(fix.accuracy) && fix.accuracy > NEAR_MAX_ACCURACY_M) return;
  const now = Date.now();
  if (now - near.failedAt < 5 * 60000) return;
  const here = { lat: fix.lat, lon: fix.lon };
  const fresh = near.at && now - near.at < NEAR_STALE_MS && near.pos && distanceMeters(near.pos, here) < NEAR_MOVED_M;
  if (fresh) return;
  near.loading = true;
  try {
    const data = await loadTransit();
    if (!data) { near.failedAt = Date.now(); return; }
    const closest = data.stations.map((st) => ({ ...st, d: distanceMeters(here, st) })).filter((st) => st.d <= 800).sort((a, b) => a.d - b.d).slice(0, 2);
    near.stops = await Promise.all(closest.map(async (stop) => {
      const url = new URL('/departures', WORKER_URL);
      url.searchParams.set('lat', stop.lat.toFixed(6));
      url.searchParams.set('lon', stop.lon.toFixed(6));
      url.searchParams.set('name', stop.name);
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
        const body = res.ok ? await res.json() : null;
        const departures = (body?.departures || []).map((d) => ({ ...d, when: toSwedishDate(d.rtDate || d.date, (d.rtTime || d.time).slice(0, 5)) })).filter((d) => d.when).sort((a, b) => a.when - b.when);
        return { stop: { ...stop, id: body?.id || '' }, departures };
      } catch {
        return { stop, departures: [], error: true };
      }
    }));
    near.at = Date.now();
    near.pos = here;
  } finally {
    near.loading = false;
  }
  renderNear();
}
// The minutes tick while the start view shows: only the minute texts change (focus stays),
// unless a departure has gone.
setInterval(() => {
  if (hint.hidden || !near.stops.length || document.visibilityState !== 'visible') return;
  const now = Date.now();
  const cells = [...nearBox.querySelectorAll('.near-in[data-when]')];
  if (cells.some((c) => Number(c.dataset.when) <= now - 30000)) return renderNear();
  for (const c of cells) c.textContent = inText(Number(c.dataset.when) - now);
}, 30000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') loadNear(); });

// ---------- Suggestions while typing (F-048) ----------
// Saved trips, recent places and coordinates at once; stops, addresses and places from the
// Worker's name search after a short pause. Enter still shows the full result list.
const SUGGEST_WAIT_MS = 450;
const SUGGEST_MIN_REMOTE = 3; // characters before the Worker is asked
let suggestAbort = null;
const suggestCache = new Map();
let suggestTimer = null;
let suggestSeq = 0;
let suggestItems = [];

function suggestBoxFor(input) {
  const form = input.closest('form.search');
  let box = form.nextElementSibling;
  if (!box?.classList.contains('suggest-box')) {
    box = document.createElement('div');
    box.className = 'suggest-box';
    form.after(box);
  }
  return box;
}

function localSuggest(q) {
  const out = [];
  const pos = parseCoords(q);
  if (pos) out.push({ kind: 'coords', name: formatDDM(pos), lat: pos.lat, lon: pos.lon });
  const low = q.toLowerCase();
  for (const t of trips) {
    if (t.name.toLowerCase().includes(low) || t.dest.label.toLowerCase().includes(low)) out.push({ kind: 'saved', id: t.id, name: t.name, sub: t.dest.label });
  }
  for (const r of getRecent()) if (r.name.toLowerCase().includes(low)) out.push({ kind: 'recent', name: r.name, lat: r.lat, lon: r.lon });
  return out.slice(0, 5);
}

// The Worker's full answer per query (also used by Enter, so it is not asked twice);
// failures are not kept. null = could not ask.
async function remoteSuggest(q) {
  if (!WORKER_URL || parseCoords(q) || q.length < SUGGEST_MIN_REMOTE) return [];
  const key = q.toLowerCase();
  if (suggestCache.has(key)) return suggestCache.get(key);
  suggestAbort?.abort();
  const ctrl = new AbortController();
  suggestAbort = ctrl;
  const url = new URL('/search', WORKER_URL);
  url.searchParams.set('q', q);
  try {
    const res = await fetch(url, { signal: AbortSignal.any ? AbortSignal.any([ctrl.signal, AbortSignal.timeout(TIMEOUT_MS)]) : ctrl.signal, cache: 'no-store' });
    const body = res.ok ? await res.json() : null;
    if (!Array.isArray(body?.results)) return null;
    suggestCache.set(key, body.results);
    return body.results;
  } catch {
    return null;
  }
}

const SUGGEST_ICON = { stop: () => icon('bus'), saved: () => starIcon, recent: () => historyIcon };
let suggestQuery = '';
// The typed part in bold, so it shows why a row matches.
function boldMatch(name, q) {
  const i = q ? name.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return esc(name);
  return `${esc(name.slice(0, i))}<b>${esc(name.slice(i, i + q.length))}</b>${esc(name.slice(i + q.length))}`;
}
function renderSuggest(box, items, pending) {
  suggestItems = items;
  if (!items.length) {
    box.innerHTML = pending ? '' : '<p class="trip-meta suggest-empty">Inga förslag. Tryck Sök för alla träffar.</p>';
    if (!pending) announce('Inga förslag', { force: true });
    return;
  }
  // F-081: recent places under their own heading "Senaste", each with a × to remove it.
  const row = (r, i) => `<li><button class="suggest-item" type="button" data-suggest="${i}">
      <span class="suggest-icon" aria-hidden="true">${(SUGGEST_ICON[r.kind] || (() => pinSvg))()}</span>
      <span class="suggest-text"><span class="result-name">${boldMatch(r.name, suggestQuery)}</span><span class="trip-meta">${esc(r.kind === 'saved' ? `Sparad · ${r.sub}` : r.kind === 'recent' ? 'Senaste' : KIND_TEXT[r.kind] || 'Plats')}${r.d != null ? ` · ${esc(formatKm(r.d))}` : ''}</span></span>
    </button>${r.kind === 'recent' ? `<button class="icon-btn recent-del" type="button" data-recent-del="${esc(r.name)}" aria-label="Ta bort ${esc(shortPlace(r.name))} från senaste">${delIcon}</button>` : ''}</li>`;
  const idx = items.map((r, i) => [r, i]);
  const own = idx.filter(([r]) => r.kind === 'coords' || r.kind === 'saved');
  const recent = idx.filter(([r]) => r.kind === 'recent');
  const other = idx.filter(([r]) => !['coords', 'saved', 'recent'].includes(r.kind));
  const list = (rows, label) => (rows.length ? `<ul class="suggest" aria-label="${label}">${rows.map(([r, i]) => row(r, i)).join('')}</ul>` : '');
  box.innerHTML = list(own, 'Förslag')
    + (recent.length ? `<p class="suggest-h" aria-hidden="true">Senaste</p>${list(recent, 'Senaste')}` : '')
    + (recent.length && other.length ? '<p class="suggest-h" aria-hidden="true">Platser</p>' : '') + list(other, recent.length ? 'Platser' : 'Förslag');
  if (!pending) announce(`${items.length} förslag`, { force: true });
}

function onSuggestInput(input) {
  if (input.id === 'home-search' && input.value.trim().length >= 2) armBack();
  clearTimeout(suggestTimer);
  const q = input.value.trim();
  const box = suggestBoxFor(input);
  const seq = ++suggestSeq;
  hint.classList.toggle('hint--typing', input.id === 'home-search' && q.length >= 2);
  if (q.length < 2) { box.innerHTML = ''; suggestItems = []; return; }
  suggestQuery = q;
  if (input.id === 'home-search' && sheet.mode !== 'full') setSheet('full'); // room for the list (F-055)
  const local = localSuggest(q);
  renderSuggest(box, local, true);
  suggestTimer = setTimeout(async () => {
    const remote = await remoteSuggest(q);
    if (seq !== suggestSeq || !box.isConnected || box.closest('[hidden]')) return; // the view has changed
    const seen = new Set(local.map((r) => r.name));
    if (remote === null && !local.length) { box.innerHTML = '<p class="trip-meta suggest-empty">Kunde inte hämta förslag just nu. Tryck Sök.</p>'; return; }
    renderSuggest(box, [...local, ...sortNear(remote || []).slice(0, 6).filter((r) => !seen.has(r.name))].slice(0, 8), false);
  }, SUGGEST_WAIT_MS);
}

function closeSuggest(input) {
  suggestSeq++;
  clearTimeout(suggestTimer);
  if (input) suggestBoxFor(input).innerHTML = '';
  if (hint.classList.contains('hint--typing') && !hint.hidden) setSheet('peek');
  hint.classList.remove('hint--typing');
}

function useSuggestion(r) {
  closeSuggest();
  clearTimeout(suggestTimer);
  if (r.kind === 'saved') { const t = trips.find((x) => x.id === r.id); return t && useSaved(t); }
  state.when = null;
  return setDest({ lat: r.lat, lon: r.lon }, r.name);
}

// ---------- Swedish clock (B-005) ----------
// Own pickers instead of the phone's: always 24 hours and Swedish dates, whatever the
// phone's language. Values: date 'YYYY-MM-DD', time from the fields hour and minute.
const pad = (n) => String(n).padStart(2, '0');

function timePicker(value, label = 'Tid') {
  const [h, m] = (TIME_RE.test(value || '') ? value : '07:30').split(':').map(Number);
  const opts = (n, sel) => Array.from({ length: n }, (_, i) => `<option value="${pad(i)}"${i === sel ? ' selected' : ''}>${pad(i)}</option>`).join('');
  return `<fieldset class="clock"><legend>${esc(label)}</legend>
      <select name="hour" aria-label="Timme">${opts(24, h)}</select><span aria-hidden="true">:</span>
      <select name="minute" aria-label="Minut">${opts(60, m)}</select>
    </fieldset>`;
}

function datePicker(value, cls = '', hidden = false) {
  const choices = dateChoices(60);
  // A saved date outside the list (passed, or far ahead) stays selectable.
  if (DATE_RE.test(value || '') && !choices.some(([d]) => d === value)) choices.unshift([value, describeDate(value)]);
  return `<label class="${cls}"${hidden ? ' hidden' : ''}>Datum<select name="date">${choices.map(([d, t]) => `<option value="${d}"${d === value ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
}

const readTime = (form) => `${form.elements.hour.value}:${form.elements.minute.value}`;

// ---------- Choosing a time (F-009) ----------
function renderTime() {
  const now = swedishNow();
  const w = state.when || { mode: 'dep', date: now.date, time: now.time };
  show(`<form class="timeform" novalidate>
      <div class="head">${backTo()}<h2>När vill du åka?</h2></div>
      <fieldset class="choices choices--row"><legend class="sr-only">Avgång eller ankomst</legend>
        <label class="choice"><input type="radio" name="mode" value="dep"${w.mode !== 'arr' ? ' checked' : ''}> Avgår</label>
        <label class="choice"><input type="radio" name="mode" value="arr"${w.mode === 'arr' ? ' checked' : ''}> Framme</label>
      </fieldset>
      <div class="row2">
        ${datePicker(w.date)}
        ${timePicker(w.time)}
      </div>
      <p id="time-error" class="coord-error" role="alert" hidden></p>
      <div class="actions"><button class="btn btn--primary" type="submit">Sök resor</button>
        <button class="btn" type="button" data-action="time-now">Åk nu</button></div>
    </form>`);
}

// ---------- Saved trips (F-027) ----------
let trips = getTrips();
setTimeout(renderHome, 0); // the start view's chips, once everything above is set up
const STORAGE_FAILED = 'Kunde inte spara i telefonen (privat läge eller fullt minne). Ändringen försvinner när sidan laddas om.';
const saveTrips = () => {
  const ok = setTrips(trips);
  storageWarning = ok ? '' : STORAGE_FAILED;
  return ok;
};

let storageWarning = '';

// F-082 (Q60): "Ändra ordning" shows a handle on each trip to drag it up or down (the arrow
// keys move it too); "Klar" ends it. The order is kept on the phone and decides which saved
// trips come first among the start view's chips.
let reordering = false;
const gripIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14M5 12h14M5 16h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
function renderSaved() {
  if (trips.length < 2) reordering = false;
  const n = trips.length;
  const items = reordering ? trips.map((t, i) => `<li class="saved-item saved-item--move" data-id="${esc(t.id)}">
      <span class="saved-move-name"><span class="result-name">${esc(t.name)}</span><span class="trip-meta">${esc(t.dest.label)}</span></span>
      <button class="icon-btn drag" type="button" data-drag="${esc(t.id)}" aria-label="Flytta ${esc(t.name)}, plats ${i + 1} av ${n}. Dra upp eller ned, eller använd piltangenterna">${gripIcon}</button>
    </li>`).join('') : trips.map((t) => {
    const next = nextOccurrence(t.when);
    const nextText = next && t.when && !t.when.date ? ` · nästa ${describeSearchTime(next).toLowerCase()}` : '';
    return `<li class="saved-item${next?.past ? ' saved-item--past' : ''}">
      <button class="result" type="button" data-saved="${esc(t.id)}">
        <span class="result-name">${esc(t.name)}</span>
        <span class="trip-meta">${esc(describeWhen(t.when))}${esc(nextText)}${next?.past ? ' · passerad' : ''}</span>
        <span class="trip-meta">${esc(t.dest.label)}</span>
        ${t.plan ? `<span class="trip-meta">${arrows(esc(t.plan.rides.map((r) => `${r.label} ${r.time}`).join(' → ')), 'sedan')}</span>` : ''}
      </button>
      <button class="icon-btn" type="button" data-edit="${esc(t.id)}" aria-label="Ändra ${esc(t.name)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4l10-10-4-4L4 16zM13.5 6.5l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg></button>
    </li>`;
  }).join('');
  const order = n > 1 ? (reordering ? '<button class="btn btn--small btn--primary" type="button" data-action="reorder-done">Klar</button>'
    : '<button class="btn btn--small" type="button" data-action="reorder">Ändra ordning</button>') : '';
  show(`<div class="head">${reordering ? '' : backTo()}<h2>${reordering ? 'Ändra ordning' : 'Sparade resor'}</h2>${order}</div>
    ${storageWarning ? `<p class="notice" role="alert">${esc(storageWarning)}</p>` : ''}
    ${reordering ? '<p class="trip-meta">Dra i handtaget för att flytta en resa. De översta visas först på startsidan.</p>' : ''}
    ${n ? `<ul class="results${reordering ? ' results--move' : ''}">${items}</ul>` : '<p class="trip-meta">Inga sparade resor än. Sök en resa och tryck på Spara resan.</p>'}
    <p class="trip-meta">Resorna finns bara i den här telefonen.</p>`, { keep: !!content.querySelector('.results') });
}
function setOrder(ids) {
  const byId = new Map(trips.map((t) => [t.id, t]));
  const next = ids.map((id) => byId.get(id)).filter(Boolean);
  if (next.length !== trips.length || next.every((t, i) => t === trips[i])) return false;
  trips = next;
  saveTrips();
  renderHome();
  return true;
}
// Dragging by the handle: the trip moves past a neighbour once the finger passes its middle;
// near the panel's top or bottom edge the list scrolls along.
panel.addEventListener('pointerdown', (e) => {
  const h = e.target.closest('[data-drag]');
  if (!h || (e.pointerType === 'mouse' && e.button !== 0)) return;
  e.preventDefault();
  const li = h.closest('li');
  const ul = li.parentElement;
  const id = e.pointerId;
  try { h.setPointerCapture(id); } catch { /* ok */ }
  li.classList.add('saved-item--drag');
  let y = e.clientY;
  const place = () => {
    const prev = li.previousElementSibling;
    const next = li.nextElementSibling;
    // The neighbour moves, not the dragged row: taking that out of the page would end the drag.
    if (prev && y < prev.getBoundingClientRect().top + prev.offsetHeight / 2) ul.insertBefore(prev, li.nextSibling);
    else if (next && y > next.getBoundingClientRect().top + next.offsetHeight / 2) ul.insertBefore(next, li);
  };
  const scroller = setInterval(() => {
    const r = sheetBody.getBoundingClientRect();
    const step = y < r.top + 48 ? -8 : y > r.bottom - 48 ? 8 : 0;
    if (!step) return;
    const before = sheetBody.scrollTop;
    sheetBody.scrollTop += step;
    if (sheetBody.scrollTop !== before) place();
  }, 16);
  const move = (ev) => { if (ev.pointerId !== id) return; y = ev.clientY; place(); };
  const end = (ev) => {
    if (ev.pointerId !== id) return;
    clearInterval(scroller);
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', end);
    removeEventListener('pointercancel', end);
    li.classList.remove('saved-item--drag');
    const ids = [...ul.children].map((x) => x.dataset.id);
    if (setOrder(ids)) {
      renderSaved();
      const k = ids.indexOf(h.dataset.drag);
      announce(`${trips[k].name} flyttad till plats ${k + 1} av ${trips.length}`, { force: true });
    }
    content.querySelector(`[data-drag="${CSS.escape(h.dataset.drag)}"]`)?.focus({ preventScroll: true });
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
});
panel.addEventListener('keydown', (e) => {
  const h = e.target.closest('[data-drag]');
  if (!h || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  e.preventDefault();
  const ids = trips.map((t) => t.id);
  const k = ids.indexOf(h.dataset.drag);
  const to = k + (e.key === 'ArrowUp' ? -1 : 1);
  if (k < 0 || to < 0 || to >= ids.length) return;
  [ids[k], ids[to]] = [ids[to], ids[k]];
  setOrder(ids);
  renderSaved();
  const moved = content.querySelector(`[data-drag="${CSS.escape(h.dataset.drag)}"]`);
  moved?.closest('li')?.classList.add('saved-item--moved'); // F-097
  moved?.focus();
  announce(`${trips[to].name} flyttad till plats ${to + 1} av ${trips.length}`, { force: true });
});

const DAYS = [[1, 'Mån'], [2, 'Tis'], [3, 'Ons'], [4, 'Tor'], [5, 'Fre'], [6, 'Lör'], [7, 'Sön']];
let editing = null;      // the trip in the form
let editFrom = 'saved';  // where "back" and "save" return to

function renderEdit(trip, error = '') {
  const w = trip.when;
  const kind = !w ? 'none' : 'date' in w ? 'once' : 'repeat';
  const now = swedishNow();
  const exists = trips.some((t) => t.id === trip.id);
  show(`<form class="tripform" novalidate>
      <div class="head">${backTo('Avbryt')}<h2>${exists ? 'Ändra resa' : 'Spara resa'}</h2></div>
      <label>Namn<input name="name" type="text" maxlength="60" autocomplete="off" value="${esc(trip.name)}" placeholder="Till exempel Jobbet"></label>
      <p class="trip-meta">Resmål: ${esc(trip.dest.label)}</p>
      ${trip.plan ? `<div class="plan-sum"><p class="plan-h">Den här resan</p><ul>${trip.plan.rides.map((r) => `<li>${esc(r.label)} kl. ${esc(r.time)} från ${esc(r.from)}</li>`).join('')}</ul>
        <p class="trip-meta">Gå kl. ${esc(trip.when?.time || '')}. Resan börjar där du var när du sparade den. Är du mer än en kilometer därifrån räknas den från där du står.</p></div>` : ''}
      <fieldset class="choices"><legend>${trip.plan ? 'När' : 'Tid'}</legend>
        ${trip.plan ? '' : `<label class="choice"><input type="radio" name="kind" value="none"${kind === 'none' ? ' checked' : ''}> Ingen tid, åk när jag vill</label>`}
        <label class="choice"><input type="radio" name="kind" value="once"${kind === 'once' ? ' checked' : ''}> En gång</label>
        <label class="choice"><input type="radio" name="kind" value="repeat"${kind === 'repeat' ? ' checked' : ''}> Återkommande</label>
      </fieldset>
      <div class="when"${kind === 'none' ? ' hidden' : ''}>
        ${trip.plan ? `<input type="hidden" name="mode" value="dep"><input type="hidden" name="hour" value="${esc((w?.time || '07:30').slice(0, 2))}"><input type="hidden" name="minute" value="${esc((w?.time || '07:30').slice(3, 5))}">` : `<fieldset class="choices choices--row"><legend class="sr-only">Avgång eller ankomst</legend>
          <label class="choice"><input type="radio" name="mode" value="dep"${w?.mode !== 'arr' ? ' checked' : ''}> Avgår</label>
          <label class="choice"><input type="radio" name="mode" value="arr"${w?.mode === 'arr' ? ' checked' : ''}> Framme</label>
        </fieldset>`}
        <div class="row2">
          ${datePicker(w?.date || now.date, 'once', kind !== 'once')}
          ${trip.plan ? '' : timePicker(w?.time || '07:30')}
        </div>
        <fieldset class="days choices--row"${kind === 'repeat' ? '' : ' hidden'}><legend>Dagar</legend>
          ${DAYS.map(([d, t]) => `<label class="day"><input type="checkbox" name="day" value="${d}"${(w?.days || [1, 2, 3, 4, 5]).includes(d) ? ' checked' : ''}> ${t}</label>`).join('')}
        </fieldset>
      </div>
      ${error ? `<p class="coord-error" role="alert">${esc(error)}</p>` : ''}
      <div class="actions"><button class="btn btn--primary" type="submit">Spara</button>
        ${exists ? '<button class="btn btn--danger" type="button" data-action="delete-trip">Ta bort</button>' : ''}</div>
    </form>`);
  editing = trip;
}

function readEditForm(form) {
  const f = new FormData(form);
  const kind = f.get('kind');
  const name = String(f.get('name') || '').trim();
  let when = null;
  const time = readTime(form);
  if (kind === 'once') when = { mode: f.get('mode') === 'arr' ? 'arr' : 'dep', time, date: String(f.get('date') || '') };
  if (kind === 'repeat') when = { mode: f.get('mode') === 'arr' ? 'arr' : 'dep', time, days: f.getAll('day').map(Number) };
  return { ...editing, name, when };
}

// F-068: a saved specific trip. It starts where it was saved (Q45), unless you are more
// than a kilometre from there. If its departure today passed less than three hours ago,
// it was missed: then trips from now, with the next one on the same line marked.
const PLAN_NEAR_M = 1000;
const PLAN_MISSED_MS = 3 * 3600000;
function plannedToday(when) {
  if (!when || !TIME_RE.test(when.time || '')) return null;
  const today = swedishNow();
  const on = when.date ? when.date === today.date : Array.isArray(when.days) && when.days.includes(today.weekday);
  return on ? toSwedishDate(today.date, when.time) : null;
}
function usePlan(trip) {
  const plan = trip.plan;
  const origin = state.fix && distanceMeters(state.fix, plan.from) > PLAN_NEAR_M ? null : plan.from;
  const r0 = plan.rides[0];
  // Missed: today's first bus of the trip has left (a minute's grace), not long ago.
  const today = plannedToday(trip.when) && toSwedishDate(swedishNow().date, r0.time);
  const missed = today && Date.now() > today.getTime() + 60000 && Date.now() - today < PLAN_MISSED_MS;
  let notice = null;
  if (missed) {
    state.when = null;
    notice = `Du har missat din sparade resa (${r0.label} kl. ${r0.time}). Här är resor från nu.`;
  } else if (today && Date.now() > toSwedishDate(swedishNow().date, trip.when.time)) {
    // Past the time to leave but the bus has not gone: today's trip, from now.
    state.when = null;
  } else {
    const next = nextOccurrence(trip.when);
    state.when = next && !next.past ? { mode: 'dep', date: next.date, time: next.time } : null;
    if (next?.past) notice = 'Den sparade tiden har passerat. Här är resor från nu.';
  }
  state.planFresh = true; // the next search is at the plan's own time
  setDest({ lat: trip.dest.lat, lon: trip.dest.lon }, trip.dest.label, notice, { plan: { ...plan, missed: !!missed }, origin, savedName: trip.name });
}
// The trip in a list that is the saved one: same first ride, stop and planned time.
const plannedStart = (p) => hm(p.planned || new Date(p.start - (p.late || 0) * 60000)); // the timetable's time, also when early
const searchDate = () => state.when?.date || swedishNow().date;
function planIndex(list, plan) {
  if (!plan) return -1;
  const r0 = plan.rides[0];
  return list.findIndex((t) => {
    const p = (t.parts || []).find((q) => q.type === 'ride');
    return p && p.vehicle?.label === r0.label && p.from?.name === r0.from && plannedStart(p) === r0.time
      && swedishNow(p.start).date === searchDate();
  });
}
// The next trip with the saved trip's first line from the same stop.
function planNextIndex(list, plan) {
  if (!plan) return -1;
  const r0 = plan.rides[0];
  return list.findIndex((t) => {
    const p = (t.parts || []).find((q) => q.type === 'ride');
    // Not earlier than the saved time (searches at a time also show earlier trips).
    const after = state.when ? Math.max(Date.now(), toSwedishDate(searchDate(), r0.time) || 0) : Date.now();
    return p && p.vehicle?.label === r0.label && p.from?.name === r0.from && p.start >= after;
  });
}

function useSaved(trip) {
  // A copy: ticking "Åk tillsammans" changes this time, not the saved trip.
  if (trip.shared && validShared(trip.shared)) { state.shared = structuredClone(trip.shared); state.sharedSaved = true; return renderShared(); }
  if (trip.plan) return usePlan(trip);
  const next = nextOccurrence(trip.when);
  state.when = next && !next.past ? { mode: next.mode, date: next.date, time: next.time } : null;
  setDest({ lat: trip.dest.lat, lon: trip.dest.lon }, trip.dest.label, next?.past ? 'Den sparade tiden har passerat. Här är resor från nu.' : null, { savedName: trip.name });
}

// ---------- Sharing a trip (F-072) and riding together (F-073) ----------
// A link with the rides after # (never sent to a server). Q49: only the rides, and the
// destination if ticked; never where you start. Q50: the sender locks the rides to ride
// together; the receiver can change that. Q51: a shared bus missed or gone: the next on the
// same line, with a notice; the phones are not kept in step.
const dateOf = (ms) => swedishNow(new Date(ms)).date;
const hmOf = (ms) => hm(new Date(ms));
const sharedRides = (t) => (t.parts || []).filter((p) => p.type === 'ride' && Number.isFinite(p.from?.lat) && Number.isFinite(p.to?.lat));

function renderShareForm() {
  const t = state.trips?.[state.selected];
  if (!t) return;
  const rides = sharedRides(t);
  if (!rides.length) return;
  show(`<div class="head">${backTo()}<div class="head-text"><h2>Dela resan</h2><p class="head-sub">Skicka en länk. Inget sparas på någon server.</p></div></div>
    <form class="shareform">
      <fieldset class="choices"><legend>Bussar ni åker tillsammans</legend>
        ${rides.map((p, i) => `<label class="choice choice--ride"><input type="checkbox" name="share-lock" value="${i}" checked> ${badge(p.vehicle)}<span>${esc(plannedStart(p))} ${esc(p.from.name)} ${arrow()} ${esc(p.to.name)}</span></label>`).join('')}
      </fieldset>
      <label class="choice"><input type="checkbox" name="share-to"> Ta med målet (${esc(shareDestName())})</label>
      <p class="trip-meta">Länken innehåller bussarna med hållplatser och tider, och målet om du kryssar i det. Aldrig var du startar. Den som får länken kan planera sin egen resa runt bussarna ni åker tillsammans.</p>
      <div class="actions"><button class="btn btn--primary" type="submit">${shareIcon}Dela länk</button></div>
      <div class="share-out" hidden><label class="field">Länk<input type="text" readonly name="share-url"></label>
        <button class="btn" type="button" data-action="share-copy">Kopiera länken</button></div>
    </form>`);
}

const shareDestName = () => state.savedName || (state.destNamed ? cleanStopName(state.destLabel) : formatDDM(state.dest));
function shareLink(form) {
  const t = state.trips?.[state.selected];
  if (!t) return '';
  const locked = new Set([...form.querySelectorAll('input[name="share-lock"]:checked')].map((x) => Number(x.value)));
  // F-083: the saved trip's name when the search came from one, and the exact point chosen.
  const to = form.elements['share-to']?.checked && state.dest
    ? { name: shareDestName(), lat: state.dest.lat, lon: state.dest.lon } : null;
  const payload = shareFromTrip(t, { locked, to, dateOf, hmOf });
  return `${location.origin}${location.pathname}#dela=${encodeShare(payload)}`;
}

// F-083: only the link by default, no text beside it. F-084: one button: the phone's share
// menu; the link field and "Kopiera länken" only when there is no share menu, or it was
// closed without sharing.
async function doShare(form) {
  const url = shareLink(form);
  if (!url) return;
  const out = form.querySelector('.share-out');
  form.elements['share-url'].value = url;
  if (navigator.share) {
    try { await navigator.share({ url }); out.hidden = true; return; } catch { /* closed or refused: the link to copy below */ }
    out.hidden = false;
    openSoftly(out); // F-097
    form.querySelector('[data-action="share-copy"]').focus();
    announce('Inte delad. Länken finns här att kopiera.', { force: true });
    return;
  }
  out.hidden = false;
  openSoftly(out); // F-097
  copyShare(form);
}
async function copyShare(form) {
  const input = form.elements['share-url'];
  try { await navigator.clipboard.writeText(input.value); announce('Länken är kopierad', { force: true }); form.querySelector('[data-action="share-copy"]').textContent = 'Kopierad'; } catch {
    input.focus();
    input.select();
    announce('Markera och kopiera länken', { force: true });
  }
}

// Opening a link: the shared trip is read, the address cleaned (it stays in the app until
// you leave or save it).
function readShareHash() {
  if (location.hash.startsWith('#till=')) return readDestHash();
  const m = /^#dela=([A-Za-z0-9_-]+)$/.exec(location.hash);
  if (!m) return;
  history.replaceState(history.state, '', location.pathname + location.search);
  const s = decodeShare(m[1]);
  if (!s) { state.shared = null; return renderMessage({ title: 'Länken gick inte att läsa', text: 'Den delade resan kan vara avklippt. Be om länken igen.', retry: false }); }
  state.shared = s;
  state.sharedSaved = false;
  renderShared();
}

// F-075: a destination from another app (Pocket Brain's "Res dit med Vilse"):
// #till=lat,lon&namn=Name&framme=YYYY-MM-DDTHH:MM (name and arrival optional). Planned from
// where you are; an arrival time still ahead is searched as "arrive by". The address is
// cleaned, as for a shared trip.
function readDestHash() {
  const q = new URLSearchParams(location.hash.slice(1));
  history.replaceState(history.state, '', location.pathname + location.search);
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(q.get('till') || '');
  const lat = m ? Number(m[1]) : NaN;
  const lon = m ? Number(m[2]) : NaN;
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) {
    return renderMessage({ title: 'Länken gick inte att läsa', text: 'Målet i länken saknar giltiga koordinater.', retry: false });
  }
  const name = (q.get('namn') || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80);
  const at = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(q.get('framme') || '');
  const arrive = at ? toDate(at[1], `${at[2]}:${at[3]}:00`) : null;
  state.when = arrive && arrive.getTime() > Date.now() + 5 * 60000 ? { mode: 'arr', date: at[1], time: `${at[2]}:${at[3]}` } : null;
  const notice = at && !state.when ? 'Ankomsttiden i länken har redan passerat. Här är resor från nu.' : null;
  setDest({ lat, lon }, name, notice);
}

const sharedDest = (s) => {
  if (s.to) return { lat: s.to.a, lon: s.to.o, label: s.to.n };
  const locked = s.r.filter((r) => r.k);
  const last = (locked.length ? locked : s.r).at(-1);
  return { lat: last.e.a, lon: last.e.o, label: last.e.n };
};
// When a shared ride arrives, on its own date (not moved to today).
const sharedEnd = (r) => sharedTimes(r)[1];

// B-032: the time to change between two shared rides ("Byte 12 min", with a walk when the
// next ride leaves from another stop).
function sharedChange(r, next) {
  if (!next) return '';
  const m = Math.round((sharedTimes(next)[0] - sharedTimes(r)[1]) / 60000);
  if (!Number.isFinite(m)) return '';
  const walk = next.f.n !== r.e.n ? `, gå till ${next.f.n}` : '';
  return `<li class="shared-change${m < 0 ? ' late' : ''}">${swapIcon}Byte ${m < 0 ? 'hinns inte' : `${m} min`}${esc(walk)}</li>`;
}
function renderShared({ keep = false } = {}) {
  const s = state.shared;
  if (!s) return restore();
  const passed = sharedEnd(s.r.at(-1)) < Date.now();
  const anyLocked = s.r.some((r) => r.k);
  const dest = sharedDest(s);
  const v = (r) => boardVehicle({ catCode: /tåg/i.test(r.l) ? 4 : /tunnelbana/i.test(r.l) ? 5 : /spårvagn/i.test(r.l) ? 6 : /båt|färja/i.test(r.l) ? 8 : 7, line: r.n, operator: r.op || '', name: r.l });
  show(`<div class="shared">
    <div class="head">${backTo('Stäng den delade resan')}<div class="head-text"><h2>Delad resa</h2><p class="head-sub">${esc(describeDate(s.r[0].d))}${s.to ? ` · till ${esc(s.to.n)}` : ''}</p></div></div>
    ${passed ? '<p class="notice">Den här resan har redan gått. Du kan ändå planera med nästa bussar på samma linjer.</p>' : ''}
    <ul class="shared-rides">${s.r.map((r, i) => `<li class="shared-ride">
      <div class="shared-line">${badge(v(r))}<span class="tn">${esc(r.t)}–${esc(r.at)}</span></div>
      <div class="shared-stops">${esc(r.f.n)}${r.f.t ? `, läge ${esc(r.f.t)}` : ''} ${arrow()} ${esc(r.e.n)}</div>
      <label class="choice"><input type="checkbox" name="lock" value="${i}"${r.k ? ' checked' : ''}> Åk tillsammans</label>
    </li>${sharedChange(r, s.r[i + 1])}`).join('')}</ul>
    ${anyLocked ? '<p class="trip-meta">Med Åk tillsammans tar du samma buss, men kliver på och av där det passar din resa.</p>' : ''}
    <div class="actions actions--col">
      <button class="btn btn--primary" type="button" data-action="shared-go">${anyLocked ? 'Planera min resa' : 'Visa resor'} till ${esc(cleanStopName(dest.label))}</button>
      <button class="btn" type="button" data-action="shared-own">Välj ett eget mål</button>
      <button class="link-btn" type="button" data-action="shared-save"${state.sharedSaved ? ' disabled' : ''}>${starIcon}${state.sharedSaved ? 'Sparad bland dina resor' : 'Spara den delade resan'}</button>
    </div>
    <p class="privacy">Planeras från där du är. Den delade resan finns bara på din telefon.</p>
  </div>`, { keep });
}

function useShared() {
  const s = state.shared;
  const dest = sharedDest(s);
  state.when = null;
  setDest({ lat: dest.lat, lon: dest.lon }, dest.label, null, { together: s.r.some((r) => r.k) ? s : null });
}

// One search to the Worker at a given place and time, as raw trips (with their legs).
async function fetchLeg(from, to, ms, { arrive = false } = {}) {
  const url = new URL('/trip', WORKER_URL);
  url.search = new URLSearchParams({
    originCoordLat: from.lat.toFixed(6), originCoordLong: from.lon.toFixed(6),
    destCoordLat: to.lat.toFixed(6), destCoordLong: to.lon.toFixed(6),
    date: dateOf(ms), time: hmOf(ms),
  });
  if (arrive) url.searchParams.set('searchForArrival', '1');
  if (shortWalk) url.searchParams.set('walk', 'short');
  if (chgExtra.on) url.searchParams.set('minChangeTime', String(chgExtra.min)); // F-100
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
  const body = await res.json().catch(() => null);
  if (!body) throw Object.assign(new Error(`HTTP ${res.status}`), { type: 'server', code: `HTTP ${res.status}` });
  try { return parseResponse(body, 100); } catch (err) { if (err?.type === 'noTrip') return []; throw err; }
}

const CHANGE_MARGIN_MS = 2 * 60000; // be at the shared stop this long before the bus
const changeMargin = () => Math.max(CHANGE_MARGIN_MS, chgExtra.on ? chgExtra.min * 60000 : 0); // F-100: at least the longer changes
/**
 * F-073: your trip around the shared buses: to the first shared stop in time, the shared
 * buses (the same ones, or the next on the same line if they are gone: Q51), between shared
 * stretches, and on to your destination; joined into one trip.
 */
async function togetherSearch(id, from) {
  const s = state.together;
  const blocks = blocksOf(s.r);
  const legs = [];
  const notes = [];
  let at = from;
  let ready = Date.now(); // when you can leave from `at`
  try {
    let onward = null; // F-091: the trip on from the last shared bus, when it was found with it
    for (const [bi, block] of blocks.entries()) {
      const lastBlock = bi === blocks.length - 1;
      const rides = block.map((i) => s.r[i]);
      const r0 = rides[0];
      const stop = { lat: r0.f.a, lon: r0.f.o };
      const end = { lat: rides.at(-1).e.a, lon: rides.at(-1).e.o };
      const planned = sharedTimes(r0)[0];
      // To the shared stop: arriving in time for the planned bus, if that can be done.
      let reach = ready;
      let toStop = []; // let: replaced when the shared bus is taken from further back
      if (!nearPlace(at, stop)) {
        let t = null;
        if (planned - changeMargin() > ready) {
          t = pickArriveBy(await fetchLeg(at, stop, planned - changeMargin(), { arrive: true }), planned - changeMargin(), ready);
          if (id !== state.request) return;
        }
        const pick = t || pickFirstAfter(await fetchLeg(at, stop, ready), ready);
        if (id !== state.request) return;
        if (!pick) throw Object.assign(new Error('no way'), { type: 'noTrip' });
        toStop = trimWalks(pick, { end: true });
        reach = legArr(pick.legs.at(-1))?.getTime() || ready;
      }
      // The shared buses: the same ones; else the next on the same line (Q51).
      const found = await fetchLeg(stop, end, Math.max(planned, reach) - 60000);
      if (id !== state.request) return;
      let m = matchBlock(found, rides, { earliest: reach, exact: true });
      if (!m) {
        m = matchBlock(found, rides, { earliest: reach, exact: false });
        const gone = planned < reach;
        if (m) notes.push(`${gone ? 'Du hinner inte' : 'Hittade inte'} ${r0.l} kl. ${r0.t}${gone ? '' : ' (den kan vara inställd)'}. Nästa ${r0.l} går ${hmOf(m.dep)} – säg till den du åker med.`);
      }
      if (!m) throw Object.assign(new Error('no shared bus'), { type: 'noTrip' });
      // F-091: the same vehicle (line and departure), not the sender's stops. Boarding: in a
      // search from where you are to where the first shared ride ends, arriving with it, a
      // ride on the same vehicle shows the stop that suits you (also further back on its route).
      let shared = m.legs;
      const label = (l) => legVehicle(l).label;
      const placeOf = (o) => ({ lat: Number(o?.lat), lon: Number(o?.lon) });
      const known = (p) => Number.isFinite(p.lat) && Number.isFinite(p.lon);
      // These searches only improve the trip: when one fails, the sender's stops are used.
      const tryLeg = (...a) => fetchLeg(...a).catch(() => null);
      const dirOf = (l) => cleanStopName(l.direction || '');
      if (!nearPlace(at, stop) && legArr(shared[0]) && known(placeOf(shared[0].Destination))) {
        const hit = withSameRide(await tryLeg(at, placeOf(shared[0].Destination), legArr(shared[0]).getTime(), { arrive: true }),
          label(shared[0]), rideStops(shared[0]), { from: ready, dir: dirOf(shared[0]) });
        if (id !== state.request) return;
        if (hit) {
          toStop = trimWalks({ legs: hit.before }, { end: true });
          shared = [hit.ride, ...shared.slice(1)];
        }
      }
      // Getting off (the last shared bus): in a search from where you board it to your own
      // destination, leaving with it, the same vehicle shows the stop that suits you; the rest
      // of that trip takes you on. Q64: when it is no real help, ride it to the sender's stop.
      const last = shared.at(-1);
      if (lastBlock && !nearPlace(end, state.dest) && legDep(last) && known(placeOf(last.Origin))) {
        const found = await tryLeg(placeOf(last.Origin), state.dest, legDep(last).getTime() - 60000);
        const hit = withSameRide(found, label(last), rideStops(last), { dir: dirOf(last) });
        if (id !== state.request) return;
        const direct = hit && !hit.before.some((l) => l.type !== 'WALK' && l.type !== 'TRSF') && Math.abs(legDep(hit.ride) - legDep(last)) <= 60000;
        if (direct) {
          shared = [...shared.slice(0, -1), hit.ride];
          onward = trimWalks({ legs: hit.after }, {});
        } else if (found?.length) { // Q64: the search found other ways, not with this bus
          notes.push(`Att åka med ${label(last)} till ${cleanStopName(last.Destination?.name)} är en omväg för dig. Avmarkera bussen i den delade resan för att planera fritt.`);
        }
      }
      legs.push(...toStop, ...shared.map((l) => ({ ...l, vilseTogether: true })));
      const off = placeOf(shared.at(-1).Destination);
      at = Number.isFinite(off.lat) && Number.isFinite(off.lon) ? off : end;
      ready = legArr(shared.at(-1))?.getTime() || m.arr?.getTime() || reach;
    }
    // On to your own destination.
    if (onward) legs.push(...onward);
    else if (!nearPlace(at, state.dest)) {
      const pick = pickFirstAfter(await fetchLeg(at, state.dest, ready), ready);
      if (id !== state.request) return;
      if (pick) legs.push(...trimWalks(pick, { start: true }));
      else notes.push('Hittade ingen resa vidare från den sista delade hållplatsen till ditt mål.');
    }
  } catch (err) {
    if (id !== state.request) return;
    if (err?.type === 'noTrip') {
      return renderMessage({ title: 'Ingen gemensam resa hittades', text: 'Det gick inte att hinna till de delade bussarna, eller så går de inte längre. Öppna den delade resan och ta bort en buss, eller sök som vanligt.' });
    }
    return renderError(err);
  }
  const trip = parseTrip({ LegList: { Leg: legs } });
  // The shared rides marked on their parts (a ride is known by when it leaves).
  const shared = new Set(legs.filter((l) => l.vilseTogether).map((l) => legDep(l)?.getTime()));
  for (const p of trip.parts) if (p.type === 'ride' && shared.has(p.start?.getTime())) p.together = true;
  await withinMs(addTracks([trip]), TRACKS_WAIT_MS);
  if (id !== state.request) return;
  state.trips = [trip];
  state.next = null;
  state.earlier = null;
  state.shown = 1;
  state.notice = notes.join(' ') || null;
  renderList();
  fitToTrip(null);
}

// ---------- Forms ----------
panel.addEventListener('input', (e) => {
  if (e.target.matches('form.search input[name="q"]')) onSuggestInput(e.target);
});
panel.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && e.target.matches('form.search input[name="q"]')) closeSuggest(e.target);
});
panel.addEventListener('change', (e) => {
  if (e.target.name === 'lock' && state.shared) { state.shared.r[Number(e.target.value)].k = e.target.checked ? 1 : 0; renderShared({ keep: true }); return; }
  if (e.target.name === 'show-stops') { stopChoice.show = e.target.checked; saveStopChoice(); return; }
  if (e.target.name === 'stop-lines') { stopLines = e.target.checked; setStopLines(stopLines); drawStops(); return; }
  if (e.target.name === 'changes') { state.maxChange = e.target.value === '' ? null : Number(e.target.value); search(); return; }
  if (e.target.name === 'chg-min') { chgExtra = { on: true, min: Number(e.target.value) }; setChgExtra(chgExtra); search(); return; }
  if (e.target.name === 'show-times') { showTimes = e.target.checked; setShowTimes(showTimes); return; }
  if (e.target.name === 'near-on') {
    setNearOn(e.target.checked);
    if (e.target.checked) loadNear(); else { near.stops = []; near.at = 0; renderNear(); }
    return;
  }
  if (e.target.name === 'alert-default') { setAlertOn(e.target.checked); if (e.target.checked) unlock(); return; }
  if (e.target.name === 'battery-saver') { batterySaver = e.target.checked; setBatterySaver(batterySaver); if (!batterySaver) wakeGps(); else gpsNeededAt = Date.now(); return; }
  if (e.target.name === 'alert-live' && state.live) {
    state.live.alert = e.target.checked;
    if (e.target.checked) unlock();
    keepScreenOn(state.live.alert && state.live.screen);
    renderLive();
    if (e.target.checked) content.querySelector('[name="screen-live"]')?.closest('.sw')?.classList.add('fade-in'); // F-097
    return;
  }
  if (e.target.name === 'screen-live' && state.live) {
    state.live.screen = e.target.checked;
    keepScreenOn(state.live.alert && state.live.screen);
    return;
  }
  if (e.target.name === 'theme') {
    themeChoice = e.target.value;
    setTheme(themeChoice);
    applyTheme();
    drawLines();
    if (mapStyle === 'transport') applyMapStyle();
  }
  if (e.target.name === 'mapstyle') {
    mapStyle = ['transport', 'calm'].includes(e.target.value) ? e.target.value : 'osm';
    setMapStyle(mapStyle);
    mapNote = '';
    tfFailed = false;
    applyMapStyle();
  }
  const form = e.target.closest('form.tripform');
  if (form && e.target.name === 'kind') {
    const kind = e.target.value;
    const shown = ['.when', '.once', '.days'].filter((c) => form.querySelector(c).hidden);
    form.querySelector('.when').hidden = kind === 'none';
    form.querySelector('.once').hidden = kind !== 'once';
    form.querySelector('.days').hidden = kind !== 'repeat';
    for (const c of shown) if (!form.querySelector(c).hidden) openSoftly(form.querySelector(c)); // F-097
  }
});

panel.addEventListener('submit', (e) => {
  const form = e.target;
  e.preventDefault();
  if (form.matches('form.shareform')) return doShare(form);
  if (form.matches('form.search')) {
    closeSuggest(form.elements.q);
    return searchName(form.elements.q.value);
  }
  if (form.matches('form.timeform')) {
    const mode = form.elements.mode.value === 'arr' ? 'arr' : 'dep';
    const date = form.elements.date.value;
    const time = readTime(form);
    const err = form.querySelector('#time-error');
    if (!DATE_RE.test(date) || !TIME_RE.test(time)) {
      err.textContent = 'Ange både datum och tid.';
      err.hidden = false;
      return;
    }
    state.when = { mode, date, time };
    return search();
  }
  if (form.matches('form.tripform')) {
    const trip = readEditForm(form);
    const error = validateTrip(trip);
    if (error) return renderEdit(trip, error);
    const i = trips.findIndex((t) => t.id === trip.id);
    if (i >= 0) trips[i] = trip; else trips.push(trip);
    const stored = saveTrips();
    editing = null;
    if ((editFrom === 'trips' || editFrom === 'detail') && state.trips) {
      state.notice = stored ? `Sparad som "${trip.name}".` : STORAGE_FAILED;
      announce(state.notice, { force: true });
      return restore();
    }
    return renderSaved();
  }
});

// F-088: the live view's stop lists remember being opened or closed (toggle does not bubble).
panel.addEventListener('toggle', (e) => {
  const d = e.target;
  if (!d.matches?.('details.pass') || !d.closest('.live') || !state.live) return;
  const open = state.live.passOpen || (state.live.passOpen = new Set());
  if (d.open) open.add(Number(d.dataset.pass)); else open.delete(Number(d.dataset.pass));
}, true);

// B-037: whether the last input was a tap or the keyboard, for focus rings that browsers
// show after a tap anyway (a select).
addEventListener('pointerdown', () => { document.documentElement.dataset.input = 'pointer'; }, true);
addEventListener('keydown', () => { document.documentElement.dataset.input = 'key'; }, true);

// ---------- Panel actions ----------
// F-097: a ride's stop list ("14 min, 8 hållplatser") unfolds and folds softly.
panel.addEventListener('click', (e) => {
  const sum = e.target.closest('details.pass > summary');
  if (!sum || reduceMotion()) return;
  const d = sum.parentElement;
  const list = d.querySelector('.pass-list');
  if (!list) return;
  e.preventDefault();
  // Remembered at once (F-088), so a live redraw during the animation keeps the choice.
  const kept = d.closest('.live') && state.live && (state.live.passOpen || (state.live.passOpen = new Set()));
  if (d.open) { kept?.delete(Number(d.dataset.pass)); closeSoftly(list, () => { d.open = false; }); }
  else { kept?.add(Number(d.dataset.pass)); d.open = true; openSoftly(list); }
});

panel.addEventListener('click', (e) => {
  const showTrip = e.target.closest('[data-show-trip]');
  if (showTrip) {
    state.drawn = state.trips[Number(showTrip.dataset.showTrip)] || null;
    if (state.drawn) drawTrip(state.drawn);
    return renderList();
  }
  const tripBtn = e.target.closest('[data-trip]');
  if (tripBtn) return renderDetail(Number(tripBtn.dataset.trip));
  const boardStop = e.target.closest('[data-board-id]');
  if (boardStop) {
    const lat = Number(boardStop.dataset.boardLat);
    const lon = Number(boardStop.dataset.boardLon);
    const at = boardStop.dataset.boardLat && Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : {};
    return openBoard({ id: boardStop.dataset.boardId, name: boardStop.dataset.boardName, ...at });
  }
  const boardRes = e.target.closest('[data-board-result]');
  if (boardRes) {
    const r = state.results.list[Number(boardRes.dataset.boardResult)];
    return openBoard({ id: r.id, name: r.name, lat: r.lat, lon: r.lon });
  }
  const lineChip = e.target.closest('[data-board-line]');
  if (lineChip) {
    const f = state.board.filter;
    const l = lineChip.dataset.boardLine;
    if (f.has(l)) f.delete(l); else f.add(l);
    return renderBoard();
  }
  if (e.target.closest('[data-board-all]')) { state.board.filter.clear(); return renderBoard(); }
  const dirChip = e.target.closest('[data-board-dir]');
  if (dirChip) {
    const ds = state.board.dirs;
    const x = dirChip.dataset.boardDir;
    if (ds.has(x)) ds.delete(x); else ds.add(x);
    return renderBoard();
  }
  if (e.target.closest('[data-board-dirs-all]')) { state.board.dirs.clear(); return renderBoard(); }
  const changes = e.target.closest('[data-changes]');
  if (changes) {
    const v = changes.dataset.changes;
    state.maxChange = v === '' ? null : Number(v);
    return search();
  }
  const lineName = e.target.closest('[data-line-name]');
  if (lineName) {
    const n = lineName.dataset.lineName;
    stopChoice.lines = stopChoice.lines.includes(n) ? stopChoice.lines.filter((x) => x !== n) : [...stopChoice.lines, n];
    saveStopChoice();
    return renderLines();
  }
  if (e.target.closest('[data-lines-all]')) { stopChoice.lines = []; saveStopChoice(); return renderLines(); }
  const groupChip = e.target.closest('[data-line-group]');
  if (groupChip && transit) {
    const g = groupChip.dataset.lineGroup;
    const names = groupLines(transit, 'ul', g).map((l) => l.name);
    stopChoice.lines = groupChosen(transit, 'ul', g)
      ? stopChoice.lines.filter((n) => !names.includes(n))
      : [...new Set([...stopChoice.lines, ...names])];
    saveStopChoice();
    return renderLines();
  }
  const altBtn = e.target.closest('[data-alt]');
  if (altBtn) {
    const a = state.live?.alts?.[Number(altBtn.dataset.alt)];
    if (!a) return;
    state.together = null; // an ordinary trip now (F-073)
    state.trips = [a.trip];
    state.selected = 0;
    state.live.trip = a.trip;
    state.next = null;
    state.shown = 1;
    state.live.missedFor = null;
    state.live.altsFor = null;
    state.live.alts = null;
    state.live.passAuto = null; // F-088: a new trip, its own stop lists
    state.live.passOpen = null;
    drawTrip(a.trip);
    return renderLive();
  }
  const peekBtn = e.target.closest('[data-peek]');
  if (peekBtn) return peek(state.results.list[Number(peekBtn.dataset.peek)]);
  const resultBtn = e.target.closest('[data-result]');
  if (resultBtn) {
    const r = state.results.list[Number(resultBtn.dataset.result)];
    state.when = null;
    return setDest({ lat: r.lat, lon: r.lon }, r.name);
  }
  const sugBtn = e.target.closest('[data-suggest]');
  if (sugBtn) { const r = suggestItems[Number(sugBtn.dataset.suggest)]; if (r) { sugBtn.closest('.suggest-box').innerHTML = ''; useSuggestion(r); } return; }
  // F-081: remove one recent place (start view or suggestions), focus kept nearby.
  const recentDel = e.target.closest('[data-recent-del]');
  if (recentDel) {
    const inSuggest = recentDel.closest('.suggest-box');
    const k = [...homeRecent.querySelectorAll('[data-recent-del]')].indexOf(recentDel);
    removeRecent(recentDel.dataset.recentDel);
    const row = !inSuggest && recentDel.closest('li');
    if (row && !reduceMotion()) {
      closeSoftly(row, () => {
        renderHome();
        const left = homeRecent.querySelectorAll('[data-recent-del]');
        (left[Math.min(k, left.length - 1)] || $('#home-search')).focus();
      });
      announce('Borttagen från senaste', { force: true });
      return;
    }
    renderHome();
    if (inSuggest) {
      const input = inSuggest.previousElementSibling?.querySelector('input');
      if (input) { onSuggestInput(input); input.focus(); }
    } else {
      const left = homeRecent.querySelectorAll('[data-recent-del]');
      (left[Math.min(k, left.length - 1)] || $('#home-search')).focus();
    }
    announce('Borttagen från senaste', { force: true });
    return;
  }
  const recentBtn = e.target.closest('[data-recent]');
  if (recentBtn) {
    const r = recentShown()[Number(recentBtn.dataset.recent)];
    if (r) { state.when = null; setDest({ lat: r.lat, lon: r.lon }, r.name); }
    return;
  }
  const nearBtn = e.target.closest('[data-near]');
  if (nearBtn) {
    const x = nearList()[Number(nearBtn.dataset.near)];
    if (x) openBoard({ id: x.stop.id || '', lat: x.stop.lat, lon: x.stop.lon, name: x.stop.name }, 'home');
    return;
  }
  const savedBtn = e.target.closest('[data-saved]');
  if (savedBtn) {
    const t = trips.find((x) => x.id === savedBtn.dataset.saved);
    return t && useSaved(t);
  }
  const editBtn = e.target.closest('[data-edit]');
  if (editBtn) {
    const t = trips.find((x) => x.id === editBtn.dataset.edit);
    editFrom = 'saved';
    return t && renderEdit(structuredClone(t));
  }
  const action = e.target.closest('[data-action]')?.dataset.action;
  if (action === 'close') {
    if (state.live) {
      // B-052 (Q67): the × would also end the running trip: ask first.
      confirmFirst('Det avslutar också din pågående resa.', 'Avsluta resan').then((yes) => { if (yes) { state.results = null; clearPeek(); clearAll(); } });
      return;
    }
    state.results = null; clearPeek(); clearAll();
  }
  else if (action === 'settings') renderSettings();
  else if (action === 'live') startLive();
  else if (action === 'live-open') {
    const k = state.trips?.indexOf(state.live?.trip);
    if (k >= 0) { state.selected = k; drawTrip(state.trips[k]); renderLive(); }
  }
  else if (action === 'live-end') { endLive(); renderDetail(state.selected); sheet.liveFull = false; setSheet('half'); }
  else if (action === 'lines-retry') { transitError = false; renderLines(); loadTransit().then(() => { if (content.querySelector('.lines-view')) renderLines(); drawStops(); }); }
  else if (action === 'alert-test') {
    unlock();
    const sound = chime();
    const vib = vibrate();
    const speech = speak('Nästa hållplats: Centralstationen. Dags att gå av.');
    const voice = swedishVoice();
    alertTestResult = `Signal: ${sound ? 'ja' : 'nej'}. Vibration: ${vib ? 'webbläsaren tog emot den' : 'stöds inte här'}. Uppläsning: ${speech ? (voice ? `ja, med ${voice.name}` : 'ja, men ingen svensk röst hittades (installera svenska under telefonens text till tal)') : 'stöds inte här'}.`;
    renderSettings();
  }
  else if (action === 'alts-retry') { state.live.altsFor = null; state.live.alts = null; renderLive(); }
  else if (action === 'last-search') {
    const last = getLastSearch();
    if (!last) return;
    state.together = null; // the last ordinary search, not a joint trip (F-073)
    state.savedName = ''; // not from a saved trip (F-083)
    try {
      state.dest = last.dest;
      state.destLabel = last.label;
      state.destNamed = last.named && !parseCoords(last.label);
      if (!destMarker) destMarker = L.marker([last.dest.lat, last.dest.lon], { icon: destIcon, keyboard: false, interactive: false }).addTo(map);
      else destMarker.setLatLng([last.dest.lat, last.dest.lon]);
      state.trips = parseResponse(last.body, 100).sort((x, y) => x.dep - y.dep);
      state.startAt = undefined;
      state.selected = null;
      state.next = null;
      state.earlier = null;
      state.when = null;
      state.maxChange = null;
      state.shown = state.trips.length;
      state.plan = null; // the saved trip belonged to the search before (F-068)
      state.originOverride = null;
      state.offline = true; // no new searches by themselves until the next real one
      state.notice = `Utan nät: sökningen från ${lastWhen(last.at)}. Tiderna kan ha ändrats.`;
      renderList();
    } catch { /* an old or broken copy: stay on the message */ }
  }
  else if (action === 'tips-next') { tipAt = Math.min(TIPS.length - 1, tipAt + 1); renderTips(); }
  else if (action === 'tips-done') { setTipsSeen(true); restore(); sheetGrip.focus({ preventScroll: true }); }
  else if (action === 'tips-again') startTips();
  else if (action === 'search-cancel') { homeSearch.value = ''; closeSuggest(homeSearch); homeSearch.blur(); }
  else if (action === 'clear-recent-home') {
    clearRecent();
    renderHome();
    $('#home-search').focus();
    announce('Senaste resmål rensade', { force: true });
  }
  else if (action === 'clear-recent') {
    clearRecent();
    renderHome();
    renderSettings();
    content.querySelector('[name="near-on"]')?.focus(); // the button is gone
    announce('Senaste resmål rensade', { force: true });
  }
  else if (action === 'board-go') {
    const st = state.board?.stop;
    if (st && Number.isFinite(st.lat)) { state.when = null; state.board = null; setDest({ lat: st.lat, lon: st.lon }, cleanStopName(st.name)); }
  }
  else if (action === 'board-more') { state.board.loading = true; renderBoard(); loadBoard(); }
  else if (action === 'saved') { reordering = false; renderSaved(); }
  else if (action === 'reorder') { reordering = true; renderSaved(); content.querySelector('[data-drag]')?.focus(); }
  else if (action === 'reorder-done') { reordering = false; renderSaved(); content.querySelector('[data-action="reorder"]')?.focus(); }
  else if (action === 'restore' && state.board && content.querySelector('.board')) {
    const from = state.board.from;
    state.board = null;
    if (from === 'lines') renderLines(); else restore();
  }
  else if (action === 'restore') {
    if (editing) {
      editing = null;
      return editFrom === 'saved' ? renderSaved() : restore();
    }
    restore();
  }
  else if (action === 'time') renderTime();
  else if (action === 'time-now') { state.when = null; search(); }
  else if (action === 'list-details') {
    listDetails = !listDetails;
    setListDetails(listDetails);
    content.querySelector('ul.trips')?.classList.add('trips--fold');
    renderList();
    content.querySelector('ul.trips')?.classList.add('trips--fold'); // the unfolded parts come in softly
  }
  else if (action === 'share') renderShareForm();
  else if (action === 'share-copy') copyShare(e.target.closest('form'));
  else if (action === 'shared-go') useShared();
  else if (action === 'shared-own') {
    const s = state.shared;
    clearAll();
    state.togetherArmed = s.r.some((r) => r.k) ? s : null;
    hint.querySelector('.together-hint')?.remove();
    if (state.togetherArmed) hint.insertAdjacentHTML('afterbegin', '<p class="notice together-hint" role="status">Välj ditt mål: tryck på kartan eller sök. Resan planeras runt de delade bussarna.</p>');
  }
  else if (action === 'shared-save') {
    const s = state.shared;
    const dest = sharedDest(s);
    const r0 = s.r.find((r) => r.k) || s.r[0];
    trips.push({ id: newId(), name: `Delad: ${r0.l} ${r0.t}`.slice(0, 60), dest, when: { mode: 'dep', time: r0.t, date: r0.d }, shared: structuredClone(s) });
    saveTrips();
    state.sharedSaved = true;
    renderShared({ keep: true });
    announce('Den delade resan är sparad', { force: true });
  }
  else if (action === 'save-plan') {
    // F-068: this very trip: its rides, where it starts (Q45), once or on weekdays (Q46).
    const t = state.trips?.[state.selected];
    if (!t || !state.from) return;
    const rides = t.parts.filter((p) => p.type === 'ride').map((p) => ({ label: p.vehicle.label, line: p.vehicle.line || '', from: p.from?.name || '', time: plannedStart(p) }));
    editFrom = 'detail';
    renderEdit({
      id: newId(), name: '', dest: { lat: state.dest.lat, lon: state.dest.lon, label: state.destLabel },
      when: { mode: 'dep', time: t.depTime, date: swedishNow(t.dep).date },
      plan: { from: { lat: state.from.lat, lon: state.from.lon }, rides },
    });
  }
  else if (action === 'save-trip') {
    editFrom = 'trips';
    renderEdit({
      id: newId(), name: '', dest: { lat: state.dest.lat, lon: state.dest.lon, label: state.destLabel },
      when: state.when ? { mode: state.when.mode, time: state.when.time, date: state.when.date } : null,
    });
  } else if (action === 'delete-trip') {
    trips = trips.filter((t) => t.id !== editing.id);
    saveTrips();
    editing = null;
    renderSaved();
  } else if (action === 'earlier') {
    loadEarlier(e.target.closest('[data-action]'));
  } else if (action === 'times') {
    showTimes = !showTimes;
    setShowTimes(showTimes);
    renderList();
  } else if (action === 'short-walk') {
    // F-064: at most 600 m to and from the stops, so trips with a change come instead.
    // Pressed: off. Not pressed because "Visa alla resor" was chosen: off for good too.
    shortWalk = state.walkAll ? false : !shortWalk;
    state.walkAll = false;
    setShortWalk(shortWalk);
    search();
  } else if (action === 'walk-all') {
    state.walkAll = true; // this destination only: all trips, however far the walk
    search();
  } else if (action === 'list-opts') {
    state.optsOpen = !state.optsOpen;
    // F-097: the panel opens and closes softly, the list stays as it is
    const o = content.querySelector('#list-opts');
    const b = e.target.closest('[data-action]');
    if (!o) return renderList();
    b.setAttribute('aria-expanded', String(state.optsOpen));
    if (state.optsOpen) { o.hidden = false; openSoftly(o); } else closeSoftly(o, () => { o.hidden = !state.optsOpen; });
  } else if (action === 'chg-extra') {
    chgExtra = { ...chgExtra, on: !chgExtra.on };
    setChgExtra(chgExtra);
    search();
  } else if (action === 'walk') {
    walkTimes = !walkTimes;
    setWalkTimes(walkTimes);
    if (state.when) search(); else renderList();
  } else if (action === 'more') {
    loadMore(e.target.closest('[data-action]'));
  } else if (action === 'retry') {
    if (lastNameSearch) searchName(lastNameSearch); else search();
  }
  else if (action === 'back') {
    state.selected = null;
    clearRoute();
    renderList();
    fitToTrip(null);
  }
});

// ---------- Installable app (F-051) ----------
// The service worker keeps the app's files so Vilse opens without a network. Only over
// https (the published app), not in local tests.
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
}

// ---------- First-run tips (F-054) ----------
// Three short cards the first time Vilse opens; again from Settings.
const TIPS = [
  ['Tryck på kartan', 'Tryck där du vill åka, eller skriv i sökrutan. Resorna dit kommer direkt, med gångvägar och byten.'],
  ['Zooma med ett finger', 'Tryck två gånger och håll kvar, dra sedan nedåt för att zooma in och uppåt för att zooma ut. Panelen längst ned går att dra upp och ned.'],
  ['Hållplatser och linjer', 'Knappen med linjen på kartan visar hållplatser och linjer. Tryck på en hållplats för dess avgångar.'],
];
let tipAt = 0;
function renderTips() {
  const [title, text] = TIPS[tipAt];
  const last = tipAt === TIPS.length - 1;
  show(`<div class="tips">
      <p class="tips-step">Tips ${tipAt + 1} av ${TIPS.length}</p>
      <h2 class="tips-title" tabindex="-1">${esc(title)}</h2>
      <p class="tips-text">${esc(text)}</p>
      <div class="tips-dots" aria-hidden="true">${TIPS.map((_, k) => `<span${k === tipAt ? ' class="on"' : ''}></span>`).join('')}</div>
      <div class="actions">
        <button class="btn btn--primary" type="button" data-action="${last ? 'tips-done' : 'tips-next'}">${last ? 'Kom igång' : 'Nästa'}</button>
        ${last ? '' : '<button class="btn" type="button" data-action="tips-done">Hoppa över</button>'}
      </div>
    </div>`);
  content.querySelector('.tips-title')?.focus();
}
function startTips() { tipAt = 0; renderTips(); }
if (!getTipsSeen() && !window.__vilseNoTips) setTimeout(() => { if (!hint.hidden) startTips(); }, 0);

// ---------- The phone's back button (F-061) ----------
// While a view is open over the start view, one history entry stands for "in Vilse": the
// back button or gesture then steps back inside the app (like ‹, or × where there is no ‹)
// instead of leaving it. From the start view, back leaves the app as usual.
const atStart = () => content.hidden && !hint.classList.contains('hint--typing');
function armBack() {
  if (!atStart() && history.state?.vilse !== 1) history.pushState({ vilse: 1 }, '');
}
function disarmBack() {
  // Back at the start by the app's own buttons: take our entry away again.
  if (history.state?.vilse === 1) history.back();
}
function inAppBack() {
  if (hint.classList.contains('hint--typing')) { homeSearch.value = ''; closeSuggest(homeSearch); return; }
  if (content.hidden) return;
  // Q52: from the list while a trip runs, back returns to the trip (not out of the search).
  const liveOpen = content.querySelector('[data-action="live-open"]');
  if (liveOpen) return liveOpen.click();
  const step = content.querySelector('[data-action="back"], [data-action="restore"], [data-action="tips-done"], [data-action="live-end"], [data-action="reorder-done"]')
    || content.querySelector('[data-action="close"]');
  if (step) step.click();
  else clearAll();
}
window.addEventListener('popstate', () => {
  if (atStart()) return; // our entry was taken away by disarmBack, or there was none
  inAppBack();
  armBack(); // still inside: one more back steps further
});

// F-072: a shared trip's link, on opening and when a link is opened in the open app.
readShareHash();
window.addEventListener('hashchange', readShareHash);
