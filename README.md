![remote-surf: planned sessions for the next ten days, and the spots behind them](docs/images/hero.png)

# remote-surf

[![CI](https://github.com/cpo-labs/remote-surf-app/actions/workflows/ci.yml/badge.svg)](https://github.com/cpo-labs/remote-surf-app/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A self-hosted web app that compares the surf forecast with the conditions you like and blocks the matching hours in your Google Calendar.

Surf apps show forecasts, calendars show meetings. Checking one against the other is manual work, and by the time you have done it the good morning is taken. remote-surf does it for you: it plans the best sessions of the next ten days and updates them when the forecast changes.

## Try it

You need [Node.js](https://nodejs.org) 22.12 or newer.

```bash
git clone https://github.com/cpo-labs/remote-surf-app.git
cd remote-surf-app
npm ci
npm run demo
```

Open http://localhost:3000 and click "Open the demo". There is no Google account, no API key and no configuration involved. The demo uses three spots in Portugal, an invented forecast and a calendar that only exists in a local file. It starts fresh every time.

## What it does

![Dashboard with spots on the left and the planned week on the right](docs/images/week-desktop.png)

- **Plans sessions.** Dark blocks are good conditions and mark you as busy. Outlined blocks are okay and leave the time free, so others can still book it.
- **Explains itself.** A spot without a session says what got in the way, and on how many days.
- **Respects your day.** Sessions only land in the time windows you allow, in daylight, and never more per day than you want.
- **Picks the best spot.** If several work at the same time, the better score wins. Favorites get a bonus.
- **Keeps its hands off.** Move or resize a session in your calendar and it stays where you put it. Appointments it did not write are never changed, also not those of other remote-surf users in a shared calendar.

You describe each spot once: which waves you like, where the beach looks, how much wind from which side is fine, and which tide works.

![Setting the swell direction of a spot, shown as a cone on the map](docs/images/spot-desktop.png)

It works on the phone too and can be installed as an app. The interface comes in English and German.

| Week | Spots | Schedule |
| --- | --- | --- |
| ![Week view on a phone](docs/images/week-mobile.png) | ![Spot list on a phone](docs/images/spots-mobile.png) | ![Schedule settings on a phone](docs/images/schedule-mobile.png) |

## Use it with your own calendar

1. Create an OAuth client in the Google Cloud Console. [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#google-sign-in) lists the steps.
2. Create your configuration and fill in the first four values:

   ```bash
   cp .env.example .env.local
   ```

3. Create the database and start the app:

   ```bash
   npm run db:migrate
   npm run build
   npm start
   ```

Sign in at http://localhost:3000. A short wizard asks for a calendar, your time windows and the first spot.

## How it works

```mermaid
flowchart LR
  A[Forecast sources] --> B[(SQLite)]
  B --> C[Rate every hour<br>against your conditions]
  C --> D[Cut into sessions<br>and pick the best]
  D --> E[Google Calendar]
  E -. moved events .-> D
```

Each sync runs through the same steps:

1. Fetch wave height, period, direction and wind per hour from [Open-Meteo](https://open-meteo.com) and store them.
2. Rate each hour. Outside your limits means red. Inside, the score from 0 to 100 drops with the distance from the ideal: little wind, medium height, long period.
3. Cut your time windows into sessions. A session is as good as its worst hour.
4. Drop overlaps and everything beyond the daily maximum, best score first.
5. Create, update or delete calendar events until the calendar matches the plan.

The rating is plain arithmetic in [`src/lib/match/engine.ts`](src/lib/match/engine.ts), without any model behind it. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) describes the modules.

## Configuration

All settings are environment variables. For local use they live in `.env.local`.

| Variable | Required | Meaning |
| --- | --- | --- |
| `BETTER_AUTH_SECRET` | yes | Signs session cookies. `openssl rand -base64 32` creates one. |
| `BETTER_AUTH_URL` | yes | Address of the app, e.g. `http://localhost:3000`. |
| `GOOGLE_CLIENT_ID` | yes | OAuth client from the Google Cloud Console. |
| `GOOGLE_CLIENT_SECRET` | yes | Belongs to the client id. |
| `DATABASE_URL` | no | SQLite file or libSQL server. Default: `file:./data/remote-surf.db`. |
| `DATABASE_AUTH_TOKEN` | no | Only for a libSQL server such as Turso. |
| `CRON_SECRET` | no | Opens `/api/cron/sync`, so sessions update while the page is closed. |
| `WORLDTIDES_API_KEY` | no | Tide heights from [WorldTides](https://www.worldtides.info), a paid API. |

### Add a forecast source

Sources are small objects behind one interface. Implement `ForecastProvider` from [`src/lib/forecast/types.ts`](src/lib/forecast/types.ts) and add it to the list in [`src/lib/forecast/providers/index.ts`](src/lib/forecast/providers/index.ts). Its `rank` decides which source wins when several deliver the same value. The rest fills the gaps. `minIntervalMinutes` limits how often it is asked about the same spot.

Please check the terms of a source before you use it. Contributions that scrape websites or use somebody's login will not be merged.

## Limits

- **The forecast is for open water.** Open-Meteo knows nothing about the sandbank or the headland at your spot. Expect to adjust the wave height range once or twice.
- **Pins on land get no waves.** Close to shore the wave model can hit a land cell. Put the pin a little out to sea.
- **Ten days at most.** From day eight on the forecast is a trend, and the app marks it as such.
- **No free tide data.** Without a WorldTides key the tide preference has no effect. That integration is tested against sample responses, not against the live service.
- **"Sync now" does not always fetch.** Open-Meteo is asked at most every 15 minutes per spot, WorldTides once a day. In between the stored forecast is used.
- **Deleted sessions come back.** If you delete a session in Google Calendar and the conditions still match, the next sync creates it again. Move it instead, or change the spot.
- **Google Calendar only,** and five spots per person.
- **Google's 7-day limit.** While your OAuth app is in testing mode, Google ends the login after seven days and you have to sign in again.
- **Alpha.** The database layout can still change between versions.

## Development

```bash
npm run dev          # with your own .env.local
npm run lint
npm run typecheck
npm run test:unit
npm run build
```

The end-to-end tests start the demo by themselves and click through it. They need a browser once:

```bash
npx playwright install chromium
npm run test:e2e
```

Built with Next.js, React, TypeScript, Tailwind CSS, Drizzle, better-auth and Leaflet. Bug reports and pull requests are welcome, see [CONTRIBUTING.md](CONTRIBUTING.md).

## License and credits

[MIT](LICENSE). Made by CPO / AppSales Labs.

Forecast data by [Open-Meteo](https://open-meteo.com) (CC BY 4.0, the free API is for non-commercial use). Maps by [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.
