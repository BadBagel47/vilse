# vilse – Backlog

## Proposed runs

Snapshot 2026-12-09. Prioritised for: what the owner asked for, most visible first.

- **A** – strong model, high level – Better view of trip alternatives
  - D-016 – Timeline bar per alternative in the list, and the transfer time and line names on the map.
  - Question: which parts? Rec: timeline bar + transfer label + line names on the map; not all alternatives on the map at once (cluttered on a phone).
- **B** – standard model, medium level – Button to buy a UL ticket
  - F-017 – "Köp biljett i UL-appen" on UL trips: opens the UL app on Android (or Google Play if missing), the App Store page on iPhone.
  - Question: worth it even though it cannot open the ticket screen directly? Rec: yes, a small button only on UL trips.
- **C** – standard model, medium level – Bus colours like the real buses – waits for the colour table (being researched) and agent access to vilse-api
  - F-015 – Real bus colours for all regions (decided 2026-12-09); the table is shown to the owner before building.

## Features

| ID | Priority | Status | Description |
|---|---|---|---|
| F-015 | Medium | Pågår 2026-12-09 (claude/fervent-gates-dnpg3s): research | Bus colours like the real buses: in Uppsala (UL) city buses are green and regional buses yellow (owner, 2026-12-09). ResRobot has no colour or city/regional field as far as known (`catCode` 7 / "Länstrafik - Buss" for both); likely rule: UL line number 1–99 city (green), 100+ regional (yellow), recognised via `Product.operator`/`operatorCode`. Verify the fields in a real answer first (needs agent access to vilse-api, requested from INFRA). Question: only UL, or other regions' colours too? |
| D-016 | Medium | Pågår 2026-12-09 (claude/fervent-gates-dnpg3s) | Better way to show trip alternatives (owner, 2026-12-09: "se tid för bytet på kartan, eller ett bättre sätt att visualisera resealternativ"). Proposal: (1) a timeline bar per alternative in the list (walk, each vehicle in its colour, waits/transfers as gaps, lengths in proportion to time); (2) on the map, a small label at each transfer ("Byte 7 min") and the line name on each vehicle leg; (3) optionally all alternatives on the map at once, faint, the chosen one strong. Design choices for the owner. |
| F-017 | Medium | Pågår 2026-12-09 (claude/fervent-gates-dnpg3s) | "Köp biljett" for UL trips: open the UL app (owner, 2026-12-09). Investigated 2026-12-09: UL publishes no deep link to the ticket screen (no app links/universal links on ul.se, no documented URL scheme); the app is `se.ul.app` (Android) and id885812551 (iOS). Possible: on Android open the app itself (intent with fallback to Google Play), on iPhone the App Store page; the user then taps Biljett → Köp biljett. A direct link to the ticket screen would need UL. |
| F-009 | Low | Parked | Choose departure time |
| F-010 | Low | Parked | Search by address |
| F-011 | Low | Parked | Save favourite places |
| F-012 | Low | Parked | Real-time delays |

## Bugs

None open.

## Done

| ID | Description | Done |
|---|---|---|
| F-001 | Full-screen map (Leaflet + OpenStreetMap), mobile first | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
| F-002 | Own position via geo-kit as a dot on the map | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
| F-003 | Tap the map to set the destination; a new tap moves it | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
| F-005 | Steps of a trip (walk X m to stop, take line N at HH:MM towards …, change at …, walk to destination) and the route drawn on the map as far as the data allows | 2026-12-08; 2026-12-09 tried by the owner with a real trip (Buss 9 + 10 in Uppsala): steps, stops, transfer time and route look right |
| F-006 | Clear error messages: no GPS, no trip found, network error | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
| B-001 | The Worker passed ResRobot's answer through unchanged also on errors (could echo the key); now only `{ errorCode }` (or `upstream_error`) is passed on. Raised by INFRA | 2026-12-08, unit-tested; not yet with real data |
| B-002 | "Publish app" failed on every push after Pages switched to deploy from branch `main`; replaced by a test-only workflow (owner chose to keep branch deploy) | 2026-12-09 |
| F-004 | Trips from ResRobot v2.1 (coordinates, depart now, format=json): 2–3 options with departure, arrival, travel time, transfers | 2026-12-09, tried by the owner on the phone with real trips |
| F-007 | Cloudflare Worker with the Trafiklab key as a secret, forwarding only trip planning requests | 2026-12-09, tried by the owner on the phone with real trips |
| F-008 | Host the app on GitHub Pages | 2026-12-09, tried by the owner on the phone with real trips |
| F-013 | Worker on vilse-api.trythis.one behind the Sweden-only rule: `workers_dev = false`, `preview_urls = false`, no routes (INFRA connects the address after the first deploy, INFRA F-028), fixed address in `js/config.js`, CORS only `https://badbagel47.github.io`. From INFRA's review 2026-12-08 | 2026-12-09, tried by the owner on the phone with real trips |
| F-014 | Deploy the Worker with Cloudflare Workers Builds (Git connection, root directory `worker/`, shared build token) instead of GitHub Actions; `TRAFIKLAB_KEY` set by the owner as a Worker secret in Cloudflare; remove `deploy-worker.yml` and the `workflow_run` trigger. Post-deploy check via BadBagel47/trythis-status (ask INFRA). From INFRA's review 2026-12-08 | 2026-12-09, tried by the owner on the phone with real trips |
