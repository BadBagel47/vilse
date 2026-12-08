# vilse – Handoff

- **Rules version:** agent rules v1.14
- Inventory: 2026-12-08 (new, empty repo: no branches, pull requests or issues besides the agent's work branch)
- **Project language:** not decided yet (Q1 in the run proposal)
- **Publishing:** planned: GitHub Pages for the app, Cloudflare Worker for the ResRobot proxy. Not set up yet.
- **Last updated:** 2026-12-08

## Current state

Nothing built yet. Run proposal shown 2026-12-08 (see BACKLOG.md, Proposed runs). Waiting for the owner's go-ahead and answers.

## Goals

Web app: tap a spot on the map and get the best public transport route there from where you stand. Mobile first; the owner tests in Brave on a Pixel 10 Pro. The owner does not code and works from the phone: the agent does everything it can and guides the owner step by step through what needs them (Trafiklab key, Cloudflare account, secrets).

## Decisions

- **2026-12-08 – geo-kit for GPS:** the owner confirmed: "Vi använder oss av geo-kit här". Position-only mode (`heading: false`), Swedish/English screens from geo-kit.

## Environment notes (2026-12-08)

- The agent can push to its session branch; push to `main` needs the owner's permission (Q5).
- The GitHub Pages API is not reachable from the agent's environment: enabling Pages may need one manual step by the owner.
- geo-kit can be read (public) but not written from this session.

## One-time actions

- Pending: Trafiklab API key (ResRobot v2.1), Cloudflare account + API token, GitHub Secrets for the Worker deploy, GitHub Pages enabled.
