// Shared trips (F-072) and riding together (F-073). A trip is shared as a link whose part
// after # holds the rides: the browser never sends that part to a server, so nothing is
// stored anywhere. The receiver's own trip is planned around the locked rides from the
// pieces Trafiklab gives (to the first shared stop in time, the shared buses, on to their
// own destination) and joined into one ResRobot-shaped trip. No DOM here.

import { toArray, toDate, hhmm, vehicle, distanceMeters, departure, cleanStop } from './trips.js';

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const place = (p) => p && typeof p.n === 'string' && p.n.length <= 80 && Number.isFinite(p.a) && Number.isFinite(p.o)
  && Math.abs(p.a) <= 90 && Math.abs(p.o) <= 180;

/**
 * A shared trip, version 1:
 * { v: 1, r: [{ l: 'Buss 11', n: '11', op: 'UL', d: '2026-12-11', t: '16:51', at: '17:18',
 *   f: { n, a, o, t? }, e: { n, a, o }, dir?, k: 1|0 (locked) }], to?: { n, a, o } }.
 */
export function validShared(s) {
  return !!s && s.v === 1 && Array.isArray(s.r) && s.r.length >= 1 && s.r.length <= 8
    && s.r.every((r) => r && typeof r.l === 'string' && r.l.length <= 40 && typeof r.n === 'string' && r.n.length <= 12
      && YMD.test(r.d || '') && HM.test(r.t || '') && HM.test(r.at || '') && place(r.f) && place(r.e)
      && (r.f.t === undefined || (typeof r.f.t === 'string' && r.f.t.length <= 6))
      && (r.dir === undefined || (typeof r.dir === 'string' && r.dir.length <= 80))
      && (r.op === undefined || (typeof r.op === 'string' && r.op.length <= 40))
      && (r.k === 0 || r.k === 1))
    && (s.to === undefined || place(s.to));
}

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export function encodeShare(s) {
  return b64url(new TextEncoder().encode(JSON.stringify(s)));
}
/** The shared trip from a link's fragment text, or null when it is not one. */
export function decodeShare(text) {
  try {
    if (typeof text !== 'string' || text.length > 6000) return null;
    const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    const s = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    return validShared(s) ? s : null;
  } catch {
    return null;
  }
}

const round5 = (x) => Math.round(x * 100000) / 100000;
const at = (p) => ({ n: p.name || '', a: round5(p.lat), o: round5(p.lon) });

/**
 * A trip's rides as a shared trip. `locked`: the indexes (among the rides) to ride together;
 * `to`: { name, lat, lon } to include the destination (Q49), else none. `dateOf(ms)` and
 * `hmOf(ms)` give the Swedish date and time of a moment.
 */
export function shareFromTrip(trip, { locked, to = null, dateOf, hmOf }) {
  const rides = (trip.parts || []).filter((p) => p.type === 'ride' && Number.isFinite(p.from?.lat) && Number.isFinite(p.to?.lat));
  const s = {
    v: 1,
    r: rides.map((p, i) => {
      const planned = p.planned ? p.planned.getTime() : p.start - (p.late || 0) * 60000; // the timetable's, also when early
      const r = { l: p.vehicle.label, n: p.vehicle.line || '', d: dateOf(planned), t: hmOf(planned), at: hmOf(p.end), f: at(p.from), e: at(p.to), k: locked.has(i) ? 1 : 0 };
      if (p.from.track) r.f.t = String(p.from.track).slice(0, 6);
      if (p.direction) r.dir = String(p.direction).slice(0, 80);
      if (p.vehicle.operator) r.op = String(p.vehicle.operator).slice(0, 40);
      return r;
    }),
  };
  if (to && Number.isFinite(to.lat)) s.to = { n: String(to.name || '').slice(0, 80), a: round5(to.lat), o: round5(to.lon) };
  return s;
}

/** Runs of locked rides that follow each other: [[0, 1], [3]] (indexes into s.r). */
export function blocksOf(rides) {
  const out = [];
  rides.forEach((r, i) => {
    if (!r.k) return;
    const last = out[out.length - 1];
    if (last && last[last.length - 1] === i - 1) last.push(i);
    else out.push([i]);
  });
  return out;
}

// ---------- Raw ResRobot legs ----------
const isRide = (leg) => leg && leg.type !== 'WALK' && leg.type !== 'TRSF';
// Realtime when given, with the rollover past midnight (as trips.js reads it).
export const legDep = (leg) => departure(leg?.Origin);
export const legArr = (leg) => departure(leg?.Destination);
const legsOf = (trip) => toArray(trip?.legs || trip?.LegList?.Leg);
const firstRide = (trip) => legsOf(trip).find(isRide);
const lastLeg = (trip) => legsOf(trip).at(-1);

/**
 * The shared buses of a block in a search's trips: the trip's rides from the one that matches
 * the block's first ride (line, and planned time when `exact`) on, as many as the block has,
 * each the same line. Not before `earliest` (ms). → { legs (the rides and any walk between
 * them), dep, arr, exact } or null; the earliest that fits.
 */
