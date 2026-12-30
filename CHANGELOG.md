# Changelog

## 0.2.0

### Added

- Demo mode: `npm run demo` starts the app with example data, without a Google account or keys
- Spot cards show the forecast and explain why there is no session
- The direction a beach looks to can be set per spot. Before, every beach was treated as facing west
- `/api/cron/sync` updates calendars while no browser is open
- Tide heights from WorldTides, if a key is set
- Events the user moved are left alone

### Security

- Several people can use the same calendar. Before, a sync removed the sessions of the others
- Moved sessions stay, also after a move by weeks or after their original end
- Failed database queries no longer put tokens into logs and responses
- The database file is readable for its owner only
- Content Security Policy and other security headers
- Narrower Google permissions. Users have to sign in again and accept them
- Forecast sources have a minimum interval per spot, so clicking "Sync now" repeatedly does not cost money

### Changed

- New interface for desktop and phone. The spot wizard went from eight steps to five
- Sessions disappear from the calendar when no day fits any more. Before, the last ones stayed
- A new forecast is written in batches, which makes a hosted database usable
- `/api/cron/sync` reports single forecasts and events that failed
- One database driver (libSQL) for local files and hosted databases
- Migrations replace `db:push`. Databases from 0.1 cannot be upgraded, and events written by 0.1 stay in the calendar until you delete them
- Node.js 22.12 or newer is required

### Removed

- Stormglass source, which was not in use
- Areas that grouped several spots
- `googleapis`, `better-sqlite3`, `shadcn` and other dependencies

## 0.1.0

First public version.
