# Deployment

remote-surf is built to run on your own machine or a single small VM. It
uses SQLite, so there is no separate database to provision. The defaults
target a single-user setup.

## Requirements

- Node.js 20+ (see [`.nvmrc`](../.nvmrc))
- A Google Cloud project with OAuth 2.0 credentials and the Calendar API
  enabled
- Write access to a local filesystem (for the SQLite database)

## Google OAuth setup

1. Open the [Google Cloud Console](https://console.cloud.google.com), create
   a new project (or reuse an existing one).
2. Enable the **Google Calendar API** in *APIs & Services → Library*.
3. Configure the OAuth consent screen. Add scopes:
   - `openid`
   - `email`
   - `profile`
   - `https://www.googleapis.com/auth/calendar`
   - `https://www.googleapis.com/auth/calendar.events`
4. Create credentials:
   - *Application type*: Web application
   - *Authorized redirect URI*: `http://localhost:3000/api/auth/callback/google`
     for local dev, your production URL for deployment.
5. Copy the **client ID** and **client secret** into `.env.local`.

While the app is in test mode in your Google Cloud project, only test users
you add to the OAuth consent screen can sign in. For a single-operator
self-hosted deployment, this is usually fine.

## Environment variables

See `.env.example` for the full list. The required ones:

```bash
AUTH_SECRET=<32+ character random string>
GOOGLE_CLIENT_ID=<from Google Cloud Console>
GOOGLE_CLIENT_SECRET=<from Google Cloud Console>
DATABASE_URL=file:./data/remote-surf.db
```

Optional:

```bash
STORMGLASS_API_KEY=<paid stormglass.io key>
WORLDTIDES_API_KEY=<paid worldtides.info key>
```

Open-Meteo needs no key and is enabled by default.

## Database

```bash
npm run db:push        # initialize / apply pending migrations
npm run db:studio      # browse the DB locally (Drizzle Studio)
```

The SQLite file lives at `data/remote-surf.db` by default. Back it up like
any other file — the schema is documented in `src/lib/db/schema.ts` and the
migrations are committed under `drizzle/`.

## Local development

```bash
npm install
cp .env.example .env.local
# fill in env vars
npm run db:push
npm run dev
```

The dev server runs at `http://localhost:3000`.

## Production deployment

Any platform that runs a Next.js standalone server works. Common options:

### Vercel

`vercel deploy` works out of the box. Watch out for the SQLite caveat: a
Vercel function's filesystem is ephemeral, so a SQLite file at `data/` will
not survive deployments. For Vercel, use [Turso](https://turso.tech) or
another networked SQLite-compatible backend by changing `DATABASE_URL` to a
remote URL — `@libsql/client` is already in the dependencies.

### Self-hosted (VPS, Docker, etc.)

A long-running Node process plus a persistent volume for the SQLite file is
all you need. Example for a basic systemd unit:

```ini
[Service]
WorkingDirectory=/opt/remote-surf
Environment=NODE_ENV=production
EnvironmentFile=/opt/remote-surf/.env.local
ExecStart=/usr/bin/node /opt/remote-surf/.next/standalone/server.js
Restart=always
```

Build for production with `npm run build`. The output goes to `.next/`.

## Smoke tests against a deployed instance

```bash
E2E_BASE_URL=https://your-instance.example.com npm run test:smoke:deployed
```

The smoke config refuses to start without `E2E_BASE_URL` set — there is no
hardcoded fallback URL.

## Legal pages

The codebase does **not** ship `/impressum` or `/datenschutz` routes. If
your deployment is subject to a jurisdiction that requires them (e.g.
Germany / DSGVO), add them yourself and link them from the footer. They
are operator-specific by nature.
