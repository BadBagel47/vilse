// The live trip view (D-035): where the traveller is in the trip and what to do now.
// Pure: trip parts (trips.js buildParts), a GPS fix and the time in, texts out. No DOM.
import { distanceMeters, missedStatus, AT_STOP_M, MAX_ACCURACY_M } from './trips.js';

const WALK_MS = 1.3;     // walking speed, metres per second (about 4.7 km/h)
const DETOUR = 1.25;     // streets are longer than the straight line
const HURRY_S = 60;      // less margin than this: "Skynda"
const ARRIVED_MS = 120000;

const hhmm = (d) => d.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Stockholm' });

/** "nu", "1 min", "12 min", "1 h 5 min" */
export function inText(ms) {
  const m = Math.ceil(ms / 60000);
  if (m <= 0) return 'nu';
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}
const goesIn = (label, ms) => (Math.ceil(ms / 60000) <= 0 ? `${label} går nu` : `${label} går om ${inText(ms)}`);

function usable(fix, now) {
  if (!fix) return null;
  if (Number.isFinite(fix.accuracy) && fix.accuracy > MAX_ACCURACY_M) return null;
  if (Number.isFinite(fix.timestamp) && now - fix.timestamp > 20000) return null;
  return { lat: fix.lat, lon: fix.lon, acc: Number.isFinite(fix.accuracy) ? fix.accuracy : 0 };
}

const fmtM = (m) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);

/**
 * {
 *   phase: 'before'|'walk'|'hurry'|'atstop'|'ride'|'change'|'final'|'arrived'|'missed',
 *   title, sub, tone: ''|'warn'|'bad', progress (0–1), remaining (text), arrTime, current (part index)
 * }
 */
export function liveStatus(trip, fix, now = new Date()) {
  const parts = trip.parts || [];
  const dep = trip.dep;
  const arr = trip.arr;
  const p = usable(fix, now);
  const total = arr && dep ? arr - dep : 1;
  const base = {
    progress: Math.max(0, Math.min(1, (now - dep) / total)),
    remaining: arr > now ? inText(arr - now) : '',
    arrTime: arr ? hhmm(arr) : '',
  };
  const last = parts[parts.length - 1];
  const destination = last?.to;
  const nearDest = p && destination && distanceMeters(p, destination) - p.acc <= AT_STOP_M;
  if (nearDest || (arr && now - arr > ARRIVED_MS)) {
    return { ...base, progress: 1, remaining: '', phase: 'arrived', title: 'Framme', sub: destination?.name ? `Vid ${destination.name}` : '', tone: '', current: parts.length };
  }
  if (missedStatus(trip, fix, now) === 'missed') {
    const r = trip.rides[0];
    return { ...base, phase: 'missed', title: `Du hann inte med ${r.label} kl. ${r.time}`, sub: 'Här är nya förslag från där du står.', tone: 'bad', current: 0 };
  }

  // The part the clock says we are in; the first ride is not over until it has left.
  let i = parts.findIndex((q) => q.end > now);
  if (i < 0) i = parts.length - 1;
  const part = parts[i];
  const nextRide = parts.slice(i).find((q) => q.type === 'ride');
  const ridesBefore = parts.slice(0, i).some((q) => q.type === 'ride');

  if (part.type === 'ride' && part.start <= now) {
    // On board: stops left, from the position if there is one, else from the clock.
    const stops = part.stops.length >= 2 ? part.stops : [part.from, part.to];
    let at = 0;
    if (p) {
      let best = Infinity;
      stops.forEach((st, k) => { const d = distanceMeters(p, st); if (d < best) { best = d; at = k; } });
    } else {
      at = Math.floor(((now - part.start) / (part.end - part.start)) * (stops.length - 1));
    }
    const left = Math.max(0, stops.length - 1 - at);
    const v = part.vehicle;
    const title = left > 1 ? `Kliv av om ${left} hållplatser` : left === 1 ? 'Kliv av vid nästa hållplats' : 'Kliv av här';
    return { ...base, phase: 'ride', title, sub: `${v.label}${part.direction ? ` mot ${part.direction}` : ''} · ${part.to.name} kl. ${hhmm(part.end)}`, tone: '', current: i };
  }

  if (!nextRide) {
    // The last walk to the destination.
    const d = p && destination ? distanceMeters(p, destination) * DETOUR : last.meters;
    return { ...base, phase: 'final', title: `Gå ${fmtM(d)} till målet`, sub: `Framme cirka ${hhmm(arr)}`, tone: '', current: i };
  }

  const label = nextRide.vehicle.label;
  const untilDep = nextRide.start - now;
  const stop = nextRide.from;
  const track = stop.track ? `, läge ${stop.track}` : '';
  if (ridesBefore) {
    return { ...base, phase: 'change', title: `Byte: ${goesIn(label, untilDep)}`, sub: `${stop.name}${track}`, tone: '', current: i };
  }
  if (p && distanceMeters(p, stop) - p.acc <= AT_STOP_M) {
    return { ...base, phase: 'atstop', title: goesIn(label, untilDep), sub: `Du är vid ${stop.name}${track}`, tone: '', current: i };
  }
  if (now < dep) {
    return { ...base, phase: 'before', title: `Gå om ${inText(dep - now)}`, sub: `till ${stop.name}${p ? `, ${fmtM(distanceMeters(p, stop) * DETOUR)}` : ''}`, tone: '', current: -1 };
  }
  if (!p) {
    return { ...base, phase: 'walk', title: goesIn(label, untilDep), sub: `från ${stop.name}${track}`, tone: '', current: i };
  }
  // Walking to the stop: will the walk make it?
  const meters = distanceMeters(p, stop) * DETOUR;
  const margin = untilDep / 1000 - meters / WALK_MS;
  if (margin >= HURRY_S) {
    return { ...base, phase: 'walk', title: goesIn(label, untilDep), sub: `${fmtM(meters)} kvar till ${stop.name} · du hinner`, tone: '', current: i };
  }
  return {
    ...base,
    phase: 'hurry',
    title: `Skynda: ${goesIn(label, untilDep)}`,
    sub: `${fmtM(meters)} kvar till ${stop.name} · ${margin >= 0 ? 'liten marginal' : 'det blir knappt'}`,
    tone: 'warn',
    current: i,
  };
}

/** From a fresh search, the next departure with the missed line and the fastest other way. */
export function alternatives(missedLabel, trips) {
  const out = [];
  const same = trips.find((t) => t.vehicles[0]?.label === missedLabel);
  if (same) out.push({ trip: same, why: `Nästa ${missedLabel}` });
  const fastest = [...trips].sort((a, b) => a.arr - b.arr)[0];
  if (fastest && fastest !== same) out.push({ trip: fastest, why: 'Snabbast' });
  return out;
}

