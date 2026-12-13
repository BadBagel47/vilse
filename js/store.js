// What the user chooses to keep on this phone (F-026, F-027): the theme and saved trips.
// localStorage may be missing or full (private mode, settings); everything works without it.
// Nothing here is sent anywhere.

import { validShared } from './share.js';

const PREFIX = 'vilse.';

function read(key, fallback) {
  try {
    const raw = window.localStorage.getItem(PREFIX + key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    window.localStorage.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// The theme is kept as a bare string so the inline script in index.html can read it.
export function getTheme() {
  try {
    const t = window.localStorage.getItem(PREFIX + 'theme');
    return t === 'light' || t === 'dark' ? t : 'auto';
  } catch {
    return 'auto';
  }
}

export function setTheme(theme) {
  try {
    if (theme === 'auto') window.localStorage.removeItem(PREFIX + 'theme');
    else window.localStorage.setItem(PREFIX + 'theme', theme);
    return true;
  } catch {
    return false;
  }
}

/** Saved trips, version 1: { v: 1, trips: [ { id, name, dest: { lat, lon, label }, when } ] }. */
export function getTrips() {
  const data = read('trips', null);
  if (!data || data.v !== 1 || !Array.isArray(data.trips)) return [];
  // Skip anything damaged rather than break the list.
  return data.trips.filter((t) => t && typeof t.id === 'string' && typeof t.name === 'string'
    && t.dest && Number.isFinite(t.dest.lat) && Number.isFinite(t.dest.lon) && typeof t.dest.label === 'string'
    && (t.when === null || (typeof t.when === 'object' && t.when)))
    .map((t) => (t.plan && !validPlan(t.plan) ? { ...t, plan: undefined } : t)) // a damaged plan: the place stays
    .map((t) => (t.shared && !validShared(t.shared) ? { ...t, shared: undefined } : t)); // F-072
}

/**
 * A saved specific trip (F-068): where it starts and its rides, e.g.
 * { from: { lat, lon }, rides: [{ label: 'Buss 3', line: '3', from: 'Stora torget', time: '07:31' }] }.
 */
export function validPlan(p) {
  const hm = /^([01]\d|2[0-3]):[0-5]\d$/;
  return !!p && p.from && Number.isFinite(p.from.lat) && Number.isFinite(p.from.lon)
    && Array.isArray(p.rides) && p.rides.length >= 1 && p.rides.length <= 6
    && p.rides.every((r) => r && typeof r.label === 'string' && typeof r.line === 'string' && typeof r.from === 'string' && hm.test(r.time || ''));
}

export function setTrips(trips) {
  return write('trips', { v: 1, trips });
}

/** Line filter for stops on the map (F-025): { show: true, lines: ['3', '40'] } (names). */
export function getStopChoice() {
  const d = read('stops', null);
  return { show: d?.show !== false, lines: Array.isArray(d?.lines) ? d.lines.filter((x) => typeof x === 'string') : [] };
}

export function setStopChoice(choice) {
  return write('stops', { show: !!choice.show, lines: [...choice.lines] });
}

/** "Räkna med gångtid" (F-042): false (the default) = the vehicles' own times. */
export function getWalkTimes() {
  try {
    return window.localStorage.getItem(PREFIX + 'walk') === '1';
  } catch {
    return false;
  }
}

export function setWalkTimes(on) {
  try {
    if (on) window.localStorage.setItem(PREFIX + 'walk', '1');
    else window.localStorage.removeItem(PREFIX + 'walk');
    return true;
  } catch {
    return false;
  }
}

/** "Tider" in the list of trips (D-034): off by default. */
export function getShowTimes() {
  try {
    return window.localStorage.getItem(PREFIX + 'times') === '1';
  } catch {
    return false;
  }
}

export function setShowTimes(on) {
  try {
    if (on) window.localStorage.setItem(PREFIX + 'times', '1');
    else window.localStorage.removeItem(PREFIX + 'times');
    return true;
  } catch {
    return false;
  }
}

/** "Säg till när det är dags att gå av" (F-039): off by default. */
export function getAlertOn() {
  try {
    return window.localStorage.getItem(PREFIX + 'alert') === '1';
  } catch {
    return false;
  }
}

export function setAlertOn(on) {
  try {
    if (on) window.localStorage.setItem(PREFIX + 'alert', '1');
    else window.localStorage.removeItem(PREFIX + 'alert');
    return true;
  } catch {
    return false;
  }
}

/** The map (F-019): 'osm' (default) or 'transport' (Thunderforest Transport). */
export function getMapStyle() {
  try {
    const v = window.localStorage.getItem(PREFIX + 'map');
    return v === 'transport' || v === 'calm' ? v : 'osm';
  } catch {
    return 'osm';
  }
}

export function setMapStyle(style) {
  try {
    if (style === 'transport' || style === 'calm') window.localStorage.setItem(PREFIX + 'map', style);
    else window.localStorage.removeItem(PREFIX + 'map');
    return true;
  } catch {
    return false;
  }
}

/** Recent destinations with a name (F-047): newest first, at most 6. */
export function getRecent() {
  const data = read('recent', null);
  if (!data || data.v !== 1 || !Array.isArray(data.list)) return [];
  return data.list.filter((r) => r && typeof r.name === 'string' && r.name && Number.isFinite(r.lat) && Number.isFinite(r.lon)).slice(0, 6);
}

export function addRecent({ name, lat, lon }) {
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  const same = (r) => r.name === name || (Math.abs(r.lat - lat) < 0.0005 && Math.abs(r.lon - lon) < 0.0008);
  const list = [{ name: String(name).slice(0, 120), lat, lon }, ...getRecent().filter((r) => !same(r))].slice(0, 6);
  return write('recent', { v: 1, list });
}

/** F-081: remove one recent destination (by its name). */
export function removeRecent(name) {
  return write('recent', { v: 1, list: getRecent().filter((r) => r.name !== name) });
}

export function clearRecent() {
  try { window.localStorage.removeItem(PREFIX + 'recent'); window.localStorage.removeItem(PREFIX + 'last'); window.localStorage.removeItem(PREFIX + 'view'); return true; } catch { return false; }
}

/** "Nära dig" on the start view (F-047): on by default. */
export function getNearOn() {
  try {
    return window.localStorage.getItem(PREFIX + 'near') !== '0';
  } catch {
    return true;
  }
}

export function setNearOn(on) {
  try {
    if (on) window.localStorage.removeItem(PREFIX + 'near');
    else window.localStorage.setItem(PREFIX + 'near', '0');
    return true;
  } catch {
    return false;
  }
}

/** The last trip search (F-051), to read without a network: { at, dest, label, named, body }. */
export function getLastSearch() {
  const d = read('last', null);
  if (!d || d.v !== 1 || !d.body || !d.dest || !Number.isFinite(d.dest.lat) || !Number.isFinite(d.dest.lon) || !Number.isFinite(d.at)) return null;
  return d;
}

export function setLastSearch({ dest, label, named, body }) {
  return write('last', { v: 1, at: Date.now(), dest: { lat: dest.lat, lon: dest.lon }, label: String(label || ''), named: !!named, body });
}

export function clearLastSearch() {
  try { window.localStorage.removeItem(PREFIX + 'last'); return true; } catch { return false; }
}

/** First-run tips (F-054): shown once. */
export function getTipsSeen() {
  try { return window.localStorage.getItem(PREFIX + 'tips') === '1'; } catch { return true; }
}

export function setTipsSeen(seen) {
  try {
    if (seen) window.localStorage.setItem(PREFIX + 'tips', '1');
    else window.localStorage.removeItem(PREFIX + 'tips');
    return true;
  } catch {
    return false;
  }
}

/** "Mindre gång" (F-064): at most 600 m to and from the stops; kept on the phone. */
export function getShortWalk() {
  try { return window.localStorage.getItem(PREFIX + 'shortwalk') === '1'; } catch { return false; }
}

export function setShortWalk(on) {
  try {
    if (on) window.localStorage.setItem(PREFIX + 'shortwalk', '1');
    else window.localStorage.removeItem(PREFIX + 'shortwalk');
    return true;
  } catch {
    return false;
  }
}

/** F-078: the lines beside the stops on the map: on by default. */
export function getStopLines() {
  try {
    return window.localStorage.getItem(PREFIX + 'stoplines') !== '0';
  } catch {
    return true;
  }
}

export function setStopLines(on) {
  try {
    if (on) window.localStorage.removeItem(PREFIX + 'stoplines');
    else window.localStorage.setItem(PREFIX + 'stoplines', '0');
    return true;
  } catch {
    return false;
  }
}

/** F-080: "Visa detaljer" in the trip list unfolds every card: off by default. */
export function getListDetails() {
  try {
    return window.localStorage.getItem(PREFIX + 'details') === '1';
  } catch {
    return false;
  }
}

export function setListDetails(on) {
  try {
    if (on) window.localStorage.setItem(PREFIX + 'details', '1');
    else window.localStorage.removeItem(PREFIX + 'details');
    return true;
  } catch {
    return false;
  }
}

/** F-092 (Q65): at least this many minutes at each change: off until chosen, 5 when first turned on; remembered. */
export function getChgExtra() {
  const d = read('chgextra', null);
  const min = [3, 5, 10].includes(d?.min) ? d.min : 5;
  return { on: !!d?.on, min };
}
export function setChgExtra(v) {
  return write('chgextra', { on: !!v.on, min: [3, 5, 10].includes(v.min) ? v.min : 5 });
}

/** F-096: the battery saver (the GPS rests outside trips): off by default. */
export function getBatterySaver() {
  try { return window.localStorage.getItem(PREFIX + 'saver') === '1'; } catch { return false; }
}
export function setBatterySaver(on) {
  try { window.localStorage.setItem(PREFIX + 'saver', on ? '1' : '0'); return true; } catch { return false; }
}

/** F-102: where the map was left (centre and zoom), kept on the phone only. */
export function getMapView() {
  const v = read('view', null);
  return v && Number.isFinite(v.lat) && Number.isFinite(v.lon) && Number.isFinite(v.z) && Math.abs(v.lat) <= 90 && Math.abs(v.lon) <= 180 ? v : null;
}
export function setMapView(lat, lon, z) {
  return write('view', { lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, z: Math.round(z * 10) / 10 });
}
