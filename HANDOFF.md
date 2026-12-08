# vilse – Handoff

- **Rules version:** agent rules v1.14
- Inventory: 2026-12-08 (new, empty repo: no branches, pull requests or issues besides the agent's work branch)
- **Project language:** Swedish in the app (decision 2026-12-08); README, code and commits in English.
- **Publishing:** GitHub Actions. `.github/workflows/pages.yml` publishes `index.html`, `css/`, `js/` to GitHub Pages on every push to `main` (after unit tests): https://badbagel47.github.io/vilse/. `.github/workflows/deploy-worker.yml` deploys the Cloudflare Worker (`worker/`) when it changes, test-searches through it, and writes its address into `js/config.js`. Needs Pages source "GitHub Actions" and three repository secrets (see One-time actions).
- **Last updated:** 2026-12-08

## Current state

First version built (F-001–F-008) and pushed to `main`. Tested in Chromium on a phone-sized screen with simulated GPS and a mocked Worker (sample trips, no trip, network error, too close, keyboard). **Not yet tried with real ResRobot data or on the owner's phone**: the Worker needs the owner's Trafiklab key and Cloudflare account first. Until then the app says the trip planner is not connected.

## Next steps

1. Owner: one-time actions below (Pages source, Trafiklab key, Cloudflare token + account ID, three GitHub Secrets). Then run "Deploy worker" (Actions tab → Deploy worker → Run workflow) or let the agent trigger it.
2. Agent: check the "Deploy worker" run (its summary shows the test search) and that `js/config.js` got the address; check the published app.
3. With real data, check field names in the ResRobot answer against `js/trips.js` (line number: `Product.displayNumber/line/num`; walk distance `dist`; platform `track`) and walking distance defaults (`originWalk`/`destWalk` not set: ResRobot defaults). Owner tests outdoors on the Pixel.
4. geo-kit: vilse uses geo-kit v0.6.0 from jsDelivr. geo-kit's *Projects that use geo-kit* list should get vilse (geo-kit cannot be written from this session: reported to the owner). Suggestion for geo-kit: its Swedish texts talk about games ("spelar", "spelet"); vilse overrides the ones it shows.

## Decisions

- **2026-12-08 – geo-kit for GPS:** the owner confirmed: "Vi använder oss av geo-kit här". Position-only mode (`heading: false`), `waitForFix: false` so the map is usable while GPS searches.
- **2026-12-08 – run A with recommendations ("Kör A rek"):**
  - Swedish app text.
  - Devices without GPS: geo-kit `noGps: 'warn'` (explain once, then the map still works).
  - Worker deployed by GitHub Actions with three repository secrets.
  - Location privacy: the Worker stores and logs nothing (Cloudflare observability off); the app says "Din position används bara för att söka resan och sparas inte." Trafiklab receives the coordinates of each search.
  - The agent pushes directly to `main`.

## Third-party services (GDPR note)

The position is sent per search to the Worker (Cloudflare) and Trafiklab/ResRobot. The map tiles come from tile.openstreetmap.org (reveals which area is viewed and the IP address), Leaflet from unpkg.com, geo-kit from cdn.jsdelivr.net (IP address). No cookies or local storage. Not legal advice; see https://www.imy.se/.

## Environment notes (2026-12-08)

- The agent can push to `main` and its session branch, and read GitHub Actions runs.
- The GitHub Pages API is not reachable from the agent's environment: the owner switches Pages on once.
- geo-kit can be read (public) but not written from this session.

## One-time actions

- Pending (owner): GitHub Pages source "GitHub Actions"; Trafiklab account + ResRobot v2.1 key; Cloudflare account + API token ("Edit Cloudflare Workers") + account ID; repository secrets `TRAFIKLAB_KEY`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`.
