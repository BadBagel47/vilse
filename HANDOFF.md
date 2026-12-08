# vilse – Handoff

- **Rules version:** agent rules v1.14
- Inventory: 2026-12-08 (new, empty repo: no branches, pull requests or issues besides the agent's work branch)
- **Project language:** Swedish in the app (decision 2026-12-08); README, code and commits in English.
- **Publishing:** GitHub Actions. `.github/workflows/pages.yml` publishes `index.html`, `css/`, `js/` to GitHub Pages on every push to `main` (after unit tests): https://badbagel47.github.io/vilse/. `.github/workflows/deploy-worker.yml` deploys the Cloudflare Worker (`worker/`) when it changes, test-searches through it, and writes its address into `js/config.js`. Needs Pages source "GitHub Actions" and three repository secrets (see One-time actions).
- **Last updated:** 2026-12-08

## Current state

First version built (F-001–F-008) and pushed to `main`. Tested in Chromium on a phone-sized screen with simulated GPS and a mocked Worker (sample trips, no trip, network error, too close, keyboard). **Not yet tried with real ResRobot data or on the owner's phone**: the Worker needs the owner's Trafiklab key and Cloudflare account first. Until then the app says the trip planner is not connected.

## Next steps

0. **Found 2026-12-08 (second session):** the repo's *default branch* is `ccr-0760ec1f-771umt` (a leftover from the first push to the empty repo), not `main`. Pages is switched on, but the `github-pages` environment only allows the default branch, so "Publish app" fails with "Branch main is not allowed to deploy to github-pages due to environment protection rules". **Fixed by the owner 2026-12-08: default branch is now `main`.** Still rejected afterwards: the `github-pages` environment kept its branch rule from when the old branch was default. Owner: https://github.com/BadBagel47/vilse/settings/environments → github-pages → Deployment branches and tags → add `main`. After that `ccr-0760ec1f-771umt` (no content missing from `main`) can be removed. Also: the two "Deploy worker" runs at 15:05 UTC reported all three secrets missing, including `TRAFIKLAB_KEY`; the owner then (re)saved `TRAFIKLAB_KEY` under *Actions → Repository secrets* (screenshot, 2026-12-08). The two Cloudflare secrets are still missing.
1. Owner: remaining one-time actions below (Pages source, Cloudflare account + token + account ID, two GitHub Secrets). The step-by-step guide given to the owner on 2026-12-08 is repeated under *Owner guide* below.
2. Agent, when the owner says the steps are done: start "Deploy worker" (`gh api -X POST repos/BadBagel47/vilse/actions/workflows/deploy-worker.yml/dispatches -f ref=main`, or Actions tab → Deploy worker → Run workflow). Its summary shows the Worker URL and a test search ("OK: n trips" or the error code). It then commits the address to `js/config.js`, and "Publish app" runs after it. Check that https://badbagel47.github.io/vilse/ loads and a search works. "Publish app" fails at *configure-pages* until Pages is switched on (seen 2026-12-08, expected).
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

- **2026-12-08 – Worker address behind the Sweden-only rule:** the owner answered "Q23 ja" in the INFRA session (INFRA F-028): the Worker gets vilse-api.trythis.one behind the Sweden-only rule; the app then does not work abroad or through a VPN/relay with another region. INFRA connects the address after the Worker `vilse` is deployed with `workers_dev = false`, `preview_urls = false` and no routes.

## Third-party services (GDPR note)

The position is sent per search to the Worker (Cloudflare) and Trafiklab/ResRobot. The map tiles come from tile.openstreetmap.org (reveals which area is viewed and the IP address), Leaflet from unpkg.com, geo-kit from cdn.jsdelivr.net (IP address). No cookies or local storage. Not legal advice; see https://www.imy.se/.

## Environment notes (2026-12-08)

- 2026-12-08: the owner moves on to working in Claude Code; this file holds everything needed to continue.

- The agent can push to `main` and its session branch, and read GitHub Actions runs.
- The GitHub Pages API is not reachable from the agent's environment: the owner switches Pages on once.
- geo-kit can be read (public) but not written from this session.
- 2026-12-08 (second session): the agent can read Actions runs and annotations, but not the secrets list or environment settings (proxy 403). Starting a workflow (`workflow_dispatch`) was refused by this session's permission mode; the owner starts "Deploy worker" from the Actions tab, or allows it.

## One-time actions

- Done (owner, 2026-12-08): Trafiklab ResRobot v2.1 key saved as repository secret `TRAFIKLAB_KEY` (owner's word; not visible to the agent).
- Done (owner, 2026-12-08): default branch → `main`; Pages source "GitHub Actions".
- Cloudflare: the owner already has an account, managed together with the session **INFRA** (domains, Sweden-only rule, tokens). INFRA answered 2026-12-08: use the owner's existing account; deploy with Workers Builds + the shared build token (no Cloudflare secrets in GitHub), or else an own token with only Account › Workers Scripts: Edit (never the "Edit Cloudflare Workers" template or the shared CLOUDFLARE_API_TOKEN); Worker behind the Sweden-only rule at vilse-api.trythis.one, which only INFRA connects after the first deploy (INFRA F-028); `TRAFIKLAB_KEY` only as a Worker secret set by the owner in Cloudflare. Turned into F-013, F-014, B-001 (BACKLOG.md); waits for the owner's answers. The owner should not create a Cloudflare token until then. INFRA wrote vilse's row in its PROJEKT.md itself (2026-12-08; there the Cloudflare decision is INFRA Q23). Tell INFRA when the Worker is deployed, so it connects vilse-api.trythis.one (INFRA F-028).
- Pending (owner): turn on code scanning (CodeQL default setup) – repo is public, INFRA points to agent-rules AR-039; https://github.com/BadBagel47/vilse/settings/security_analysis. Not suggested to the owner yet.
- Superseded if F-014 is approved: Cloudflare account + API token ("Edit Cloudflare Workers") + account ID; repository secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`.

## Owner guide (remaining steps, as given 2026-12-08)

1. **GitHub Pages:** https://github.com/BadBagel47/vilse/settings/pages → Build and deployment → Source: `GitHub Actions`.
2. **Cloudflare:** sign up at https://dash.cloudflare.com/sign-up (free). Open https://dash.cloudflare.com/?to=/:account/workers-and-pages (pick any workers.dev subdomain if asked); copy **Account ID** (Account details). Then https://dash.cloudflare.com/profile/api-tokens → Create Token → template "Edit Cloudflare Workers" → Use template → Account Resources: your account, Zone Resources: All zones → Continue to summary → Create Token → copy it (shown once).
3. **GitHub Secrets:** https://github.com/BadBagel47/vilse/settings/secrets/actions/new, once per secret: `CLOUDFLARE_API_TOKEN` (the token), `CLOUDFLARE_ACCOUNT_ID` (the account ID). Never paste them in a chat.
4. Tell the agent "Klart".
