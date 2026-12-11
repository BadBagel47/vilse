// Pure helpers for ResRobot v2.1 trip data: parsing, formatting and step texts.
// No DOM here, so it can be unit tested in Node.
import { vehicleColor, labelColors } from './colors.js';

/** ResRobot returns a single object instead of an array when there is only one item. */
export const toArray = (value) => (value == null ? [] : Array.isArray(value) ? value : [value]);

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
export function distanceMeters(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Minutes Stockholm is ahead of UTC at a given instant (60 in winter, 120 in summer).
const stockholmParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Stockholm', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
function stockholmOffset(ms) {
  const p = Object.fromEntries(stockholmParts.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms) / 60000;
}

/** "2026-12-08" + "14:05:00" in Swedish time → Date, whatever time zone the phone is set to. */
export function toDate(date, time) {
  if (!date || !time) return null;
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm, ss = 0] = time.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm, ss);
  let ms = wall - stockholmOffset(wall) * 60000;
  ms = wall - stockholmOffset(ms) * 60000; // second pass settles the DST change days
  return new Date(ms);
}

export const hhmm = (time) => (time ? time.slice(0, 5) : '');

/** ISO 8601 duration "PT1H5M" → minutes. */
export function isoMinutes(text) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(text || '');
  if (!m) return null;
  return (+(m[1] || 0)) * 1440 + (+(m[2] || 0)) * 60 + (+(m[3] || 0)) + Math.round((+(m[4] || 0)) / 60);
}