export function matchBlock(trips, block, { earliest = 0, exact = true } = {}) {
  let best = null;
  for (const t of trips || []) {
    const legs = legsOf(t);
    const rides = legs.map((l, i) => [l, i]).filter(([l]) => isRide(l));
    for (let k = 0; k + block.length <= rides.length; k++) {
      const fits = block.every((r, j) => {
        const leg = rides[k + j][0];
        if (vehicle(leg).label !== r.l) return false;
        return !exact || (hhmm(leg.Origin?.time) === r.t && (leg.Origin?.date || r.d) === r.d);
      });
      if (!fits) continue;
      const a = rides[k][1];
      const b = rides[k + block.length - 1][1];
      const dep = legDep(legs[a]);
      if (!dep || dep < earliest) continue;
      if (!best || dep < best.dep) best = { legs: legs.slice(a, b + 1), dep, arr: legArr(legs[b]), exact };
    }
  }
  return best;
}

/** The trip arriving last, at or before `by` (ms), that leaves at `from` (ms) or later. */
export function pickArriveBy(trips, by, from = 0) {
  let best = null;
  for (const t of trips || []) {
    const leave = legDep(legsOf(t)[0]);
    const arrive = legArr(lastLeg(t));
    if (!leave || !arrive || arrive > by || leave < from - 60000) continue;
    if (!best || arrive > best.arrive || (+arrive === +best.arrive && leave > best.leave)) best = { trip: t, leave, arrive };
  }
  return best?.trip || null;
}

/** The trip that arrives first among those leaving at `from` (ms) or later. */
export function pickFirstAfter(trips, from) {
  let best = null;
  for (const t of trips || []) {
    const leave = legDep(legsOf(t)[0]);
    const arrive = legArr(lastLeg(t));
    if (!leave || !arrive || leave < from - 60000) continue;
    if (!best || arrive < best.arrive) best = { trip: t, arrive };
  }
  return best?.trip || null;
}

/** A trip's legs without a short walk at the start or the end (to or from a shared stop). */
export function trimWalks(trip, { start = false, end = false, maxM = 120 } = {}) {
  const legs = [...legsOf(trip)];
  const short = (l) => l && !isRide(l) && (Number(l.dist) || 0) <= maxM;
  if (start) while (legs.length && short(legs[0])) legs.shift();
  if (end) while (legs.length && short(legs.at(-1))) legs.pop();
  return legs;
}

/** Close enough to need no search between two places (you walk). */
export const NEAR_M = 150;
export const near = (a, b) => !!a && !!b && distanceMeters(a, b) <= NEAR_M;
export { firstRide };

/** When a shared ride leaves and arrives, by the timetable: [dep, arr] in ms (arrival past midnight). */
export function sharedTimes(r) {
  const dep = toDate(r.d, `${r.t}:00`);
  let arr = toDate(r.d, `${r.at}:00`);
  if (!dep || !arr) return [0, 0];
  if (arr < dep) arr = new Date(arr.getTime() + 86400000);
  return [dep.getTime(), arr.getTime()];
}

/**
 * F-091: where a ride stops by the timetable: [{ n: name, ms }], its ends included. Two rides
 * on the same line that stop at the same place at the same planned time are the same vehicle.
 */
export function rideStops(leg) {
  const out = [];
  const add = (name, d) => { if (name && d) out.push({ n: cleanStop(name), ms: d.getTime() }); };
  add(leg?.Origin?.name, toDate(leg?.Origin?.date, leg?.Origin?.time));
  for (const st of toArray(leg?.Stops?.Stop)) add(st.name, toDate(st.depDate || st.arrDate, st.depTime || st.arrTime));
  add(leg?.Destination?.name, toDate(leg?.Destination?.date, leg?.Destination?.time));
  return out;
}
export function sameRide(leg, label, ref, dir = '') {
  if (!isRide(leg) || vehicle(leg).label !== label) return false;
  // The same line the other way can meet it at a hub at the same minute: not the same bus.
  if (dir && leg.direction && cleanStop(leg.direction) !== dir) return false;
  return rideStops(leg).some((a) => ref.some((b) => a.n === b.n && Math.abs(a.ms - b.ms) <= 60000));
}
/**
 * F-091: the first trip in a search that rides the given vehicle (its label and stops with
 * times) → { trip, before: the legs up to it, ride, after: the legs after it }, or null.
 */
export function withSameRide(trips, label, ref, { from = 0, dir = '' } = {}) {
  // B-051: of the trips that ride it, the one that leaves latest (the least waiting for it),
  // then the fewest rides before it; not simply the first one in the answer.
  let best = null;
  for (const t of trips || []) {
    const legs = legsOf(t);
    const leave = legDep(legs[0])?.getTime() || 0;
    if (from && leave < from - 60000) continue;
    const k = legs.findIndex((l) => sameRide(l, label, ref, dir));
    if (k < 0) continue;
    const rides = legs.slice(0, k).filter(isRide).length;
    if (!best || leave > best.leave || (leave === best.leave && rides < best.rides)) {
      best = { trip: t, before: legs.slice(0, k), ride: legs[k], after: legs.slice(k + 1), leave, rides };
    }
  }
  return best && { trip: best.trip, before: best.before, ride: best.ride, after: best.after };
}

/**
 * The shared bus taken from further back on its route (F-073): in a search from your place,
 * a ride on the same line that passes the shared stop at the shared time is the same vehicle.
 * → the trip's legs up to and with that ride, or null.
 */
export function sameVehicleFrom(trips, r) {
  for (const t of trips || []) {
    const legs = legsOf(t);
    const k = legs.findIndex((l) => isRide(l) && vehicle(l).label === r.l
      && toArray(l.Stops?.Stop).some((st) => cleanStop(st.name) === r.f.n && hhmm(st.depTime || st.arrTime) === r.t && (!st.depDate || st.depDate === r.d)));
    if (k >= 0) return legs.slice(0, k + 1);
  }
  return null;
}
