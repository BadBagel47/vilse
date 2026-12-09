# vilse – Backlog

## Proposed runs

Snapshot 2026-12-09. Run A (F-021), B (F-022) and D (B-003, F-015) were run 2026-12-09.

- **A** – strong model, high level – Share a destination to Vilse – waits for the owner's answer (what the Geocaching app's share text contains)
  - F-023 – Vilse installable on Android and in the share menu.
- Waiting: F-018 (real route, agent access), F-015 check against real answers (agent access), F-019 (Thunderforest, owner's answer), F-020 (live buses, owner's GTFS key).

## Features

| ID | Priority | Status | Description |
|---|---|---|---|
| F-015 | Medium | Built 2026-12-09; shades and operator names to be checked against real answers (needs agent access to vilse-api) | Bus colours like the real buses: in Uppsala (UL) city buses are green and regional buses yellow (owner, 2026-12-09). ResRobot has no colour or city/regional field as far as known (`catCode` 7 / "Länstrafik - Buss" for both); likely rule: UL line number 1–99 city (green), 100+ regional (yellow), recognised via `Product.operator`/`operatorCode`. Verify the fields in a real answer first (needs agent access to vilse-api, requested from INFRA). Question: only UL, or other regions' colours too? |
| F-018 | High | Proposed | Real route on the map instead of straight lines between stops: ResRobot v2.1 `trip` takes `poly=1` ("the exact route on a map", OpenAPI spec trafiklab/openApi-docs resrobot-v21.yaml). Worker adds `poly=1`; the app draws the polyline and falls back to the stops. Polyline format (HAFAS `Polyline.crd`, delta coding?) to be checked in a real answer: needs agent access to vilse-api. From owner 2026-12-09 ("färdväg") |
| F-019 | Medium | Stopped 2026-12-09: waits for owner (key question) | Thunderforest "Transport" map as a choice of map (owner got a key 2026-12-09). Shows lines and stops from OpenStreetMap; how up to date it is in Sweden is unknown, so try it as a switchable layer first. Key: in the tile address in the browser (visible to anyone) or behind the Worker; attribution "Maps © Thunderforest, Data © OpenStreetMap contributors"; a further third party gets the IP address (GDPR note). Questions: how to protect the key; default map or a switch. **Found 2026-12-09:** Thunderforest's terms forbid the approved option: "Caching proxies or other redistribution methods are not permitted" (thunderforest.com/terms); keys cannot be locked to a domain (thunderforest.com/docs/apikeys/). New question to the owner: key in the browser (Thunderforest's intended use; free plan, so misuse can only use up the quota, no cost) or drop F-019 |
| F-020 | Medium | Investigation waits for the owner's Trafiklab key (GTFS Regional Realtime + Static) as GitHub secret `TRAFIKLAB_GTFS_KEY` | See the bus live on the map. ResRobot has no vehicle positions. Trafiklab GTFS Regional Realtime `VehiclePositions` has them for UL, SL, Östgötatrafiken and Skånetrafiken (not Västtrafik), updated about every 2 s; needs its own Trafiklab key; Bronze 30 000 calls/month (≈ 1 000/day), Silver 2 000 000 (on application). Hard part: matching the bus to the trip (GTFS ids vs ResRobot; line + direction + time via GTFS static routes). Investigate first (D-level), then decide. Source: trafiklab.se/api/gtfs-datasets/gtfs-regional/. Key only as `?key=` query parameter (feeds: opendata.samtrafiken.se/gtfs-rt/{op}/VehiclePositions.pb, static opendata.samtrafiken.se/gtfs/{op}/{op}.zip); data CC0. Plan: a workflow on the agent's work branch samples UL static + positions and prints a summary (the agent can read Actions logs); idea to test: show all buses of the line in the right direction near the route instead of matching the exact trip |
| F-023 | Medium | Proposed | Receive a shared destination (owner, 2026-12-09: from the Geocaching app). Investigated 2026-12-09: an installed PWA can appear in Android's share menu (Web Share Target, manifest `share_target`) and get the shared text, from which Vilse can read coordinates. It cannot appear in the Geocaching app's "navigate with" list: that list shows apps for `geo:`/navigation links, which a PWA cannot take on Android (unverified on the owner's phone). iPhone: no share target for PWAs. What the Geocaching app's share text contains (coordinates or only a GC link) must be checked on the phone. Needs Vilse to become installable (manifest + service worker; storage that is strictly necessary, no consent needed under LEK 9:28, to confirm). Builds on F-022's coordinate reading |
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
| D-016 | Trip alternatives: a timeline bar per trip (walks, rides with line number, waits, in proportion to time) in the list and the detail view; on the map the line name on each ride and "Byte N min" at each transfer (", gå" when you walk between stops). Not all alternatives on the map at once (owner chose the recommendation) | 2026-12-09, tested in Chromium (phone size, sample trips); not yet on the owner's phone |
| F-017 | "Köp biljett i UL-appen" on trips with a UL leg (`Product.operator` = UL): Android opens the UL app (intent, falls back to Google Play), iPhone the App Store page, computers UL's app page. UL has no link to the ticket screen, so the button says "Biljett → Köp biljett" | 2026-12-09, tested in Chromium with sample data; not yet on the owner's phone or with real UL answers |
| F-021 | New alternatives when you miss the departure: every 30 s, on GPS updates and when the page wakes, the first vehicle of the shown trip is checked. Missed = more than 1 min past departure (realtime if given), surely more than 40 m from its stop (GPS accuracy counted), and not along the trip after boarding (rides and later walks, 150 m corridor as lines are straight between stops; 40 m within 300 m of the first stop). Accuracy worse than 100 m or a position older than 20 s decides nothing. Then a new search from where you are with a notice; at most once per 90 s. Times read as Swedish time whatever the phone's time zone. Reviewed by a second model (Fable) before publishing | 2026-12-09, unit-tested and tested in Chromium with a simulated clock and sample trips; not yet outdoors |
| F-022 | Destination from coordinates: "Ange koordinater" in the panel; geocaching (N 59° 51.123 E 017° 38.456, also N: … / Ö …), degrees-minutes-seconds, decimal degrees with point or comma (at least three decimals), N/S/E/W/O/Ö/V before or after, geo:, Google (pin before map centre) and OpenStreetMap links | 2026-12-09, unit- and browser-tested; not yet on the owner's phone |
| B-003 | Colours readable everywhere: text colour chosen per colour (white where it reaches 4.5:1, else dark), dark casing on all map lines, dark ring on pale step dots; boat colour darkened to #0e7490 | 2026-12-09, tested in Chromium; not yet on the owner's phone |
