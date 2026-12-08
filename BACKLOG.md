# vilse – Backlog

## Proposed runs

Snapshot 2026-12-08 (after INFRA's review of vilse's Cloudflare needs). Prioritised for: getting the trip planner live safely.

- **A** – strong model, medium level – Worker behind the Sweden-only rule, deployed by Cloudflare
  - F-013 – Worker on the fixed address vilse-api.trythis.one (no workers.dev or preview addresses, address written once in the app, only the app's own origin allowed).
  - F-014 – Deploy the Worker with Cloudflare Workers Builds and the shared build token; remove the GitHub deploy workflow and its Cloudflare secrets.
  - B-001 – Pass on only ResRobot's error code, never its raw error answer.
  - Question: Workers Builds (rec, INFRA's rule for new projects) or GitHub Actions with an own narrow token?
  - (Answered 2026-12-08 via INFRA Q23: yes, address behind the Sweden-only rule – see HANDOFF Decisions.)

## Features

| ID | Priority | Status | Description |
|---|---|---|---|
| F-004 | High | Built, waits for owner setup | Trips from ResRobot v2.1 (coordinates, depart now, format=json): 2–3 options with departure, arrival, travel time, transfers |
| F-007 | High | Built, waits for owner setup | Cloudflare Worker with the Trafiklab key as a secret, forwarding only trip planning requests |
| F-008 | High | Built, waits for owner setup | Host the app on GitHub Pages |
| F-013 | High | Pågår 2026-12-08 (claude/fervent-gates-dnpg3s) | Worker on vilse-api.trythis.one behind the Sweden-only rule: `workers_dev = false`, `preview_urls = false`, no routes (INFRA connects the address after the first deploy, INFRA F-028), fixed address in `js/config.js`, CORS only `https://badbagel47.github.io`. From INFRA's review 2026-12-08 |
| F-014 | High | Pågår 2026-12-08 (claude/fervent-gates-dnpg3s) | Deploy the Worker with Cloudflare Workers Builds (Git connection, root directory `worker/`, shared build token) instead of GitHub Actions; `TRAFIKLAB_KEY` set by the owner as a Worker secret in Cloudflare; remove `deploy-worker.yml` and the `workflow_run` trigger. Post-deploy check via BadBagel47/trythis-status (ask INFRA). From INFRA's review 2026-12-08 |
| F-009 | Low | Parked | Choose departure time |
| F-010 | Low | Parked | Search by address |
| F-011 | Low | Parked | Save favourite places |
| F-012 | Low | Parked | Real-time delays |

## Bugs

| ID | Priority | Status | Description |
|---|---|---|---|
| B-001 | High | Pågår 2026-12-08 (claude/fervent-gates-dnpg3s) | The Worker passes ResRobot's answer through unchanged also on errors; an error answer could echo the request (with the key). Return only `{ error, errorCode }` on non-2xx. Raised by INFRA 2026-12-08 |

## Done

| ID | Description | Done |
|---|---|---|
| F-001 | Full-screen map (Leaflet + OpenStreetMap), mobile first | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
| F-002 | Own position via geo-kit as a dot on the map | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
| F-003 | Tap the map to set the destination; a new tap moves it | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
| F-005 | Steps of a trip (walk X m to stop, take line N at HH:MM towards …, change at …, walk to destination) and the route drawn on the map as far as the data allows | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
| F-006 | Clear error messages: no GPS, no trip found, network error | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
