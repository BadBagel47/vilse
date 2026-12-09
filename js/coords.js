// Reads a position from typed, pasted or shared text (F-022). Accepts the usual formats:
//   N 59° 51.123 E 017° 38.456        (degrees and decimal minutes, as on geocaching)
//   59°51'07.4"N 17°38'27.4"E         (degrees, minutes, seconds)
//   59.85205, 17.64093 / 59,85205 17,64093 / N 59.85205 E 17.64093
//   geo:59.85,17.64 and map links with @59.85,17.64 or q=59.85,17.64
// No DOM here.

const DEG = String.raw`\s*(?:°|º|deg|\s)\s*`;
const MIN = String.raw`\s*(?:'|′|’|\s)?\s*`;
const SEC = String.raw`\s*(?:"|″|”|''|\s)?\s*`;

const toNum = (s) => Number(String(s).replace(',', '.').replace(/^\+/, ''));
const sign = (hemi) => (/[SWsw]/.test(hemi || '') ? -1 : 1);
const west = (hemi) => (/[WVwv]/.test(hemi || '') ? -1 : 1);
// A hemisphere letter must stand on its own: not the end of a word like "Storgatan".
const NOT_LETTER = String.raw`(?<![A-Za-zÅÄÖåäöÉé])`;
const EAST_WEST = String.raw`[EWOÖVewoöv]`;
const SEP = String.raw`\s*[,;/]?\s*`;

function valid(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

// One coordinate part: degrees, optional minutes, optional seconds.
const PART = String.raw`(\d{1,3}(?:[.,]\d+)?)(?:${DEG}(\d{1,2}(?:[.,]\d+)?)(?:${MIN}(\d{1,2}(?:[.,]\d+)?)${SEC})?${MIN})?`;

function part(deg, min, sec) {
  let v = toNum(deg);
  if (min != null && !Number.isInteger(v)) return NaN; // 59.5° 30' makes no sense
  if (min != null) {
    const m = toNum(min);
    if (m >= 60) return NaN;
    v += m / 60;
  }
  if (sec != null) {
    const s = toNum(sec);
    if (s >= 60) return NaN;
    v += s / 3600;
  }
  return v;
}

const PATTERNS = [
  // Hemisphere letter first: N 59° 51.123 E 017° 38.456
  {
    re: new RegExp(String.raw`${NOT_LETTER}([NSns])\s*:?\s*${PART}\s*[°º]?${SEP}${NOT_LETTER}(${EAST_WEST})\s*:?\s*${PART}`),
    read: (m) => [sign(m[1]) * part(m[2], m[3], m[4]), west(m[5]) * part(m[6], m[7], m[8])],
  },
  // Hemisphere letter last: 59°51'07.4"N 17°38'27.4"E
  {
    re: new RegExp(String.raw`${PART}\s*[°º]?\s*([NSns])(?![A-Za-zÅÄÖåäö])${SEP}${PART}\s*[°º]?\s*(${EAST_WEST})(?![A-Za-zÅÄÖåäö])`),
    read: (m) => [sign(m[4]) * part(m[1], m[2], m[3]), west(m[8]) * part(m[5], m[6], m[7])],
  },
  // Google place links: the pin (!3d lat !4d lon) rather than the map centre after @
  {
    re: /!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/,
    read: (m) => [Number(m[1]), Number(m[2])],
  },
  // OpenStreetMap: mlat=59.85&mlon=17.64 or #map=15/59.85/17.64
  {
    re: /mlat=(-?\d{1,3}\.\d+)&mlon=(-?\d{1,3}\.\d+)/i,
    read: (m) => [Number(m[1]), Number(m[2])],
  },
  {
    re: /#map=\d{1,2}\/(-?\d{1,3}\.\d+)\/(-?\d{1,3}\.\d+)/,
    read: (m) => [Number(m[1]), Number(m[2])],
  },
  // Links: geo:59.85,17.64 · @59.85,17.64 · q=59.85,17.64 · ll=59.85,17.64
  {
    re: new RegExp(String.raw`(?:geo:|@|[?&](?:q|ll|query|destination|daddr)=)(-?\d{1,3}\.\d+)\s*(?:,|%2C)(?:\s|\+|%20)*(-?\d{1,3}\.\d+)`, 'i'),
    read: (m) => [Number(m[1]), Number(m[2])],
  },
  // Plain decimal degrees with point decimals: 59.85205, 17.64093 · +59.85205 17.64093° ·
  // Lat: 59.85205 Lon: 17.64093. At least three decimals, so "Storgatan 12.5, 3.14" is no position.
  {
    re: /(?<![\w.,])([-+]?\d{1,3}\.\d{3,})\s*°?\s*(?:[,;/]|\s)\s*(?:lon\w*\s*:?\s*|lng\s*:?\s*)?([-+]?\d{1,3}\.\d{3,})\s*°?(?![\d.])/i,
    read: (m) => [toNum(m[1]), toNum(m[2])],
  },
  // Decimal degrees with comma decimals: 59,85205 17,64093 · 59,85205; 17,64093 · 59,85205, 17,64093
  {
    re: /(?<![\w.,])([-+]?\d{1,3},\d{3,})\s*°?\s*(?:[;/]|,\s|\s)\s*([-+]?\d{1,3},\d{3,})\s*°?(?![\d,])/,
    read: (m) => [toNum(m[1]), toNum(m[2])],
  },
  // Four comma groups: 59,85205,17,64093
  {
    re: /(?<![\w.,])([-+]?\d{1,3}),(\d{3,}),([-+]?\d{1,3}),(\d{3,})(?![\d,])/,
    read: (m) => [toNum(`${m[1]}.${m[2]}`), toNum(`${m[3]}.${m[4]}`)],
  },
];

/** Returns { lat, lon } from text, or null if no position is found. */
export function parseCoords(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  for (const { re, read } of PATTERNS) {
    const m = re.exec(t);
    if (!m) continue;
    const [lat, lon] = read(m);
    if (valid(lat, lon)) return { lat, lon };
  }
  return null;
}

/** "N 59° 51.123 E 017° 38.456": how a position is shown back to the user. */
export function formatDDM({ lat, lon }) {
  const f = (v, pos, neg, width) => {
    const a = Math.abs(v);
    let d = Math.floor(a);
    let m = Math.round((a - d) * 60 * 1000) / 1000;
    if (m >= 60) { d += 1; m = 0; }
    return `${v < 0 ? neg : pos} ${String(d).padStart(width, '0')}° ${m.toFixed(3).padStart(6, '0')}`;
  };
  return `${f(lat, 'N', 'S', 2)} ${f(lon, 'E', 'W', 3)}`;
}

