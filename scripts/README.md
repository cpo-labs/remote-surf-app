# scripts/

Operational and diagnostic scripts for working with a local remote-surf
instance. These are **not** part of the runtime — they are tools you run
manually when you need to inspect, debug, or one-off-modify the local
database.

All scripts read `.env.local` for configuration.

## Diagnostics (read-only)

| Script | What it does |
|--------|-------------|
| `diagnose-real-user.ts` | Inspects why the match pipeline produces zero or unexpected slots for a given user. Read-only. |
| `diagnose-tide-compare.ts` | Compares tide data across forecast sources to find divergence. |
| `preview-calendar-candidates.ts` | Prints which surf-session windows *would* be written to Google Calendar on the next sync, without actually writing. |
| `debug-calendar-blocks.ts` | Walks the Google Calendar sync end-to-end against the local DB and prints the diff. Useful when the calendar-sync misbehaves. |

## End-to-end integration scripts

| Script | What it does |
|--------|-------------|
| `integration-test.ts` | Standalone end-to-end check: forecast → match → calendar sync, in one process. Calls `process.exit()` with a status code. Run manually, not part of `npm test`. |

## Other helpers

| Script | What it does |
|--------|-------------|
| `smoke-test-regions.ts` | Creates one fake user per supported region and runs the full match flow. Useful for verifying region-coverage. Does not touch the main test user. |
| `test-sf-login.ts` | Probes the Surfline session/cookie flow. |
| `test-sf-urls.ts` | Validates Surfline URL parsing across regions. |

## Dev tools

`scripts/dev/` contains browser-driven UX inspection tools:

- `walkthrough.mjs` — interactive walk through key user flows
- `ux-audit.mjs` — Playwright-based screenshot audit of the dashboard

Run them with `node scripts/dev/<name>.mjs` after the dev server is running.

## Running

```bash
# Most scripts:
npx tsx scripts/<name>.ts

# Dev tools (plain mjs):
node scripts/dev/<name>.mjs
```

You'll need an initialized local database (`npm run db:push`) and a
configured `.env.local`.

## Adding new scripts

- Diagnostic scripts go directly in `scripts/`
- Browser-driven tools go in `scripts/dev/`
- **Integration or unit tests do not belong here** — put them in `tests/`
- Add a one-line description to this README so the script is discoverable
