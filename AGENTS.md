# vilse – agent instructions

Read and follow the global agent rules first: https://raw.githubusercontent.com/BadBagel47/agent-rules/main/AGENTS.md (if the link cannot be read, fetch AGENTS.md from the repo BadBagel47/agent-rules via GitHub). This is a web project, so WEB.md in the same repo applies too.

- Current state, decisions and next steps: [HANDOFF.md](HANDOFF.md)
- Backlog: [BACKLOG.md](BACKLOG.md)

## Project rules

- GPS comes from the owner's library `BadBagel47/geo-kit` (pinned tag). Fixes to GPS behaviour are made in geo-kit first, never in this repo (geo-kit decision D-016).
- The Trafiklab API key never appears in client code or the repo. All ResRobot calls go through the Cloudflare Worker, which keeps the key as a secret.
