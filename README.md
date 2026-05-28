# remote-surf

[![CI](https://github.com/cpo-labs/remote-surf-app/actions/workflows/ci.yml/badge.svg)](https://github.com/cpo-labs/remote-surf-app/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](.nvmrc)

> Forecast-driven calendar blocking for surfers. The wave decides when you go.

`remote-surf` flips the usual logic around: instead of checking surf forecasts
and hoping you still have time in the day, it watches the forecast for your
favorite spots and **pre-blocks calendar slots** when conditions match your
preferences — before meetings and appointments can claim them.

The bet: surf sessions that are already on the calendar in the right
conditions, at the right spots, in your preferred time windows, actually
happen. Surf sessions that aren't, usually don't.

## Status

**Alpha. Built for one user, opened up for others to try.**

This is a personal project that grew far enough to share. It works for the
author's use case (single user, Google Calendar, European spots). It is
self-hostable, locally runnable, and uses SQLite. Production-readiness for
other setups is not guaranteed — issues and PRs welcome.

## What it does

- Pulls multi-source surf forecasts (wave height, period, direction, wind,
  tide) for spots you select
- Matches forecast windows against your preferences (which conditions count
  as "surfable" for you, on which spots, at which times of day)
- Writes matched windows as blocks into your Google Calendar — automatically,
  before meetings can land there
- Re-syncs on a schedule so forecast revisions update your calendar in near
  real-time

## Tech stack

- **Frontend**: Next.js 16 (App Router), React 19, TypeScript, Tailwind v4
- **Backend**: Next.js server actions, Drizzle ORM, SQLite (via
  `better-sqlite3`)
- **Auth**: `better-auth` with Google OAuth
- **Map**: Leaflet + OpenStreetMap (Nominatim for geocoding)
- **Calendar**: Google Calendar API
- **Forecast sources**: Open-Meteo Marine, multi-source merge with
  divergence detection
- **Testing**: Playwright (E2E), Vitest (unit), coverage via v8

## Quick start

```bash
# 1. Clone
git clone https://github.com/cpo-labs/remote-surf-app.git
cd remote-surf-app

# 2. Install
npm install

# 3. Configure
cp .env.example .env.local
# → fill in GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, AUTH_SECRET, etc.

# 4. Initialize the database
npm run db:push

# 5. Run
npm run dev
# → http://localhost:3000
```

You'll need:

- A Google Cloud project with OAuth 2.0 credentials + Calendar API enabled
- An `AUTH_SECRET` for `better-auth` (any 32+ character random string)
- Locally writable disk for the SQLite database

See [`.env.example`](.env.example) for the full list.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — full module map, forecast
  pipeline, match engine, calendar sync.
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — Google OAuth setup, env vars,
  self-hosting options, smoke tests.

## How it works

```
┌─────────────────┐   ┌──────────────────┐   ┌─────────────────────┐
│  Forecast APIs  │ → │  Multi-source    │ → │  Match engine       │
│  (Open-Meteo,   │   │  merge + tide    │   │  (your prefs ×      │
│  others…)       │   │  resolution      │   │   forecast windows) │
└─────────────────┘   └──────────────────┘   └──────────┬──────────┘
                                                        │
┌─────────────────┐   ┌──────────────────┐   ┌──────────▼──────────┐
│ Google Calendar │ ← │  Sync engine     │ ← │  Matched sessions   │
│  (blocks live   │   │  (idempotent,    │   │  (with reasoning)   │
│  here)          │   │  diff-aware)     │   │                     │
└─────────────────┘   └──────────────────┘   └─────────────────────┘
```

Key design choices:

- **Forecast persistence**: forecasts are cached locally so you can re-run
  matching without hammering APIs and to detect when revisions change
  earlier decisions.
- **Idempotent calendar sync**: re-running the sync never creates duplicate
  events. Events carry a deterministic external ID derived from spot + time
  window.
- **Multi-source divergence detection**: when two forecast sources disagree
  significantly for the same spot/time, the match engine flags the window
  rather than silently picking one.

## Project structure

```
remote-surf/
├── src/
│   ├── app/              Next.js App Router pages + server actions
│   ├── components/       UI components (dashboard, map, settings)
│   ├── lib/
│   │   ├── auth/         better-auth config + Google token handling
│   │   ├── db/           Drizzle schema + connection
│   │   ├── forecast/     Forecast fetching, merging, persistence
│   │   ├── match/        Match engine (preferences × forecast)
│   │   ├── spots/        Spot model + OSM enrichment
│   │   └── sync/         Google Calendar sync (idempotent)
│   └── ...
├── drizzle/              SQL migrations
├── scripts/              Dev/diagnostic scripts (not deployed)
├── tests/                Playwright E2E + Vitest unit tests
└── public/               Static assets
```

## Roadmap

This is early. Concretely planned:

- More forecast sources + source-quality weighting
- Tide-window matching with explicit safety margins
- Spot enrichment from OSM (break type, hazard hints)
- Multi-user support (currently scoped to one user per instance)
- MCP server so AI assistants can query "is there a session worth taking
  tomorrow morning?"

## Deploying publicly

If you host this under a jurisdiction that requires a legal imprint or
privacy disclosure (e.g. Germany / DSGVO), add your own `/impressum` and
`/datenschutz` routes — they were deliberately removed from the open-source
codebase because they are operator-specific and not part of the application
itself. Linking them from the footer/menu is up to you.

## Contributing

PRs welcome — please open an issue first to discuss bigger changes since the
internal architecture is still moving.

Quick start for contributors:

```bash
npm install
npm run db:push      # initialize SQLite
npm run dev          # start dev server
npm run test:unit    # unit tests
npm run test:e2e     # E2E (requires Playwright browsers installed)
```

Code style is enforced via ESLint + TypeScript strict mode.

## License

[MIT](LICENSE) — do what you want, no warranty.

## Credits

Forecast data: [Open-Meteo](https://open-meteo.com) (free, no API key
required for basic use), among others.

Map tiles: [OpenStreetMap](https://www.openstreetmap.org) contributors.
