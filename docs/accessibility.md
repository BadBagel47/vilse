# Accessibility check (F-053), 2026-12-09

How: axe-core 4 (rules WCAG 2.0/2.1 A and AA plus best practice) on the panel in eight
views – start, suggestions, trip list, trip details, departure board, live trip view,
settings, stops and lines – in light and dark mode, on a 360 × 780 phone screen in
Chromium; the same views with the text at 200 %; and a script listing visible controls
smaller than 44 px.

Result:
- axe: no violations in any of the eight views, light or dark.
- 200 % text: nothing runs off the side any more (fixed: "Nära dig" cards and headings
  wrap; times and minutes stay on one line).
- Touch targets: chips, link buttons and the panel's handle raised to 44 px. Radio buttons
  and checkboxes are 20 px but sit in labels 44 px or taller, which count as the target.
- Earlier rounds: focus is kept when a view redraws (timers, GPS), changes are read once
  through one live region, the panel's handle is a button with its height in words,
  moving the map is never the only way to do something.

Not checked: TalkBack and VoiceOver on a real phone (needs the owner's phone), Windows
High Contrast, and the map itself (Leaflet's markers are not reachable by keyboard by
design; every stop is also reachable through the search).
