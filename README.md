# Vilse

Tap a spot on the map and get the best public transport route there from where you stand. Mobile first, Swedish interface.

**App:** https://badbagel47.github.io/vilse/

- Full-screen map (Leaflet + OpenStreetMap).
- Your position from GPS via [geo-kit](https://github.com/BadBagel47/geo-kit).
- Destination by tapping the map, or by searching a stop, address, place or coordinates (geocaching format, decimal degrees, map links) in one search box; each result can be shown on the map first.
- Leave now, or leave at / arrive by a chosen time. Save trips (one-off or on weekdays) on the phone. Light, dark or follow the phone.
- Trips from Trafiklab's [ResRobot v2.1](https://www.trafiklab.se/api/our-apis/resrobot-v21/route-planner/) route planner: about ten options (more on request) with departure, arrival, travel time and transfers; tap one for the steps and the route on the map. Buses are drawn in their region's own colours where known. If you miss the departure, Vilse searches again from where you are.

## How it fits together

- `index.html`, `css/`, `js/`: the app, plain HTML/JS without a build step, published by GitHub Pages straight from `main`; `.github/workflows/tests.yml` runs the unit tests on every push.
- `worker/`: a Cloudflare Worker that holds the Trafiklab key as a secret and forwards only trip searches (four coordinates, optionally a time) and name searches, from the app's own address. It stores and logs nothing, and passes on only the error code when ResRobot answers with an error.
- The Worker is deployed by Cloudflare Workers Builds from `main` (root directory `worker`) and answers only at https://vilse-api.trythis.one, which is limited to Sweden. The secret `TRAFIKLAB_KEY` is set in Cloudflare, never in the repo.

## Development

```sh
npm test               # unit tests (trip parsing, Worker)
npm run test:browser   # the app in Chromium with simulated GPS and a mocked Worker (needs Playwright)
```

Map data © OpenStreetMap contributors. Timetable data from Trafiklab/ResRobot.
