# vilse – Handoff

- **Rules version:** agent rules v1.14
- Inventory: 2026-12-08 (new, empty repo: no branches, pull requests or issues besides the agent's work branch)
- **Project language:** Swedish in the app (decision 2026-12-08); README, code and commits in English.
- **Publishing:** the app: GitHub Pages *deploys from branch* `main` (set by the owner 2026-12-09; GitHub's own run "pages build and deployment"): https://badbagel47.github.io/vilse/. The whole repo is served (public repo). `.github/workflows/tests.yml` runs the unit tests on every push; it does not gate publishing. The Worker (`worker/`): Cloudflare Workers Builds (Git connection on the owner's Cloudflare account, root directory `worker`, shared build token) deploys it on every push to `main` (F-014). Its address https://vilse-api.trythis.one (behind the Sweden-only rule) is connected by trythis-infra (INFRA F-028) and fixed in `js/config.js`.
- **Last updated:** 2026-12-09

## Current state

**Live and working (2026-12-09):** the owner searched on the phone in Uppsala (Främre Luthagen → Svartbäcken) and got three real trips (Buss 1; Buss 9 + 10; Buss 5 + 106) with times, travel time and transfers. Whole chain verified by the owner: app on GitHub Pages → vilse-api.trythis.one (Sweden-only rule) → Worker (Workers Builds, runtime secret `TRAFIKLAB_KEY`) → ResRobot. Line labels from real data look right. Steps and route checked with a real trip too. Not yet checked with real data: error answers from ResRobot (e.g. no trip), outdoor use while moving.

## Next steps

0. **2026-12-09 (UX run A, B + sketches E published):** F-046, F-047, F-048 reviewed by a second model (Fable; fixed: half height not shrinking, typing state left on the start view, late suggestions, stale "Nära dig", focus on the minute tick, suggestion calls per keystroke, keyboard covering the suggestions, privacy texts). Design sketches (F-055) in the private artifact https://claude.ai/artifact/Lx1UQC6fSiHwbbvFPPBShZ; an empty canvas artifact https://claude.ai/artifact/4tR4Ws8QLF6UmkPGWuEzpq was left by the sketch agent (owner may delete). Open: Q39 (location and recent destinations, GDPR note), Q40 (which sketch changes to build). Not checked on a phone: dragging the panel, the keyboard fit.
0. **2026-12-09 ("Kör alla" A–D published):** B-007, F-044, F-045, F-043, reviewed by a second model (Fable; fixed: drawn trip kept by identity, stop taps through the tap wait and nearest dot, group file fallback, focus on "Rensa val"). The group chips appear once the "Transit data" workflow has rebuilt `data/transit/ul/` with the group field (runs on the push of `tools/transit/` to main). Not checked on a phone.
0. **2026-12-09 ("Kör alla", A–H published):** F-042, F-036, F-037, D-034, F-041, F-039, F-032, F-018, F-020, F-019 reviewed by a second model (Fable; findings fixed: change filter reset, zoom gesture with a second finger, alert when the page was away, wake lock race, live-bus quota, tile fallback, focus on re-render) and published. The owner saved the Worker runtime Secrets `TRAFIKLAB_GTFS_RT_KEY` and `THUNDERFOREST_KEY` the same evening; both checked working (132 of 132 live buses with a trip matched a line; Thunderforest tiles load). Transit data now built Mon/Wed/Fri and only on `main` (static key: 50 calls a month); trip ids per line are in `data/transit/ul/trips/`. Unknown: whether UL trip ids stay the same between Trafiklab's daily static updates (all matched on the day of the build; if buses often fail to match later, build daily and apply for Silver). Not checked on a phone: one-finger zoom, alert sound/vibration/speech, live buses with real positions.
0. **Process note 2026-12-09:** some `[wip]` commits from the work branch reached `main` as ancestors when docs were pushed with `git push origin HEAD:main` from a branch that had merged `main` (the published tip was always the reviewed state; history not rewritten). From now on: publish only clean commits made on a temporary branch from `origin/main`, never push the work branch's HEAD to `main`.
0. **2026-12-09:** F-028 published: the workflow "Walking graph" runs on push to `main` (paths `tools/walk/**`), monthly on the 2nd, and by hand; it commits `data/walk/` (ODbL, see `data/walk/README.md`). If the repository grows too much, build quarterly or move the tiles off the repo (e.g. Cloudflare, ask INFRA).
0. **2026-12-09:** branch `claude/gtfs-investigation-1796840457` holds a one-off investigation workflow (`tools/investigate_gtfs.py`, run on push to that branch; prints only a summary). Keep it for F-020/F-025/F-018 until a GTFS Static key exists (owner: add the API "GTFS Regional Static data" in the Trafiklab project and save its key as GitHub secret `TRAFIKLAB_GTFS_STATIC_KEY`); never merge it to main. Real paging checked 2026-12-09: 6 trips per call, `context`=scrF gives the next 6.
0. **2026-12-09:** F-024 dark mode published (owner to try). F-018 stopped: ResRobot `poly=1` gives only the stops; needs GTFS shapes (owner's GTFS key) or a routing service. Suggestion for geo-kit (other repo, not written from here): a theme that follows `prefers-color-scheme`; vilse overrides geo-kit's CSS variables in a media query meanwhile.
0. **2026-12-09:** `TRAFIKLAB_KEY` must be a runtime **Secret** on the Worker (Settings → Variables and Secrets), never Text: Text variables vanish at every Workers Builds deploy (B-004). Workers Builds "build watch paths": must be `worker/**` (or empty). `worker/*` (suggested by the agent 2026-12-09, wrong) matches only files directly in `worker/`, so changes in `worker/src/` stopped deploying after 19:44 UTC 2026-12-09 (commits f7b83c3, 2344158 not built). Owner asked to change it.
0. **2026-12-09 (later):** F-021 (missed departure), F-022 (coordinates), B-003 + F-015 (colours) built; owner to try outdoors. F-015's region colours are matched on `Product.operator`; only "UL" is seen in a real answer, the other operator names and line rules are unverified (docs/bus-colours.md).
0. **2026-12-09:** D-016 (timeline bar, line names and transfer time on the map) and F-017 (UL ticket button) published; owner to try on the phone. Unknown until then: whether real answers carry `Product.operator` = "UL" (else no button shows), whether the Android intent opens the UL app in Brave/Chrome or falls back to Google Play, and whether map tags crowd each other.
1. Done 2026-12-09: the owner checked a real trip's steps and route (Buss 9 + 10, Uppsala): walk 60 m, both bus legs with stops and times, 7 min transfer, walk 210 m; the route follows the stops (straight lines between them, as ResRobot gives no street geometry). Still open: outdoor use while moving.
2. Owner: delete the copy of `TRAFIKLAB_KEY` under the Worker's **Build** → Variables and secrets (it was first saved there by mistake, which gave `not_configured`; the runtime secret under Settings → Variables and Secrets is the one that works). Optional: delete the unused GitHub secret `TRAFIKLAB_KEY`.
3. Remove the leftover branch `ccr-0760ec1f-771umt` (nothing missing from `main`) when an agent can delete branches, or with templates/archive-branches.yml from agent-rules.
4. geo-kit: vilse uses geo-kit v0.6.0 from jsDelivr. geo-kit's *Projects that use geo-kit* list should get vilse (geo-kit cannot be written from this session: reported to the owner). Suggestion for geo-kit: its Swedish texts talk about games ("spelar", "spelet"); vilse overrides the ones it shows.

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

- **2026-12-09 – Pages from branch `main`:** the owner chose "Kör A rek" (Q1): keep publishing straight from `main`; the workflow only runs tests (B-002).

- **2026-12-09 – D-016 and F-017 ("Kör A och B rek"):** timeline bar + transfer label + line names on the map, not all alternatives at once; a small UL ticket button only on UL trips.
- **2026-12-09 – F-019 and F-020 ("Kör C och D rek"):** Thunderforest key hidden behind the Worker (tiles cached at Cloudflare); the owner gets a Trafiklab key for GTFS Regional Realtime for the F-020 investigation.
- **2026-12-09 – Q1, Q19, Q20 ("rek"):** Thunderforest key visible in the browser (F-019; public by design, free plan, only the quota at risk); live trip view both C and D with C as default; switching to a new trip after a miss only by tapping "Byt".
- **2026-12-09 – B-006, F-038 ("Kör A och B rek"):** text colour chosen by APCA; labels get a slightly darker (or lighter) shade of the vehicle colour where needed so text passes both WCAG 4.5:1 and APCA Lc 60; map lines keep the real colour. Icons: icon plus line number in badges and map tags, icon only in the timeline bar.
- **2026-12-09 – Keys:** the owner: "När du behöver fler nycklar så är det bara att du guidar mig" – the agent asks for keys with step-by-step guidance (never in the chat). F-032 interpretation confirmed (whole line on the map from a tapped line).
- **2026-12-09 – F-028 ("Kör A"):** walking routes computed in the browser from OpenStreetMap footpaths prepared by GitHub Actions, Uppsala län first.
- **2026-12-09 – F-030, F-031 ("Kör A rek"):** a map button beside each search result; coordinates typed in the ordinary search box show as a result row (not a direct search); the separate "Koordinater" button is removed.
- **2026-12-09 – B-005, F-029, Q7, Q12 ("Kör s och b + q7, q12 rek"; s = A):** Swedish 24-hour clock with minutes one by one; 10 trips and "Visa fler". Q7: bus routes from GTFS `shapes.txt`, else computed between stops on OpenStreetMap's roads in GitHub Actions. Q12: walking routes computed by Vilse itself from OpenStreetMap footpaths prepared on GitHub (Uppsala län first), no outside routing service. The owner saved the GTFS key as GitHub secret `TRAFIKLAB_GTFS_KEY` (owner's word, 2026-12-09).
- **2026-12-09 – F-026, F-010, F-009, F-027 ("Kör A, B och C rek"):** theme choice (light/dark/follow the phone) and saved trips are kept on the phone only (localStorage; no sync, no login); search results as a list after Enter, from ResRobot `location.name`; a saved trip holds name, destination and optionally leave/arrive time with a date (one-off) or weekdays (recurring). Device storage replaces the earlier note "no local storage" (only what the user saves, nothing else).
- **2026-12-09 – F-024 and F-018 ("Kör A och B rek"):** dark mode follows the phone's setting (no switch); the OpenStreetMap tiles are darkened in the browser (no new service); real route lines from ResRobot `poly=1`.
- **2026-12-09 – "Kör A, B och D rek":** F-021 (automatic new search), F-022 (a "Koordinater" button in the panel), B-003 + F-015 (colours and rules as in the proof sheet; per-region colours verified against real answers once the agent has access). Owner: use the Fable model where useful.
- **2026-12-09 – F-021 "at the stop":** owner: "80 m är lite långt. Ta 40 m. Men ha GPSens noggrannhet i åtanke." Rule: missed only when distance to the stop minus GPS accuracy is over 40 m; accuracy worse than about 100 m → wait for a better fix. New search runs automatically with a short notice ("Q2: rek").
- **2026-12-09 – F-015 bus colours, all regions:** the owner chose "Kör A, alla län": buses (and where it applies other vehicles) are drawn in the real colours of each region, e.g. UL city buses green, regional buses yellow. Regions without a clear rule keep today's colour.

- **2026-12-09 – Q32–Q35 ("Q32 rek, Q33 rek, Q34 rek, Q35 rek"):** F-043: the top or recommended trip drawn when the list shows, a map button on each trip switches which one, the list stays open. B-007: a tap near a stop dot opens its departures; the board gets "Res hit". F-044: "mot" before the end stop, chips per direction when a stop has more than one. F-045: chips "Gröna stadsbussar", "Gula regionbussar", "Tåg" choose and draw a whole group (one combined route file per group); "Alla linjer" becomes "Rensa val". Not yet a go-ahead to build.
- **2026-12-09 – UX ideas, "Kör A, B + skisser E":** Q36 rek: "Nära dig" fetches departures from the two nearest stops once per opening of the app; Q37 rek: the panel opens at half height when a trip shows; Q38 rek: design sketches in an artifact before any redesign is built. Owner asked what "strong model" means and whether agents with chosen models are a good idea: answer given (build in this session, Fable reviews, independent work such as sketches by an agent).
- **2026-12-09 – Sketches (Q40):** owner: "Skisserna är mycket bra"; missing: information about each change (same place, or walk to a nearby stop or position) → F-056, to be built with the sketches (group E). Q39 (location data for "Nära dig", recent destinations) still unanswered. Not yet a go-ahead to build.
## Third-party services (GDPR note)

The position is sent per search to the Worker (Cloudflare) and Trafiklab/ResRobot. The map tiles come from tile.openstreetmap.org (reveals which area is viewed and the IP address), Leaflet from unpkg.com, geo-kit from cdn.jsdelivr.net (IP address). No cookies. Local storage on the phone only for what the user saves (theme, saved trips; F-026/F-027, 2026-12-09); never sent anywhere except the destination in a search. Not legal advice; see https://www.imy.se/.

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
- Done (owner, 2026-12-09): Pages publishes from branch `main` (instead of the branch rule fix); Workers Builds for `worker/` + Worker secret `TRAFIKLAB_KEY` (owner's word).
- Done (INFRA, 2026-12-09): vilse-api.trythis.one connected; trythis-status target.
- Done 2026-12-09: agent access to vilse-api.trythis.one (network secret in Default, added by the owner via INFRA). Test: `curl -H "Origin: https://badbagel47.github.io" "https://vilse-api.trythis.one/trip?originCoordLat=59.858&originCoordLong=17.630&destCoordLat=59.8736&destCoordLong=17.6386"` (the proxy adds the header). First real answer: `Product.operator` = "UL", `operatorCode` 251, `catOutL` "Länstrafik buss", no `rtTime` in that answer.
- Earlier: requested from INFRA 2026-12-09 (owner wants the agent to check publishing itself): vilse-api.trythis.one in the "Släpp in agenter" rule + network secret `x-trythis-agent-token` (no prefix) for that host in the environment Default. Then the agent can run a real test search after each change. INFRA 2026-12-09: the "Släpp in agenter" rule already covers all of trythis.one; only the network secret is missing. INFRA's form was closed without saving. Next: with the owner's word, the agent shows the form itself (request_credential: host vilse-api.trythis.one, header x-trythis-agent-token, no prefix, same value as for critical), or the owner asks INFRA ("visa formuläret för vilse"). INFRA declined build-log access (not needed).
- The agent already sees Workers Builds results as GitHub check runs ("Workers Builds: vilse" on each commit); build logs are only in Cloudflare. One build failed (commit dd71ba4, 2026-12-09 16:18 UTC, reason not visible); later builds succeeded.
- Suggested to the owner 2026-12-08: code scanning (CodeQL default setup), repo is public (agent-rules AR-039): https://github.com/BadBagel47/vilse/settings/security_analysis.
- Pending (owner): delete the build-variable copy of `TRAFIKLAB_KEY` in Cloudflare; optional: delete the unused GitHub secret `TRAFIKLAB_KEY`.
- Dropped 2026-12-08: own Cloudflare account, "Edit Cloudflare Workers" token, secrets `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID` (replaced by Workers Builds).

## Owner guide (Workers Builds, as given 2026-12-08)

1. https://dash.cloudflare.com/?to=/:account/workers-and-pages/create → **Import a repository** → GitHub (if `BadBagel47/vilse` is not listed: give the Cloudflare GitHub app access to it) → choose `vilse`.
2. Project name `vilse` (must match `worker/wrangler.toml`). Under advanced settings: root directory `worker`; API token: the existing **shared build token** (do not create a new one). Build command empty, deploy command `npx wrangler deploy`. **Create and deploy.**
3. The Worker `vilse` → **Settings** → the **Variables and Secrets** card near *Domains & Routes* (NOT the one inside **Build**, which only reaches the build) → **Add**: type **Secret**, name `TRAFIKLAB_KEY`, value = the ResRobot v2.1 key from https://developer.trafiklab.se (your project → API keys) → **Deploy**.
4. Tell the agent "Klart". INFRA can walk through steps 1–2 if anything differs.
