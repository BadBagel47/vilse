// The live trip view (D-035): where the traveller is in the trip and what to do now.
// Pure: trip parts (trips.js buildParts), a GPS fix and the time in, texts out. No DOM.
import { distanceMeters, distanceToPath, missedStatus, AT_STOP_M, MAX_ACCURACY_M } from './trips.js';

const WALK_MS = 1.3;     // walking speed, metres per second (about 4.7 km/h)
const DETOUR = 1.25;     // streets are longer than the straight line
const HURRY_S = 60;      // less margin than this: "Skynda"
const ARRIVED_MS = 120000;     // without a position: arrived this long after arrival
const ARRIVED_LATE_MS = 900000; // with a position that never reaches the pin: give up after 15 min
const ON_RIDE_M = 150;          // off the ride's line by more than this: not on board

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
export function liveStatus(trip, fix, now = new Date(), { missed = false } = {}) {
  const parts = trip.parts || [];
  const dep = trip.dep;
  // Realtime arrival where there is one (the last part's end), else the planned time.
  const arr = parts[parts.length - 1]?.end || trip.arr;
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
  if (nearDest || (arr && now - arr > (p ? ARRIVED_LATE_MS : ARRIVED_MS))) {
    return { ...base, progress: 1, remaining: '', phase: 'arrived', title: 'Framme', action: 'Framme', sub: destination?.name ? `Vid ${destination.name}` : '', tone: '', current: parts.length };
  }
  // Once missed, it stays missed until the traveller switches or ends (the app passes `missed`).
  if (missed || missedStatus(trip, fix, now) === 'missed') {
    const r = trip.rides[0];
    return { ...base, phase: 'missed', title: `Du hann inte med ${r.label} kl. ${r.time}`, action: `Du hann inte med ${r.label} kl. ${r.time}`, sub: 'Här är nya förslag från där du står.', tone: 'bad', current: 0 };
  }

  // The part the clock says we are in; the first ride is not over until it has left.
  let i = parts.findIndex((q) => q.end > now);
  if (i < 0) i = parts.length - 1;
  const part = parts[i];
  const nextRide = parts.slice(i).find((q) => q.type === 'ride');
  const ridesBefore = parts.slice(0, i).some((q) => q.type === 'ride');

  if (part.type === 'ride' && part.start <= now) {
    const v = part.vehicle;
    const ridesEarlier = parts.slice(0, i).some((q) => q.type === 'ride');
    const near = (pt) => p && distanceMeters(p, pt) - p.acc <= AT_STOP_M;
    const line = part.stops.length >= 2 ? part.stops : [part.from, part.to];
    // The clock says the vehicle has left, but the position says otherwise: still waiting
    // at the stop (it is late), or not yet there (hurry, within the grace minute).
    if (p && near(part.from)) {
      return { ...base, phase: ridesEarlier ? 'change' : 'atstop', title: `${ridesEarlier ? 'Byte: ' : ''}${v.label} går nu`, action: `${ridesEarlier ? 'Byt till' : 'Ta'} ${v.label}`, untilMs: 0, sub: `Du är vid ${part.from.name}${part.from.track ? `, läge ${part.from.track}` : ''}`, tone: '', current: i };
    }
    if (p && distanceToPath(p, line) - p.acc > ON_RIDE_M && !ridesEarlier) {
      return { ...base, phase: 'hurry', title: `Skynda: ${v.label} går nu`, action: `Skynda till ${part.from.name}`, untilMs: 0, sub: `${fmtM(distanceMeters(p, part.from) * DETOUR)} kvar till ${part.from.name}`, tone: 'warn', current: i };
    }
    const sub = `${v.label}${part.direction ? ` mot ${part.direction}` : ''} · ${part.to.name} kl. ${hhmm(part.end)}`;
    if (part.stops.length < 2) {
      // No stop list: name the stop instead of counting.
      // Without stops, "next stop" is only known in the last couple of minutes.
      const soon = part.end - now < 120000;
      return { ...base, phase: 'ride', title: `Kliv av vid ${part.to.name}`, action: `Kliv av vid ${part.to.name}`, untilMs: part.end - now, sub, tone: '', current: i, left: soon ? 1 : 2, alight: part.to.name };
    }
    // On board: count from the last stop passed (by position), else by the clock.
    const stops = part.stops;
    let passed = 0;
    if (p) {
      let best = Infinity;
      for (let k = 0; k < stops.length - 1; k++) {
        const d = distanceToPath(p, [stops[k], stops[k + 1]]);
        if (d < best) { best = d; passed = k; }
      }
      if (near(stops[passed + 1])) passed += 1;
    } else {
      passed = Math.floor(((now - part.start) / (part.end - part.start)) * (stops.length - 1));
    }
    const left = Math.max(0, stops.length - 1 - passed);
    const title = left > 1 ? `Kliv av om ${left} hållplatser` : left === 1 ? 'Kliv av vid nästa hållplats' : 'Kliv av här';
    // F-087: the box counts stops (Q43), the line under the title says when, also in minutes.
    const untilOff = part.end - now;
    const subIn = Math.ceil(untilOff / 60000) > 0 ? `${sub}, om ${inText(untilOff)}` : sub;
    // F-088: `passed` is the index in part.stops of the last stop passed, for the stop list.
    return { ...base, phase: 'ride', title, action: title, sub: subIn, tone: '', current: i, left, alight: part.to.name, passed };
  }

  if (!nextRide) {
    // The last walk to the destination.
    const d = p && destination ? distanceMeters(p, destination) * DETOUR : last.meters;
    return { ...base, phase: 'final', title: `Gå ${fmtM(d)} till målet`, action: `Gå ${fmtM(d)} till målet`, sub: `Framme cirka ${hhmm(arr)}`, tone: '', current: i };
  }

  const label = nextRide.vehicle.label;
  const untilDep = nextRide.start - now;
  const stop = nextRide.from;
  const track = stop.track ? `, läge ${stop.track}` : '';
  if (ridesBefore) {
    return { ...base, phase: 'change', title: `Byte: ${goesIn(label, untilDep)}`, action: `Byt till ${label}`, untilMs: untilDep, sub: `${stop.name}${track}`, tone: '', current: i };
  }
  if (p && distanceMeters(p, stop) - p.acc <= AT_STOP_M) {
    return { ...base, phase: 'atstop', title: goesIn(label, untilDep), action: `Ta ${label}`, untilMs: untilDep, sub: `Du är vid ${stop.name}${track}`, tone: '', current: i };
  }
  if (now < dep) {
    return { ...base, phase: 'before', title: `Gå om ${inText(dep - now)}`, action: `Gå till ${stop.name}`, untilMs: dep - now, sub: `${label} går ${hhmm(nextRide.start)}${track}${p ? ` · ${fmtM(distanceMeters(p, stop) * DETOUR)}` : ''}`, tone: '', current: -1 };
  }
  if (!p) {
    return { ...base, phase: 'walk', title: goesIn(label, untilDep), action: `Gå till ${stop.name}`, untilMs: untilDep, sub: `${label} från ${stop.name}${track}`, tone: '', current: i };
  }
  // Walking to the stop: will the walk make it?
  const meters = distanceMeters(p, stop) * DETOUR;
  const margin = untilDep / 1000 - meters / WALK_MS;
  if (margin >= HURRY_S) {
    return { ...base, phase: 'walk', title: goesIn(label, untilDep), action: `Gå till ${stop.name}`, untilMs: untilDep, sub: `${label} · ${fmtM(meters)} kvar · du hinner`, tone: '', current: i };
  }
  return {
    ...base,
    phase: 'hurry',
    title: `Skynda: ${goesIn(label, untilDep)}`,
    action: `Skynda till ${stop.name}`,
    untilMs: untilDep,
    sub: `${label} · ${fmtM(meters)} kvar · ${margin >= 0 ? 'liten marginal' : 'det blir knappt'}`,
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

