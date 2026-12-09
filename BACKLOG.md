# vilse – Backlog

## Proposed runs

None right now. Run A (B-002) was run 2026-12-09.

## Features

| ID | Priority | Status | Description |
|---|---|---|---|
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
