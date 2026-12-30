# Architecture

remote-surf is one Next.js application with a SQLite database. There is no separate backend and no queue.

## One sync, step by step

```mermaid
sequenceDiagram
  participant U as Browser or cron
  participant R as sync/run.ts
  participant P as Forecast providers
  participant D as SQLite
  participant C as Calendar
  U->>R: refreshForecastsForUser
  R->>P: fetch per spot
  P-->>R: hourly points
  R->>D: upsert per spot, source and hour
  U->>R: syncCalendarForUser
  R->>D: read forecast
  R->>R: evaluateSpot, resolveSlotConflicts, limitPerDay
  R->>C: create, update, delete events
  R->>D: remember the events
```

The two halves are separate on purpose. A broken calendar login does not stop the forecast from updating, and a failing forecast source does not touch the calendar.

## Where things are

| Path | Contents |
| --- | --- |
| `src/app/` | The page, plus the routes `api/auth`, `api/cron/sync` and `api/demo` |
| `src/components/` | `landing`, `onboarding`, `dashboard`, `spot-wizard`, `map`, `layout`, `ui` |
| `src/lib/forecast/` | Sources, storage, merging, sun times |
| `src/lib/match/` | Rating of an hour, cutting sessions. Pure functions |
| `src/lib/sync/` | Evaluation of a spot, conflicts, the sync itself |
| `src/lib/calendar/` | Calendar interface, Google client, reconciliation |
| `src/lib/spots/`, `profiles/`, `settings/` | What the user configured |
| `src/lib/demo/` | Demo mode: login, invented forecast, local calendar |
| `src/lib/db/` | Schema, connection, migrations |
| `src/lib/i18n/` | English and German texts |

Files named `actions.ts` are server actions. They read the user id from the session and never accept one from the client. Files named `repository.ts` contain the database access.

## Forecast

A source implements `ForecastProvider` (`src/lib/forecast/types.ts`): an id, a rank per group of values, a minimum interval, `isEnabled()` and `fetch()`. `providers/index.ts` lists all of them.

| Source | Delivers | Active | Asked per spot |
| --- | --- | --- | --- |
| `open-meteo-marine` | Waves and wind | always | every 15 minutes at most |
| `worldtides` | Tide heights | with `WORLDTIDES_API_KEY` | once a day at most |
| `demo` | Invented values | only in demo mode, then alone | with every sync |

`sync.ts` calls the enabled sources in parallel and stores one row per spot, source and hour. If one fails, the others are still saved. `merge.ts` combines the rows when they are read: for each value the highest ranked source that has one wins. Rows of a source that is no longer enabled are deleted with the next fetch.

Sunrise and sunset are calculated, not fetched.

## Rating

`match/engine.ts` compares one hour with the conditions of a spot.

- Height, period, energy and wind outside their limits make the hour red. For energy and wind, 10 % above the limit only cost points.
- Swell up to 45° outside the wanted direction is fine, up to 90° costs points, beyond that is red.
- The limit for the wind depends on where it comes from. The direction the beach looks to splits the compass into offshore, left, right and onshore.
- The tide only costs points. The five phases are percentiles of the heights known for the spot, with fixed values until there are enough.
- What is left of 100 points decides: 75 and more is green, 40 and more is yellow.

`match/slots.ts` cuts the time windows into sessions and rates each one by its worst hour. Days, hours and weekends are those at the spot, not at the server. The cut starts at the beginning of the day, so sessions keep their times during the day.

`sync/evaluate.ts` puts this together for one spot. The calendar sync and the spot cards both use it, which is why a card always explains what the sync did.

## Calendar

`calendar/sync.ts` makes the calendar match the plan. Every event carries four private properties: a random tag of the user (`user_settings.calendar_tag`), the spot, and the start and end we planned. An event belongs to a session if spot and start time are the same.

- Only events with the user's own tag are ever read, changed or deleted. The tag differs per user and per installation, so several people can share one calendar.

- Running a sync twice changes nothing the second time.
- An event whose times differ from the planned ones was moved by the user. It is left alone from then on, wherever and whenever it was moved. New sessions avoid its time.
- An event that has started is left alone.
- If a spot has no forecast at all, its events stay.
- If the user picks another calendar, the events move there, except for those the user moved.

`calendar/types.ts` defines what the sync needs from a calendar. `google.ts` implements it over the REST API, `demo/calendar.ts` for the demo, and the tests bring their own.

## Data

`src/lib/db/schema.ts` is the source of truth. Besides the tables of better-auth (`user`, `session`, `account`, `verification`) there are:

| Table | One row per |
| --- | --- |
| `spot` | Spot |
| `conditions_profile` | Spot, with the wanted conditions as JSON |
| `forecast_snapshot` | Spot, source and hour |
| `calendar_block` | Session written to a calendar |
| `user_settings` | User |

After a change to the schema, `npm run db:generate` writes the migration and `npm run db:migrate` applies it.

## Security

- `src/proxy.ts` sends a Content Security Policy with a new nonce per response. The remaining security headers are in `next.config.ts`.
- `db/errors.ts` replaces every failed query by an error without its values. Drizzle would put all parameters into the message, Google tokens included, and other libraries log it.
- `db/file.mjs` creates the database file readable for its owner only.
- Google access is limited to three scopes, see `src/lib/auth.ts`.

## Demo mode

`npm run demo` sets `DEMO_MODE=true` and uses its own database file. The forecast and the calendar are replaced behind their interfaces, everything in between is the real code. Because the demo opens a login without a password, it is refused in production builds and on Vercel, see `src/lib/demo/mode.ts`.

## Tests

- `tests/unit`: rating, sessions, conflicts, sources with recorded responses, texts
- `tests/integration`: calendar sync, storage, separation of users, cron route and the whole demo, each against a real SQLite file
- `tests/e2e`: Playwright clicks through the demo on a desktop and a phone screen

`RUN_PROVIDER_SMOKE=1 npm run test:unit -- provider-smoke` calls the real Open-Meteo API.
