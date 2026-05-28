import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";

import { db } from "@/lib/db";
import { isDevLoginEnabled } from "@/lib/dev/flag";

// better-auth already requests openid/email/profile by default for Google.
// Only declare the extra scopes we need on top.
//
// Voller `calendar`-Scope (nicht nur `calendar.events` + `.readonly`): das
// Onboarding bietet "neuen Kalender anlegen" an — `calendars.insert` (siehe
// `src/lib/calendar/create.ts`) braucht den vollen Scope, `calendar.events`
// allein reicht dafuer NICHT (→ 403 insufficient permissions). Der volle
// Scope deckt zugleich readonly (Kalenderliste) + events (Bloecke schreiben)
// mit ab.
const GOOGLE_CALENDAR_SCOPES = ["https://www.googleapis.com/auth/calendar"];

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: "sqlite",
  }),
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
  // Email/Passwort wird AUSSCHLIESSLICH fuer den lokalen Dev-Test-Login
  // aktiviert (`/api/dev-login`). `isDevLoginEnabled()` ist auf Production /
  // Vercel hart `false` -> dort ist email/password deaktiviert, der echte
  // Login laeuft nur ueber Google. Siehe `src/lib/dev/flag.ts`.
  emailAndPassword: {
    enabled: isDevLoginEnabled(),
  },
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID ?? "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      scope: GOOGLE_CALENDAR_SCOPES,
      accessType: "offline",
      prompt: "consent",
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7, // 7 days (Testing-mode Google token max)
    updateAge: 60 * 60 * 24, // refresh every 24h
  },
});

export type Session = typeof auth.$Infer.Session;