export function formatDuration(minutes) {
  if (minutes == null) return '';
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function formatDistance(meters) {
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  return `${(meters / 1000).toFixed(1).replace('.', ',')} km`;
}

export const MODES = {
  1: 'Snabbtåg', 2: 'Regionaltåg', 3: 'Expressbuss', 4: 'Tåg', 5: 'Tunnelbana',
  6: 'Spårvagn', 7: 'Buss', 8: 'Båt', 9: 'Taxi',
};
export const MODE_KIND = { 1: 'train', 2: 'train', 3: 'bus', 4: 'train', 5: 'metro', 6: 'tram', 7: 'bus', 8: 'boat', 9: 'taxi' };

const isWalk = (leg) => leg.type === 'WALK' || leg.type === 'TRSF';

/** Label and kind for a vehicle leg, e.g. { mode: 'Buss', line: '3', label: 'Buss 3', kind: 'bus' }. */
export function vehicle(leg) {
  const p = toArray(leg.Product)[0] || {};
  const code = Number(p.catCode);
  let mode = MODES[code];
  if (!mode) mode = (p.catOutL || '').replace(/^Länstrafik\s*-\s*/i, '').trim() || 'Linje';
  const fromName = /(\S+)\s*$/.exec((p.name || leg.name || '').trim());
  const line = String(p.displayNumber || p.line || p.num || leg.transportNumber || (fromName ? fromName[1] : '') || '').trim();
  const operator = String(p.operator || '').trim();
  const kind = MODE_KIND[code] || 'other';
  const color = vehicleColor({ kind, operator, line, name: p.name || leg.name });
  const { bg, text } = labelColors(color);
  // color: the real colour (map lines, dots); bg/text: for labels with text on them.
  return { mode, line, label: line ? `${mode} ${line}` : mode, kind, operator, color, bg, text };
}

const point = (o) => (o && Number.isFinite(+o.lat) && Number.isFinite(+o.lon) ? { lat: +o.lat, lon: +o.lon } : null);

function legMinutes(leg) {
  const a = toDate(leg.Origin?.date, leg.Origin?.time);
  const b = toDate(leg.Destination?.date, leg.Destination?.time);
  if (a && b) return Math.round((b - a) / 60000);
  return isoMinutes(leg.duration);
}

function walkMeters(leg) {
  if (Number.isFinite(+leg.dist) && +leg.dist > 0) return +leg.dist;
  const a = point(leg.Origin);
  const b = point(leg.Destination);
  return a && b ? distanceMeters(a, b) : 0;
}

/** Turns one ResRobot Trip into what the app shows. */
export function parseTrip(trip) {
  const legs = toArray(trip.LegList?.Leg);
  const first = legs[0]?.Origin || trip.Origin || {};
  const last = legs[legs.length - 1]?.Destination || trip.Destination || {};
  const dep = toDate(first.date, first.time);
  const arr = toDate(last.date, last.time);
  const rides = legs.filter((l) => !isWalk(l));
  const minutes = dep && arr ? Math.round((arr - dep) / 60000) : isoMinutes(trip.duration);
  // The vehicles' own times, from the first boarding to the last alighting (F-042).
  const firstRide = rides[0];
  const lastRide = rides[rides.length - 1];
  const vehDep = firstRide ? departure(firstRide.Origin) : dep;
  const vehArr = lastRide ? departure(lastRide.Destination) : arr;
  const inner = firstRide ? legs.slice(legs.indexOf(firstRide), legs.indexOf(lastRide) + 1) : legs;
  return {
    vehicleTimes: {
      dep: vehDep,
      arr: vehArr,
      depTime: firstRide ? hhmm(firstRide.Origin?.rtTime || firstRide.Origin?.time) : hhmm(first.time),
      arrTime: lastRide ? hhmm(lastRide.Destination?.rtTime || lastRide.Destination?.time) : hhmm(last.time),
      minutes: vehDep && vehArr ? Math.round((vehArr - vehDep) / 60000) : null,
      timeline: buildTimeline(inner, vehDep, vehArr),
    },
    depTime: hhmm(first.time),
    arrTime: hhmm(last.time),
    depDate: first.date,
    dep,
    arr,
    minutes,
    changes: Math.max(0, rides.length - 1),
    vehicles: rides.map(vehicle),
    legs,
    steps: buildSteps(legs),
    shapes: buildShapes(legs),
    timeline: buildTimeline(legs, dep, arr),
    transfers: buildTransfers(legs),
    rides: rides.map((leg) => ({
      dep: departure(leg.Origin),
      time: hhmm(leg.Origin?.rtTime || leg.Origin?.time),
      stop: point(leg.Origin),
      stopName: cleanStop(leg.Origin?.name),
      stopId: String(leg.Origin?.extId || ''),
      label: vehicle(leg).label,
      path: ridePath(leg),
    })),
    parts: buildParts(legs),
    afterBoarding: legs.slice(legs.findIndex((l) => !isWalk(l))).map((leg) => (isWalk(leg)
      ? [point(leg.Origin), point(leg.Destination)].filter(Boolean)
      : ridePath(leg))).filter((path) => path.length),
  };
}

/** "Trädgårdsgatan (Uppsala) (Uppsala kn)" → "Trädgårdsgatan (Uppsala)": the municipality tag is noise. */
export const cleanStop = (name) => String(name || '').replace(/\s*\([^()]*\skn\)\s*$/, '').trim();

/**
 * The trip as a list of parts with times and places, for the live view (D-035):
 * { type: 'walk'|'ride', start, end, from: {lat, lon, name, id, track}, to: {...}, vehicle, direction, stops }.
 */
export function buildParts(legs) {
  const place = (o) => (o ? { ...point(o), name: cleanStop(o.name), id: String(o.extId || ''), track: o.rtTrack || o.track || '' } : null);
  return legs.map((leg) => {
    const walk = isWalk(leg);
    return {
      type: walk ? 'walk' : 'ride',
      start: departure(leg.Origin),
      end: departure(leg.Destination), // realtime if given, with the same midnight rollover
      planned: toDate(leg.Origin?.date, leg.Origin?.time), // the timetable's time, also for a bus running early (F-072)
      // Minutes late at the start by realtime (F-049); 0 when on time or unknown.
      late: walk ? 0 : Math.max(0, Math.round((departure(leg.Origin) - toDate(leg.Origin?.date, leg.Origin?.time)) / 60000) || 0),
      from: place(leg.Origin),
      to: place(leg.Destination),
      vehicle: walk ? null : vehicle(leg),
      direction: cleanStop(leg.direction), // B-038: no "(Uppsala kn)"
      meters: walk ? walkMeters(leg) : 0,
      // The stops passed, with their time (realtime if given) for the list in the details (F-067).
      stops: walk ? [] : toArray(leg.Stops?.Stop).map((st) => ({
        ...point(st),
        name: cleanStop(st.name),
        time: hhmm(st.rtDepTime || st.rtArrTime || st.depTime || st.arrTime) || '',
      })).filter((st) => Number.isFinite(st.lat)),
    };
  }).filter((p) => p.start && p.end);
}

/** Step texts in Swedish, e.g. "Gå 350 m till Centralstationen". */
export function buildSteps(legs) {
  const steps = [];
  legs.forEach((leg, i) => {
    const prev = legs[i - 1];
    const next = legs[i + 1];
    const minutes = legMinutes(leg);
    if (isWalk(leg)) {
      const dist = formatDistance(walkMeters(leg));
      const time = minutes ? ` (ca ${minutes} min)` : '';
      let title;
      if (!next) title = `Gå ${dist} till målet${time}`;
      else if (!prev) title = `Gå ${dist} till ${cleanStop(leg.Destination?.name) || 'hållplatsen'}${time}`;
      else title = `Gå ${dist} till ${cleanStop(leg.Destination?.name) || 'nästa hållplats'} och byt${time}`;
      steps.push({ kind: 'walk', title });
      return;
    }
    const v = vehicle(leg);
    if (prev && !isWalk(prev)) {
      const wait = minutesBetween(prev.Destination, leg.Origin);
      steps.push({ kind: 'change', title: `Byt vid ${cleanStop(leg.Origin?.name)}${wait != null ? ` (${wait} min att byta)` : ''}` });
    }
    const towards = leg.direction ? ` mot ${cleanStop(leg.direction)}` : '';
    const track = leg.Origin?.track || leg.Origin?.rtTrack;
    const stops = Math.max(0, toArray(leg.Stops?.Stop).length - 1);
    const stopsText = stops ? ` (${stops} ${stops === 1 ? 'hållplats' : 'hållplatser'})` : '';
    steps.push({
      kind: 'ride',
      vehicle: v,
      title: `Ta ${v.label} kl. ${hhmm(leg.Origin?.time)}${towards}`,
      detail: `Från ${cleanStop(leg.Origin?.name)}${track ? `, läge ${track}` : ''}. Kliv av vid ${cleanStop(leg.Destination?.name)} kl. ${hhmm(leg.Destination?.time)}${stopsText}.`,
      stopId: String(leg.Origin?.extId || ''),
      stopName: cleanStop(leg.Origin?.name),
    });
  });
  if (!legs.some((l) => !isWalk(l)) && steps.length === 0) steps.push({ kind: 'walk', title: 'Gå till målet' });
  return steps;
}

function minutesBetween(a, b) {
  const x = toDate(a?.date, a?.time);
  const y = toDate(b?.date, b?.time);
  return x && y ? Math.round((y - x) / 60000) : null;
}

/** Lines to draw: vehicle legs through their stops, walks as straight dashed lines. */
export function buildShapes(legs) {
  return legs.map((leg) => {
    const walk = isWalk(leg);
    let points = [];
    if (!walk) points = toArray(leg.Stops?.Stop).map(point).filter(Boolean);
    if (points.length < 2) points = [point(leg.Origin), point(leg.Destination)].filter(Boolean);
    const v = walk ? null : vehicle(leg);
    return { walk, kind: walk ? 'walk' : v.kind, label: v ? v.label : '', line: v ? v.line : '', operator: v ? v.operator : '', color: v ? v.color : null, bg: v ? v.bg : null, text: v ? v.text : null, points };
  }).filter((s) => s.points.length >= 2);
}

// Departure from a stop, realtime if given. A realtime time just after midnight without
// its own date belongs to the next day.
export function departure(o) {
  const planned = toDate(o?.date, o?.time);
  if (!o?.rtTime) return planned;
  let rt = toDate(o.rtDate || o.date, o.rtTime);
  if (rt && planned && !o.rtDate && planned - rt > 12 * 3600000) rt = new Date(rt.getTime() + 86400000);
  return rt || planned;
}

function ridePath(leg) {
  const pts = toArray(leg.Stops?.Stop).map(point).filter(Boolean);
  return pts.length >= 2 ? pts : [point(leg.Origin), point(leg.Destination)].filter(Boolean);
}

// Metres from p to the line a–b, on a flat local projection (fine at city scale).
function toSegment(p, a, b) {
  const k = Math.cos(rad(p.lat));
  const ax = (a.lon - p.lon) * k * 111320; const ay = (a.lat - p.lat) * 110540;
  const bx = (b.lon - p.lon) * k * 111320; const by = (b.lat - p.lat) * 110540;
  const dx = bx - ax; const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

export function distanceToPath(p, path) {
  if (!path.length) return Infinity;
  if (path.length === 1) return distanceMeters(p, path[0]);
  let best = Infinity;
  for (let i = 1; i < path.length; i++) best = Math.min(best, toSegment(p, path[i - 1], path[i]));
  return best;
}

export const AT_STOP_M = 40;        // owner's decision 2026-12-09
export const MAX_ACCURACY_M = 100;  // a worse position decides nothing
export const GRACE_MS = 60000;      // buses are often a little late
export const MAX_FIX_AGE_MS = 20000; // an older position (phone just woke up) decides nothing
// Rides and later walks are drawn as straight lines between stops, while roads and rails
// curve: someone this close to them is taken to be on the way, not to have missed it.
const ON_ROUTE_M = 150;
const NEAR_START_M = 300;

/**
 * Has the traveller missed the first vehicle of a trip (F-021)?
 * 'ok': not yet departed, at its stop, or along the trip after boarding (on board, changing, walking on).
 * 'missed': departed and clearly away from them. 'unsure': no position good enough to tell.
 * Distances count the GPS accuracy, so only a position that is surely away counts.
 */
export function missedStatus(trip, fix, now = new Date()) {
  const first = trip?.rides?.[0];
  if (!first || !first.dep) return 'ok';
  if (now - first.dep < GRACE_MS) return 'ok';
  if (!fix) return 'unsure';
  if (Number.isFinite(fix.timestamp) && now - fix.timestamp > MAX_FIX_AGE_MS) return 'unsure';
  const acc = Number.isFinite(fix.accuracy) ? fix.accuracy : 0;
  if (acc > MAX_ACCURACY_M) return 'unsure';
  const p = { lat: fix.lat, lon: fix.lon };
  if (first.stop && distanceMeters(p, first.stop) - acc <= AT_STOP_M) return 'ok';
  // On board, changing or walking the last bit: anywhere along the trip after the first
  // boarding. The walk to the first stop does not count: standing still there is the miss.
  // Near the first stop the 40 m rule holds, so a wider corridor does not hide a miss there.
  const nearStart = first.stop && distanceMeters(p, first.stop) < NEAR_START_M;
  const tolerance = nearStart ? AT_STOP_M : ON_ROUTE_M;
  for (const path of trip.afterBoarding || []) {
    if (distanceToPath(p, path) - acc <= tolerance) return 'ok';
  }
  return 'missed';
}

/**
 * Parts of a trip in time order for the timeline bar: walks, rides and the waits between
 * them, each with its share of the whole trip (0–1).
 */
export function buildTimeline(legs, dep, arr) {
  const total = dep && arr ? (arr - dep) / 60000 : 0;
  if (!(total > 0)) return [];
  const parts = [];
  let cursor = dep;
  for (const leg of legs) {
    const start = toDate(leg.Origin?.date, leg.Origin?.time);
    const end = toDate(leg.Destination?.date, leg.Destination?.time);
    if (!start || !end) continue;
    if (start > cursor) parts.push({ type: 'wait', label: '', minutes: Math.round((start - cursor) / 60000) });
    const walk = isWalk(leg);
    const v = walk ? null : vehicle(leg);
    parts.push({
      type: walk ? 'walk' : 'ride',
      kind: walk ? 'walk' : v.kind,
      color: v ? v.color : null,
      bg: v ? v.bg : null,
      text: v ? v.text : null,
      label: v ? v.line || v.mode : '',
      title: v ? v.label : 'Gå',
      from: hhmm(leg.Origin?.rtTime || leg.Origin?.time),
      to: hhmm(leg.Destination?.rtTime || leg.Destination?.time),
      minutes: Math.max(0, Math.round((end - start) / 60000)),
    });
    if (end > cursor) cursor = end;
  }
  if (arr > cursor) parts.push({ type: 'wait', label: '', minutes: Math.round((arr - cursor) / 60000) });
  const sum = parts.reduce((a, p) => a + p.minutes, 0) || 1;
  return parts.filter((p) => p.minutes > 0).map((p) => ({ ...p, share: p.minutes / sum }));
}

/**
 * Where you change between vehicles: the stop you get off at, and the minutes from
 * arrival there until the next vehicle leaves (walking between stops included).
 */
export function buildTransfers(legs) {
  const out = [];
  legs.forEach((leg, i) => {
    if (isWalk(leg)) return;
    const nextRide = legs.slice(i + 1).find((l) => !isWalk(l));
    if (!nextRide) return;
    const at = point(leg.Destination);
    if (!at) return;
    const walked = legs.slice(i + 1, legs.indexOf(nextRide)).some(isWalk);
    out.push({ point: at, minutes: minutesBetween(leg.Destination, nextRide.Origin), walk: walked, name: leg.Destination?.name || '' });
  });
  return out;
}

/** Sorts ResRobot errors into what the user should see. */
export function classifyError(body) {
  const code = String(body?.errorCode || body?.error || '');
  if (!code) return null;
  if (/^(H895|H9380)$/.test(code)) return { type: 'tooClose', code };
  if (/^(SVC_NO_RESULT|SVC_LOC|H8\d\d|H9\d+)/.test(code)) return { type: 'noTrip', code };
  if (/^API_QUOTA/.test(code)) return { type: 'quota', code };
  if (/^API_AUTH/.test(code) || code === 'not_configured') return { type: 'setup', code };
  return { type: 'server', code };
}

/** Parses a ResRobot /trip response into at most `max` trips, or throws a classified error. */
export function parseResponse(body, max = 3) {
  const err = classifyError(body);
  if (err) throw Object.assign(new Error(err.code), err);
  const trips = toArray(body?.Trip).map(parseTrip).filter((t) => t.legs.length);
  if (!trips.length) throw Object.assign(new Error('no trips'), { type: 'noTrip' });
  return trips.slice(0, max);
}

const fmtMeters = (m) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);
const sameName = (a, b) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * What each change between two rides means (F-056): stay at the same platform, change
 * platform at the same stop, or walk to another stop; with the minutes to change and,
 * after a walk, the minutes left over. From trip parts (buildParts).
 * → [{ after (index of the arriving ride), kind: 'track'|'stop'|'walk', from, to, meters,
 *      walkMin, waitMin, spareMin, text, short }]
 */
export function changeInfo(parts) {
  const out = [];
  parts.forEach((p, i) => {
    if (p.type !== 'ride') return;
    const j = parts.findIndex((q, k) => k > i && q.type === 'ride');
    if (j < 0) return;
    const walks = parts.slice(i + 1, j).filter((q) => q.type === 'walk');
    const next = parts[j];
    const from = p.to;
    const to = next.from;
    // ResRobot may give no walk between two stops: then the distance between them, a bit
    // longer for the streets (or none, when the stops have no position).
    const given = walks.reduce((s, w) => s + (w.meters || 0), 0);
    const meters = given || (from && to && Number.isFinite(from.lat) && Number.isFinite(to.lat) ? Math.round(distanceMeters(from, to) * 1.25) : 0);
    const walkMin = walks.reduce((s, w) => s + Math.max(0, Math.round((w.end - w.start) / 60000)), 0);
    // Negative when realtime says the next ride leaves before this one arrives.
    const waitMin = Math.round((next.start - p.end) / 60000);
    const sameStop = (from?.id && from.id === to?.id) || (sameName(from?.name, to?.name) && meters < 100);
    const wait = waitMin < 0 ? 'bytet hinns inte enligt realtid' : `${waitMin} min att byta`;
    let kind;
    let text;
    let short;
    let what;
    if (sameStop) {
      if (from?.track && to?.track && from.track === to.track) {
        kind = 'track';
        what = `Stanna kvar vid läge ${to.track}`;
        short = 'byte vid samma läge';
      } else if (from?.track && to?.track) {
        kind = 'stop';
        what = `Byt från läge ${from.track} till läge ${to.track}`;
        short = `byte: läge ${from.track} → ${to.track}`;
      } else {
        kind = 'stop';
        what = `Byt på samma hållplats${to?.track ? `, till läge ${to.track}` : ''}`;
        short = 'byte på samma hållplats';
      }
      text = `${what} · ${wait}`;
      // B-032: the minutes to change in the short text too (the trip card).
      short = `${short}, ${waitMin < 0 ? 'hinns inte' : `${waitMin} min`}`;
      out.push({ after: i, kind, from, to, meters: 0, walkMin: 0, waitMin, spareMin: waitMin, what, when: wait, text, short, risky: waitMin < 0 });
      return;
    }
    const walkNeed = walkMin || (meters ? Math.ceil(meters / 75) : 0);
    const spareMin = waitMin - walkNeed;
    const where = `${to?.name || 'nästa hållplats'}${to?.track ? `, läge ${to.track}` : ''}`;
    const dist = meters ? `${fmtMeters(meters)} ` : '';
    const spare = spareMin < 0 ? 'bytet hinns troligen inte' : `${spareMin} min över`;
    what = `Gå ${dist}till ${where}${walkNeed ? ` (ca ${walkNeed} min)` : ''}`;
    text = `${what} · ${spare}`;
    short = `${meters ? `byte: gå ${fmtMeters(meters)}` : 'byte: annan hållplats'}, ${spareMin < 0 ? 'hinns troligen inte' : `${spareMin} min över`}`;
    out.push({ after: i, kind: 'walk', from, to, meters, walkMin: walkNeed, waitMin, spareMin, what, when: spare, text, short, risky: spareMin < 0 });
  });
  return out;
}
