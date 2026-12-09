# vilse – Backlog

## Proposed runs

Snapshot 2026-12-09. Prioritised for: visible errors first.

- **A** – standard model, medium level – Publishing without a failing run on every push
  - B-002 – Turn `pages.yml` into a test-only check (unit tests on every push), since Pages now publishes straight from `main`.
  - Question: keep publishing straight from `main` (rec: works now, no extra step) or go back to publishing via the workflow (the owner then adds `main` to the github-pages branch rule)?

## Features

| ID | Priority | Status | Description |
|---|---|---|---|
| F-004 | High | Built, waits for owner setup | Trips from ResRobot v2.1 (coordinates, depart now, format=json): 2–3 options with departure, arrival, travel time, transfers |
| F-007 | High | Built, waits for owner setup | Cloudflare Worker with the Trafiklab key as a secret, forwarding only trip planning requests |
| F-008 | High | Built, waits for owner setup | Host the app on GitHub Pages |
| F-013 | High | Built, waits for owner setup | Worker on vilse-api.trythis.one behind the Sweden-only rule: `workers_dev = false`, `preview_urls = false`, no routes (INFRA connects the address after the first deploy, INFRA F-028), fixed address in `js/config.js`, CORS only `https://badbagel47.github.io`. From INFRA's review 2026-12-08 |
| F-014 | High | Built, waits for owner setup | Deploy the Worker with Cloudflare Workers Builds (Git connection, root directory `worker/`, shared build token) instead of GitHub Actions; `TRAFIKLAB_KEY` set by the owner as a Worker secret in Cloudflare; remove `deploy-worker.yml` and the `workflow_run` trigger. Post-deploy check via BadBagel47/trythis-status (ask INFRA). From INFRA's review 2026-12-08 |
| F-009 | Low | Parked | Choose departure time |
| F-010 | Low | Parked | Search by address |
| F-011 | Low | Parked | Save favourite places |
| F-012 | Low | Parked | Real-time delays |

## Bugs

| ID | Priority | Status | Description |
|---|---|---|---|
| B-002 | Medium | Pågår 2026-12-09 (claude/fervent-gates-dnpg3s) | "Publish app" (`pages.yml`) fails on every push (github-pages branch rule) since the owner switched Pages to deploy from branch `main` on 2026-12-09; the unit tests then no longer gate publishing, and the whole repo is served (public repo: nothing new exposed) |

## Done

| ID | Description | Done |
|---|---|---|
| F-001 | Full-screen map (Leaflet + OpenStreetMap), mobile first | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
| F-002 | Own position via geo-kit as a dot on the map | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
| F-003 | Tap the map to set the destination; a new tap moves it | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
| F-005 | Steps of a trip (walk X m to stop, take line N at HH:MM towards …, change at …, walk to destination) and the route drawn on the map as far as the data allows | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
| F-006 | Clear error messages: no GPS, no trip found, network error | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
| B-001 | The Worker passed ResRobot's answer through unchanged also on errors (could echo the key); now only `{ errorCode }` (or `upstream_error`) is passed on. Raised by INFRA | 2026-12-08, unit-tested; not yet with real data |
