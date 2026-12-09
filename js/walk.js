// Walking routes along the streets (F-028), found in the browser from the walking-graph
// tiles in data/walk/ (built from OpenStreetMap by tools/walk/build.py). No outside
// service sees where anyone walks. Data © OpenStreetMap contributors, ODbL.
// The graph code has no DOM and can be tested in Node; loading uses fetch().

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
export function dist(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Tile edge [a, b, metres, flat delta-coded coordinates] → { a, b, len, pts: [{lat, lon}] }. */
export function decodeEdge([a, b, len, flat], scale = 100000) {
  const pts = [];
  let lat = 0;
  let lon = 0;
  for (let i = 0; i < flat.length; i += 2) {
    lat += flat[i];
    lon += flat[i + 1];
    pts.push({ lat: lat / scale, lon: lon / scale });
  }
  return { a, b, len, pts };
}

// Metres from p to the segment a–b, and where along it (0–1), on a flat local projection.
function project(p, a, b) {
  const k = Math.cos(rad(p.lat));
  const ax = (a.lon - p.lon) * k * 111320; const ay = (a.lat - p.lat) * 110540;
  const bx = (b.lon - p.lon) * k * 111320; const by = (b.lat - p.lat) * 110540;
  const dx = bx - ax; const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
  return { d: Math.hypot(ax + t * dx, ay + t * dy), t };
}

/** A graph from decoded edges: adjacency by node number. */
export function buildGraph(edges) {
  const adj = new Map();
  const add = (from, e) => {
    if (!adj.has(from)) adj.set(from, []);
    adj.get(from).push(e);
  };
  for (const e of edges) {
    add(e.a, { to: e.b, len: e.len, pts: e.pts });
    add(e.b, { to: e.a, len: e.len, pts: [...e.pts].reverse() });
  }
  return { adj, edges };
}

// The nearest point on any edge, within maxM metres: { edge, i (segment), t, d, at }.
function snap(graph, p, maxM) {
  let best = null;
  for (const e of graph.edges) {
    for (let i = 1; i < e.pts.length; i++) {
      const r = project(p, e.pts[i - 1], e.pts[i]);
      if (r.d <= maxM && (!best || r.d < best.d)) best = { edge: e, i, t: r.t, d: r.d };
    }
  }
  if (!best) return null;
  const a = best.edge.pts[best.i - 1];
  const b = best.edge.pts[best.i];
  best.at = { lat: a.lat + (b.lat - a.lat) * best.t, lon: a.lon + (b.lon - a.lon) * best.t };
  return best;
}

// A small binary heap on f.
class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(x) {
    const a = this.a;
    a.push(x);
    for (let i = a.length - 1; i > 0;) {
      const p = (i - 1) >> 1;
      if (a[p].f <= a[i].f) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1; const r = l + 1;
        let m = i;
        if (l < a.length && a[l].f < a[m].f) m = l;
        if (r < a.length && a[r].f < a[m].f) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

function pathLen(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]);
  return s;
}

/**
 * The walking route from `from` to `to` as points, or null if there is none in the graph
 * (then the caller keeps the straight line). Both ends snap to the nearest path within
 * maxSnap metres; the route starts and ends at the given points.
 */
export function route(graph, from, to, { maxSnap = 150 } = {}) {
  const s = snap(graph, from, maxSnap);
  const g = snap(graph, to, maxSnap);
  if (!s || !g) return null;
  if (s.edge === g.edge) {
    // Same street: walk straight along it.
    const [i0, i1] = s.i <= g.i ? [s, g] : [g, s];
    const mid = i0.edge.pts.slice(i0.i, i1.i);
    const pts = [s.at, ...(s.i <= g.i ? mid : mid.reverse()), g.at];
    return [from, ...pts, to];
  }
  // Virtual start and end nodes on their edges, joined to the edge's two ends.
  const START = -1;
  const GOAL = -2;
  const extra = new Map();
  const link = (node, edgeEnd, pts) => {
    if (!extra.has(node)) extra.set(node, []);
    extra.get(node).push({ to: edgeEnd, len: pathLen(pts), pts });
  };
  const sPtsToA = [s.at, ...s.edge.pts.slice(0, s.i).reverse()];
  const sPtsToB = [s.at, ...s.edge.pts.slice(s.i)];
  link(START, s.edge.a, sPtsToA);
  link(START, s.edge.b, sPtsToB);
  const gFromA = [...g.edge.pts.slice(0, g.i), g.at];
  const gFromB = [...g.edge.pts.slice(g.i).reverse(), g.at];
  const toGoal = new Map([[g.edge.a, gFromA], [g.edge.b, gFromB]]);

  // A* over the graph; the straight distance to the goal never overestimates.
  const h = (pt) => dist(pt, g.at);
  const nodePt = new Map();
  const best = new Map([[START, 0]]);
  const prev = new Map();
  const open = new Heap();
  open.push({ node: START, f: h(s.at), g: 0, pt: s.at });
  let found = null;
  let steps = 0;
  while (open.size && steps++ < 200000) {
    const cur = open.pop();
    if (cur.node === GOAL) { found = cur; break; }
    if (cur.g > (best.get(cur.node) ?? Infinity)) continue;
    const outs = [...(cur.node === START ? extra.get(START) : graph.adj.get(cur.node) || [])];
    if (toGoal.has(cur.node)) {
      const pts = toGoal.get(cur.node);
      outs.push({ to: GOAL, len: pathLen(pts), pts });
    }
    for (const e of outs) {
      const ng = cur.g + e.len;
      if (ng < (best.get(e.to) ?? Infinity)) {
        best.set(e.to, ng);
        prev.set(e.to, { from: cur.node, pts: e.pts });
        const pt = e.pts[e.pts.length - 1];
        nodePt.set(e.to, pt);
        open.push({ node: e.to, g: ng, f: ng + h(pt), pt });
      }
    }
  }
  if (!found) return null;
  const parts = [];
  for (let n = GOAL; n !== START;) {
    const p = prev.get(n);
    parts.unshift(p.pts);
    n = p.from;
  }
  const pts = [from];
  for (const part of parts) pts.push(...part);
  pts.push(to);
  return pts;
}

// ---------- Loading tiles ----------
const tileCache = new Map();
let metaPromise = null;

async function getMeta(base) {
  if (!metaPromise) {
    metaPromise = fetch(new URL('data/walk/meta.json', base)).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  }
  return metaPromise;
}

async function getTile(base, row, col) {
  const key = `${row}/${col}`;
  if (!tileCache.has(key)) {
    tileCache.set(key, fetch(new URL(`data/walk/${key}.json`, base))
      .then((r) => (r.ok ? r.json() : { e: [] }))
      .catch(() => { tileCache.delete(key); return { e: [] }; }));
  }
  return tileCache.get(key);
}

/**
 * Walking route between two points along the streets, or null (outside the area, no data,
 * no path, or a detour so long it is likely wrong): then keep the straight line.
 */
export async function walkRoute(from, to, base = document.baseURI) {
  const meta = await getMeta(base);
  if (!meta) return null;
  const [w, s, e, n] = meta.bbox;
  const inside = (p) => p.lon >= w && p.lon <= e && p.lat >= s && p.lat <= n;
  if (!inside(from) || !inside(to)) return null;
  const straight = dist(from, to);
  if (straight > 5000) return null;
  // Tiles around both points, with a margin for detours.
  const m = Math.max(250, straight * 0.4) / 111000;
  const lat0 = Math.min(from.lat, to.lat) - m; const lat1 = Math.max(from.lat, to.lat) + m;
  const mLon = m / Math.cos(rad((from.lat + to.lat) / 2));
  const lon0 = Math.min(from.lon, to.lon) - mLon; const lon1 = Math.max(from.lon, to.lon) + mLon;
  const jobs = [];
  for (let r = Math.floor(lat0 / meta.tileLat); r <= Math.floor(lat1 / meta.tileLat); r++) {
    for (let c = Math.floor(lon0 / meta.tileLon); c <= Math.floor(lon1 / meta.tileLon); c++) jobs.push(getTile(base, r, c));
  }
  if (jobs.length > 40) return null;
  const tiles = await Promise.all(jobs);
  const seen = new Set();
  const edges = [];
  for (const t of tiles) {
    for (const raw of t.e || []) {
      const key = `${raw[0]}-${raw[1]}-${raw[2]}`;
      if (seen.has(key)) continue; // an edge crossing tiles is in each of them
      seen.add(key);
      edges.push(decodeEdge(raw, meta.scale));
    }
  }
  const pts = route(buildGraph(edges), from, to);
  if (!pts) return null;
  return pathLen(pts) > straight * 3 + 200 ? null : pts;
}
