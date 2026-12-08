# vilse – Backlog

## Proposed runs

Prioritised for: a working first version as fast as possible

- **A** – strong model, high level – First version of vilse
  - F-001 – Full-screen map (Leaflet + OpenStreetMap), mobile first
  - F-002 – Own position via geo-kit, shown as a dot
  - F-003 – A tap sets the destination marker; a new tap moves it
  - F-004 – Fetch 2–3 trips from ResRobot v2.1 via the Worker: departure, arrival, travel time, transfers
  - F-005 – Tapping a trip shows its steps and draws the route on the map
  - F-006 – Clear messages: no GPS, no trip found, network error
  - F-007 – Cloudflare Worker holding the key as a secret, forwarding only trip requests; deployed automatically from GitHub
  - F-008 – Publishing on GitHub Pages
  - Question: app language? Recommendation: Swedish (stop names are Swedish anyway); README in English.
  - Question: computers without GPS? Recommendation: geo-kit `noGps: 'warn'`.
  - Question: Worker deploy? Recommendation: GitHub Action with three GitHub Secrets.
  - Question (GDPR, location sent to Trafiklab): Recommendation: Worker stores and logs nothing; the app shows one line saying so.
  - Question: push directly to main? Recommendation: yes.

## Features

| ID | Priority | Status | Description |
|---|---|---|---|
| F-001 | High | Open | Full-screen map (Leaflet + OpenStreetMap), mobile first |
| F-002 | High | Open | Own position via geo-kit as a dot on the map |
| F-003 | High | Open | Tap the map to set the destination; a new tap moves it |
| F-004 | High | Open | Trips from ResRobot v2.1 (coordinates, depart now, format=json): 2–3 options with departure, arrival, travel time, transfers |
| F-005 | High | Open | Steps of a trip (walk X m to stop, take line N at HH:MM towards …, change at …, walk to destination) and the route drawn on the map as far as the data allows |
| F-006 | High | Open | Clear error messages: no GPS, no trip found, network error |
| F-007 | High | Open | Cloudflare Worker with the Trafiklab key as a secret, forwarding only trip planning requests |
| F-008 | High | Open | Host the app on GitHub Pages |
| F-009 | Low | Parked | Choose departure time |
| F-010 | Low | Parked | Search by address |
| F-011 | Low | Parked | Save favourite places |
| F-012 | Low | Parked | Real-time delays |

## Bugs

None yet.

## Done

Nothing yet.
