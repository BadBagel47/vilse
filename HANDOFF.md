# vilse – Handoff

- **Rules version:** agent rules v1.14
- Inventory: 2026-12-08 (new, empty repo: no branches, pull requests or issues besides the agent's work branch)
- **Project language:** Swedish in the app (decision 2026-12-08); README, code and commits in English.
- **Publishing:** the app: `.github/workflows/pages.yml` publishes `index.html`, `css/`, `js/` to GitHub Pages on every push to `main` (after unit tests): https://badbagel47.github.io/vilse/. The Worker (`worker/`): Cloudflare Workers Builds (Git connection on the owner's Cloudflare account, root directory `worker`, shared build token) deploys it on every push to `main` (F-014). Its address https://vilse-api.trythis.one (behind the Sweden-only rule) is connected by trythis-infra (INFRA F-028) and fixed in `js/config.js`.
- **Last updated:** 2026-12-08

## Current state

First version built (F-001–F-008). Run A of 2026-12-08 (second session) done in the repo: F-013 (Worker only at vilse-api.trythis.one: `workers_dev = false`, `preview_urls = false`, no routes, CORS only `https://badbagel47.github.io`), F-014 (GitHub deploy workflow removed; Workers Builds instead), B-001 (Worker passes on only ResRobot's error code). Unit and browser tests pass (mocked Worker). **Not yet live:** the app is not published (Pages branch rule, step 1), the Worker is not deployed (step 2) and its address is not connected (step 3). Until then a search shows the network error message. Not yet tried with real ResRobot data or on the owner's phone.

## Next steps

1. Owner: https://github.com/BadBagel47/vilse/settings/environments → github-pages → Deployment branches and tags → add `main`. (The `github-pages` environment kept its branch rule from when the default branch was the leftover `ccr-0760ec1f-771umt`; the owner switched the default branch to `main` on 2026-12-08.) Then the agent re-runs "Publish app" (or pushes) and checks https://badbagel47.github.io/vilse/. `ccr-0760ec1f-771umt` has nothing missing from `main` and can be removed after that.
2. Owner: Workers Builds + Worker secret (Owner guide below). The Trafiklab key must be fetched again from Trafiklab, as a GitHub secret cannot be read back; the GitHub secret `TRAFIKLAB_KEY` is no longer used.
3. Agent, when the Worker is deployed: tell INFRA (session "INFRA", repo trythis-infra) so it connects vilse-api.trythis.one (INFRA F-028) and adds vilse-api as a target in BadBagel47/trythis-status (post-deploy check, replaces the old test search). Then check a search from the owner's phone (the agent's environment is outside Sweden unless INFRA gives it an agent value for vilse-api).
4. With real data, check field names in the ResRobot answer against `js/trips.js` (line number: `Product.displayNumber/line/num`; walk distance `dist`; platform `track`) and walking distance defaults (`originWalk`/`destWalk` not set: ResRobot defaults). Check that ResRobot's error answers carry `errorCode` (B-001 passes on only that). Owner tests outdoors on the Pixel.
5. geo-kit: vilse uses geo-kit v0.6.0 from jsDelivr. geo-kit's *Projects that use geo-kit* list should get vilse (geo-kit cannot be written from this session: reported to the owner). Suggestion for geo-kit: its Swedish texts talk about games ("spelar", "spelet"); vilse overrides the ones it shows.

## Decisions

- **2026-12-08 – geo-kit for GPS:** the owner confirmed: "Vi använder oss av geo-kit här". Position-only mode (`heading: false`), `waitForFix: false` so the map is usable while GPS searches.
- **2026-12-08 – run A with recommendations ("Kör A rek"):**
  - Swedish app text.
  - Devices without GPS: geo-kit `noGps: 'warn'` (explain once, then the map still works).
  - Worker deployed by GitHub Actions with three repository secrets (replaced 2026-12-08 by Workers Builds, see below).
  - Location privacy: the Worker stores and logs nothing (Cloudflare observability off); the app says "Din position används bara för att söka resan och sparas inte." Trafiklab receives the coordinates of each search.
  - The agent pushes directly to `main`.

- **2026-12-08 – Worker address behind the Sweden-only rule:** the owner answered "Q23 ja" in the INFRA session (INFRA F-028): the Worker gets vilse-api.trythis.one behind the Sweden-only rule; the app then does not work abroad or through a VPN/relay with another region. INFRA connects the address after the Worker `vilse` is deployed with `workers_dev = false`, `preview_urls = false` and no routes.
- **2026-12-08 – Workers Builds:** the owner answered "Q1 och Q2: rek": the Worker is deployed by Cloudflare Workers Builds with the shared build token (INFRA's rule for new projects), no Cloudflare secrets in GitHub. Taken as the go-ahead for run A (F-013, F-014, B-001).
- **2026-12-08 – Cloudflare is INFRA's:** addresses, DNS, firewall/country rules and Cloudflare tokens for vilse are handled by the INFRA session (trythis-infra); vilse asks INFRA first (INFRA Q24, agent-rules AR-040 proposed).

## Third-party services (GDPR note)

The position is sent per search to the Worker (Cloudflare) and Trafiklab/ResRobot. The map tiles come from tile.openstreetmap.org (reveals which area is viewed and the IP address), Leaflet from unpkg.com, geo-kit from cdn.jsdelivr.net (IP address). No cookies or local storage. Not legal advice; see https://www.imy.se/.

## Environment notes (2026-12-08)

- 2026-12-08: the owner moves on to working in Claude Code; this file holds everything needed to continue.

- The agent can push to `main` and its session branch, and read GitHub Actions runs.
- The GitHub Pages API is not reachable from the agent's environment: the owner switches Pages on once.
- geo-kit can be read (public) but not written from this session.
- 2026-12-08 (second session): the agent can read Actions runs and annotations, but not the secrets list or environment settings (proxy 403). Starting a workflow (`workflow_dispatch`) was refused by this session's permission mode. The agent can message the INFRA session (send_message) and read its transcript.

## One-time actions

- Done (owner, 2026-12-08): Trafiklab ResRobot v2.1 key saved as repository secret `TRAFIKLAB_KEY` (owner's word; not visible to the agent).
- Done (owner, 2026-12-08): default branch → `main`; Pages source "GitHub Actions".
- Done (INFRA, 2026-12-08): vilse in INFRA's PROJEKT.md; address vilse-api.trythis.one approved (INFRA F-028), connected after the first deploy.
- Pending (owner): `main` in the github-pages environment's branch rule (Next steps 1).
- Pending (owner): Workers Builds for `worker/` + Worker secret `TRAFIKLAB_KEY` in Cloudflare (Owner guide).
- Suggested to the owner 2026-12-08: code scanning (CodeQL default setup), repo is public (agent-rules AR-039): https://github.com/BadBagel47/vilse/settings/security_analysis.
- Optional (owner): delete the unused GitHub secret `TRAFIKLAB_KEY` once the Worker works.
- Dropped 2026-12-08: own Cloudflare account, "Edit Cloudflare Workers" token, secrets `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID` (replaced by Workers Builds).

## Owner guide (Workers Builds, as given 2026-12-08)

1. https://dash.cloudflare.com/?to=/:account/workers-and-pages/create → **Import a repository** → GitHub (if `BadBagel47/vilse` is not listed: give the Cloudflare GitHub app access to it) → choose `vilse`.
2. Project name `vilse` (must match `worker/wrangler.toml`). Under advanced settings: root directory `worker`; API token: the existing **shared build token** (do not create a new one). Build command empty, deploy command `npx wrangler deploy`. **Create and deploy.**
3. The Worker `vilse` → **Settings** → **Variables and Secrets** → **Add**: type **Secret**, name `TRAFIKLAB_KEY`, value = the ResRobot v2.1 key from https://developer.trafiklab.se (your project → API keys) → **Deploy**.
4. Tell the agent "Klart". INFRA can walk through steps 1–2 if anything differs.
