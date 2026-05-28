# Architecture

This document explains how remote-surf is wired together end-to-end.

## High-level flow

```
┌──────────────────┐   ┌──────────────────┐   ┌─────────────────────┐
│ Forecast sources │ → │  Persist layer   │ → │  Match engine       │
│ (Open-Meteo, …)  │   │  (SQLite snaps)  │   │  (prefs × forecast) │
└──────────────────┘   └──────────────────┘   └──────────┬──────────┘
                                                         │
┌──────────────────┐   ┌──────────────────┐   ┌──────────▼──────────┐
│ Google Calendar  │ ← │  Sync engine     │ ← │  Match results      │
│  (events live)   │   │  (idempotent)    │   │  (with reasoning)   │
└──────────────────┘   └──────────────────┘   └─────────────────────┘
```

A single sync run executes these steps in order:

1. **Fetch forecasts** for each spot from the configured providers.
2. **Persist snapshots** to SQLite, one row per `(spot, source, validAt)`.
3. **Match** persisted snapshots against the user's preferences.
4. **Resolve conflicts** when two spots compete for the same time window.
5. **Sync to Google Calendar**: create new events, update changed ones,
   delete events whose forecast moved out of range.

## Module map

```
src/
├── app/                      Next.js App Router pages + server actions
├── components/
│   ├── auth/                 LoginCard
│   ├── layout/               Header, footer, navigation
│   ├── dashboard/            Forecast grid, spot list, sync bar
│   ├── map/                  Leaflet wrapper
│   ├── onboarding/           First-run wizard
│   ├── pwa/                  PWA install hints
│   ├── spot-wizard/          Multi-stage spot creation flow
│   └── ui/                   Generic primitives (button, input, …)
├── lib/
│   ├── auth/                 better-auth config + Google token handling
│   ├── calendar/             Google Calendar create/list/sync
│   ├── db/                   Drizzle schema + connection
│   ├── forecast/
│   │   ├── providers/        One file per upstream forecast source
│   │   ├── persist.ts        Snapshot persistence
│   │   ├── sun-times.ts      Daylight window computation (local)
│   │   ├── sync.ts           High-level orchestrator
│   │   └── types.ts          Shared types
│   ├── i18n/                 Translation pipeline (de/en)
│   ├── match/                Match engine + slot builder
│   ├── profiles/             Per-spot conditions profile
│   ├── settings/             User settings (time windows, horizons)
│   ├── spots/                Spot model, repository, enrichment
│   └── sync/                 High-level sync action used by the UI
└── ...
```

## Forecast providers

Only genuine APIs are bundled by default. Adding a new provider means:

1. Implement `ForecastProvider` in `src/lib/forecast/providers/<name>.ts`.
2. Export it from `src/lib/forecast/index.ts`.
3. Add it to the `PROVIDERS` array in `src/lib/forecast/sync.ts`.

Active providers:

| Provider | Endpoint | Auth | Notes |
|----------|----------|------|-------|
| Open-Meteo Marine | `marine-api.open-meteo.com` | none | Default baseline. Free, keyless. |
| Stormglass | `api.stormglass.io` | API key | Optional, paid. Multi-model aggregator. |
| WorldTides | `worldtides.info/api/v3` | API key | Optional, paid. High-fidelity tide. |

The sync orchestrator calls providers in parallel with `Promise.allSettled`,
so one provider failing does not block the others.

## Match engine

`src/lib/match/engine.ts` evaluates a forecast point against a conditions
profile and produces:

- **status**: `green` (matches) or `red` (one or more conditions fail)
- **failedFields**: which conditions blocked a red verdict (used by the UI
  to explain "why no session today")
- **score**: numeric quality used to rank competing slots on the same day

The engine is pure. It does not read from the DB or call APIs — it takes
fully-resolved inputs and returns a verdict. This makes it cheap to unit-
test (`tests/unit/match-engine.spec.ts`).

## Slot builder

Forecasts are point-in-time samples (typically hourly). Sessions are
windows (typically 2-3 hours). `src/lib/match/slots.ts` groups consecutive
matching samples into surfable windows, with explicit handling for:

- **Variable resolution**: 1h sources mixed with 3h sources from the same
  upstream day.
- **Gap tolerance**: short missing points are interpolated; longer gaps
  break the window.

## Calendar sync

`src/lib/calendar/sync.ts` is idempotent. It computes a deterministic
external ID per `(spot, time-window)` so that re-running the sync never
creates duplicate events. Three operations:

- **Create** events that match the forecast but don't exist in Calendar yet.
- **Update** events whose underlying forecast changed (e.g. forecast
  revision pushed the time window 30 min earlier).
- **Delete** events whose forecast no longer matches.

## Data model

Drizzle ORM over SQLite. The `src/lib/db/schema.ts` file is the source of
truth. Key tables:

- `user`, `session`, `verification` — auth (better-auth standard schema)
- `user_settings` — calendar id, time windows, horizons
- `spot` — places the user surfs (with optional area-parent relation)
- `forecast_snapshot` — one row per `(spot, source, validAt)`
- `match_score` — match output, persisted for the dashboard
- `sun_time` — sunrise/sunset cache per spot

## Onboarding

`src/components/onboarding/onboarding-wizard.tsx` walks the user through:

1. Google Calendar connection (or create a fresh "Surf" calendar)
2. Default time windows (morning/lunch/afternoon/evening)
3. Session duration
4. First spot

The wizard is dismissed via `user_settings.onboardingCompletedAt`. Existing
users with a calendar and at least one spot are bypassed automatically.
