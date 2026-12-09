// Small line icons for the means of transport (F-038), drawn in the text colour.
// Decorative: the mode is always also in words (visible or for screen readers).

const svg = (paths) => `<svg class="mode-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${paths}</svg>`;
const S = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';

export const ICONS = {
  bus: svg(`<rect x="4" y="3" width="16" height="13" rx="2.5" ${S}/><path d="M4 9.5h16" ${S}/><circle cx="8" cy="19" r="1.7" fill="currentColor"/><circle cx="16" cy="19" r="1.7" fill="currentColor"/>`),
  train: svg(`<path d="M8 3h8a3 3 0 0 1 3 3v8a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a3 3 0 0 1 3-3z" ${S}/><path d="M5 9h14M8.5 16l-2.5 4M15.5 16l2.5 4M4 21h16" ${S}/>`),
  tram: svg(`<path d="M9 3h6M12 3v3" ${S}/><rect x="6" y="6" width="12" height="11" rx="3" ${S}/><path d="M6 11h12M8 21l2-4M16 21l-2-4" ${S}/>`),
  metro: svg(`<circle cx="12" cy="12" r="9" ${S}/><path d="M8 16V8l4 5 4-5v8" ${S}/>`),
  boat: svg(`<path d="M4 15l2 5h12l2-5H4zM6 15V9h12v6M12 9V4" ${S}/>`),
  walk: svg(`<circle cx="13" cy="4.5" r="1.8" fill="currentColor"/><path d="M10 21l2-6 3 3v3M9.5 12l1.5-4 3 1 2 3M11 8l-3 2v3" ${S}/>`),
  taxi: svg(`<path d="M5 16v-4l2-5h10l2 5v4H5zM5 12h14M7 19v-3M17 19v-3M10 4h4" ${S}/>`),
  other: svg(`<circle cx="12" cy="12" r="8" ${S}/>`),
};

export const icon = (kind) => ICONS[kind] || ICONS.other;
