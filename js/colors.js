// Colours for vehicles: the real bus colours per region where known (F-015), readable text
// on every colour and a casing that shows on every map ground (B-003). No DOM here.
// Sources and confidence per region: docs/bus-colours.md.

export const DARK = '#1b1f24';

/** Colours per kind of vehicle, used where the region's own colour is unknown. */
export const KIND_COLORS = {
  walk: '#6b7280', bus: '#dc2626', train: '#7c3aed', metro: '#2563eb',
  tram: '#ea580c', boat: '#0e7490', taxi: '#0f766e', other: '#0f766e',
};

const num = (line) => {
  const m = /^(\d+)/.exec(String(line || '').trim());
  return m ? Number(m[1]) : null;
};
// City lines have one or two digits, regional lines three (the usual Swedish numbering).
const byDigits = (city, regional) => (line) => {
  const n = num(line);
  if (n == null) return null;
  return n >= 100 ? regional : city;
};

const SL_BLUE = new Set([1, 2, 3, 4, 5, 6, 172, 173, 175, 176, 177, 178, 179, 471, 474, 670, 676, 677, 873, 875]);

// Matched on Product.operator (case and spacing ignored). UL, SL, Västtrafik and
// Skånetrafiken are names seen in Trafiklab's docs; the others are the authorities' own
// names and still to be checked against real answers.
const REGIONS = [
  { match: /^ul$/, color: byDigits('#57A639', '#F7B500') },
  { match: /^sl$/, color: (line) => (SL_BLUE.has(num(line)) ? '#0067B1' : '#D52B1E') },
  { match: /^västtrafik$/, color: () => '#0A6BB3' },
  { match: /^skånetrafiken$/, color: (line, name) => (/skåneexpressen/i.test(name || '') ? '#FFCC00' : byDigits('#3FA535', '#FFCC00')(line)) },
  { match: /östgötatrafiken/, color: () => '#E4572E' },
  { match: /kalmar|^klt$/, color: () => '#FFD200' },
  { match: /blekingetrafiken/, color: () => '#C8102E' },
  { match: /hallandstrafiken/, color: () => '#69B9E6' },
  { match: /värmlandstrafik/, color: () => '#FFD100' },
  { match: /örebro|^vl$|västmanland|svealandstrafiken/, color: () => '#1F4E9A' },
  { match: /dalatrafik/, color: () => '#D52B1E' },
  { match: /x-?trafik/, color: () => '#F8F32B' },
  { match: /kronoberg/, color: byDigits('#8DC63F', '#00703C') },
  { match: /sörmlandstrafiken/, color: () => '#009A44' },
  { match: /jämtland/, color: byDigits('#FFD400', '#D2232A') },
  { match: /gotland/, color: byDigits('#005BAC', '#FFD000') },
];

/** Colour of a vehicle: the region's bus colour if known, otherwise the colour for its kind. */
export function vehicleColor({ kind, operator, line, name }) {
  if (kind === 'bus' && operator) {
    const op = String(operator).toLowerCase().replace(/\s+/g, ' ').trim();
    const region = REGIONS.find((r) => r.match.test(op));
    const color = region?.color(line, name);
    if (color) return color;
  }
  return KIND_COLORS[kind] || KIND_COLORS.other;
}

function luminance(hex) {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}

/** WCAG contrast ratio between two #rrggbb colours. */
export function contrast(a, b) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

// APCA (WCAG 3 draft, 0.0.98G): closer to how small text on colour is really read.
// Positive = dark text on a light ground, negative = light text on a dark ground.
function apcaY(hex) {
  const v = [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.4);
  const y = 0.2126729 * v[0] + 0.7151522 * v[1] + 0.0721750 * v[2];
  return y < 0.022 ? y + (0.022 - y) ** 1.414 : y;
}
export function apca(text, bg) {
  const yt = apcaY(text);
  const yb = apcaY(bg);
  if (yb > yt) {
    const s = (yb ** 0.56 - yt ** 0.57) * 1.14;
    return s < 0.1 ? 0 : (s - 0.027) * 100;
  }
  const s = (yb ** 0.65 - yt ** 0.62) * 1.14;
  return s > -0.1 ? 0 : (s + 0.027) * 100;
}

export const MIN_LC = 60; // small bold labels (badges, map tags)
const MIN_WCAG = 4.5;

/** The text colour that reads best on a colour by APCA: white or dark. */
export const textOn = (hex) => (Math.abs(apca('#ffffff', hex)) >= Math.abs(apca(DARK, hex)) ? '#ffffff' : DARK);

function shade(hex, f) {
  // f < 0 darkens, f > 0 lightens, by mixing with black or white.
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const m = c.map((x) => Math.round(f < 0 ? x * (1 + f) : x + (255 - x) * f));
  return `#${m.map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Background and text for a label in a vehicle's colour (B-006): the text that reads best,
 * and the colour shaded a little (darker under white text, lighter under dark text) until
 * the text passes both WCAG 4.5:1 and APCA Lc 60. Map lines keep the real colour.
 */
export function labelColors(hex) {
  const text = textOn(hex);
  const dir = text === '#ffffff' ? -1 : 1;
  let bg = hex;
  for (let i = 1; i <= 20; i++) {
    if (contrast(bg, text) >= MIN_WCAG && Math.abs(apca(text, bg)) >= MIN_LC) break;
    bg = shade(hex, dir * i * 0.03);
  }
  return { bg, text };
}

/** A step dot needs a ring when it reaches less than 3:1 against the panel behind it. */
export const needsRing = (hex, panel = '#ffffff') => contrast(hex, panel) < 3;

export const DARK_PANEL = '#16191e';
