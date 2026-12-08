# vilse – Backlog

## Proposed runs

None right now. Run A (F-001–F-008) was run 2026-12-08; F-004, F-007 and F-008 wait for the owner's one-time actions (HANDOFF.md).

## Features

| ID | Priority | Status | Description |
|---|---|---|---|
| F-004 | High | Built, waits for owner setup | Trips from ResRobot v2.1 (coordinates, depart now, format=json): 2–3 options with departure, arrival, travel time, transfers |
| F-007 | High | Built, waits for owner setup | Cloudflare Worker with the Trafiklab key as a secret, forwarding only trip planning requests |
| F-008 | High | Built, waits for owner setup | Host the app on GitHub Pages |
| F-009 | Low | Parked | Choose departure time |
| F-010 | Low | Parked | Search by address |
| F-011 | Low | Parked | Save favourite places |
| F-012 | Low | Parked | Real-time delays |

## Bugs

None yet.

## Done

| ID | Description | Done |
|---|---|---|
| F-001 | Full-screen map (Leaflet + OpenStreetMap), mobile first | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
| F-002 | Own position via geo-kit as a dot on the map | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
| F-003 | Tap the map to set the destination; a new tap moves it | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
| F-005 | Steps of a trip (walk X m to stop, take line N at HH:MM towards …, change at …, walk to destination) and the route drawn on the map as far as the data allows | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
| F-006 | Clear error messages: no GPS, no trip found, network error | 2026-12-08, tested with simulated GPS and sample trips; not yet with real data |
