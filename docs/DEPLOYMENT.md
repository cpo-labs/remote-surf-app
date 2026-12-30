# Deployment

remote-surf is a Node.js server with a SQLite file. A small virtual machine or a computer at home is enough.

## Requirements

- Node.js 22.12 or newer
- A folder the app can write to, for the database
- A Google Cloud project, see below
- Internet access while building, because the fonts are downloaded from Google Fonts and then served by the app itself

## Google sign-in

1. Open the [Google Cloud Console](https://console.cloud.google.com) and create a project.
2. Enable the **Google Calendar API** under *APIs & Services > Library*.
3. Set up the consent screen and add these scopes:

   | Scope | Used for |
   | --- | --- |
   | `https://www.googleapis.com/auth/calendar.calendarlist.readonly` | Offering your calendars to choose from |
   | `https://www.googleapis.com/auth/calendar.app.created` | Creating the surf calendar |
   | `https://www.googleapis.com/auth/calendar.events` | Writing sessions into the calendar you picked |

   They do not allow deleting a calendar or changing who can see it. When signing in, all three boxes have to be ticked.
4. Create an OAuth client of the type *Web application*. Add this redirect URI, with your own address in front:

   ```text
   http://localhost:3000/api/auth/callback/google
   ```

5. Copy client id and secret into `.env.local`.

While the consent screen is in testing mode, only the test users you list there can sign in, and Google ends their login after seven days. After publishing the app both limits are gone, but Google shows a warning until it has verified the app.

## Install

```bash
git clone https://github.com/cpo-labs/remote-surf-app.git
cd remote-surf-app
npm ci
cp .env.example .env.local
```

Fill in `.env.local`. The [README](../README.md#configuration) explains every variable. Then:

```bash
npm run db:migrate
npm run build
npm start
```

The server listens on port 3000. `npm start -- --port 8080` changes that. Put a reverse proxy with HTTPS in front of it if it should be reachable from outside, and set `BETTER_AUTH_URL` to the public address. The app sends its own Content Security Policy and other security headers. `Strict-Transport-Security` is up to the proxy.

### systemd

```ini
[Unit]
Description=remote-surf
After=network-online.target

[Service]
WorkingDirectory=/opt/remote-surf-app
ExecStart=/usr/bin/npm start
Restart=always
User=remote-surf

[Install]
WantedBy=multi-user.target
```

`.env.local` is read from the working directory.

## Sync while nobody is looking

Auto-sync in the browser only runs while the page is open. For the rest there is an endpoint that syncs all users who switched auto-sync on. Set `CRON_SECRET` and call it from any scheduler, for example every six hours with cron. The first line repeats the secret for cron:

```cron
CRON_SECRET=...
0 */6 * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/sync
```

It answers with the number of users, how many of them were synced, and a list `errors`. The list also names single forecasts and calendar entries that failed, while the rest of that user went through. It never contains tokens or keys. Without `CRON_SECRET` the endpoint always answers 401.

## Hosting without a disk

Platforms like Vercel do not keep files. Use a hosted libSQL database such as [Turso](https://turso.tech) there: set `DATABASE_URL` to its `libsql://` address and `DATABASE_AUTH_TOKEN` to its token, and run `npm run db:migrate` once with the same values. The app refuses to start on Vercel with a local file.

This setup is less tested than a plain server with a file.

## Updates and backups

```bash
git pull
npm ci
npm run db:migrate
npm run build
```

Then restart the server. Everything worth keeping is in the database file. To back it up while the server runs, use this command:

```bash
(umask 077 && sqlite3 data/remote-surf.db ".backup backup.db")
```

The file contains the Google tokens of all users. The app keeps the original readable for its own user only, and `umask 077` does the same for the copy.

Databases from version 0.1 cannot be upgraded. Start with a new file.

## Check an instance

```bash
npx playwright install chromium
E2E_BASE_URL=https://surf.example.com npm run test:e2e
```

This only looks at the public pages.

## Running it for others

- Depending on your country, a public site needs a legal notice and a privacy policy. The app does not include them. `src/components/layout/footer.tsx` is the place to link yours.
- The free Open-Meteo API is for non-commercial use and has a daily limit.
- The map tiles come from openstreetmap.org, which has a [usage policy](https://operations.osmfoundation.org/policies/tiles/).
