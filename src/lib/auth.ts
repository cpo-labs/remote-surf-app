import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";

import { db } from "@/lib/db";
import { isDemoMode } from "@/lib/demo/mode";

// The narrowest scopes that cover every call in lib/calendar/google.ts. None
// of them allows deleting a calendar, changing its sharing or its settings.
const GOOGLE_CALENDAR_SCOPES = [
  // Offer the list of calendars to pick from.
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  // Create the surf calendar during onboarding.
  "https://www.googleapis.com/auth/calendar.app.created",
  // Write sessions into any calendar the user picks, shared ones included.
  "https://www.googleapis.com/auth/calendar.events",
];

export const auth = betterAuth({
  database: drizzleAdapter(db, { provider: "sqlite" }),
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
  // Password login exists only for the local demo user. See lib/demo/mode.ts.
  emailAndPassword: { enabled: isDemoMode() },
  // Missing in the demo and while building.
  socialProviders: process.env.GOOGLE_CLIENT_ID
    ? {
        google: {
          clientId: process.env.GOOGLE_CLIENT_ID,
          clientSecret: process.env.GOOGLE_CLIENT_SECRET,
          scope: GOOGLE_CALENDAR_SCOPES,
          accessType: "offline",
          prompt: "consent",
        },
      }
    : {},
  session: {
    // Google expires refresh tokens after 7 days while the OAuth consent
    // screen is in testing mode, so a longer session would only look valid.
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
  },
});
