import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { user } from "@/lib/db/schema";
import { TEST_CALENDAR_ID, TEST_USER_EMAIL, type DevLoginState } from "@/lib/dev/flag";
import { syncForecastForSpot } from "@/lib/forecast/sync";
import { updateSettings } from "@/lib/settings/repository";
import { createSpot, deleteSpot, listSpotsForUser } from "@/lib/spots/repository";

/**
 * Standalone-Spots fuer den `dashboard`-Zustand. Bewusst zwei bekannte
 * Atlantik-Spots — Open-Meteo Marine (keyless) liefert dafuer Forecast ohne
 * jeden API-Key.
 * Sync still uebersprungen (ToS-Graubereich, brauchen pro-Spot-Konfiguration).
 */
const SEED_SPOTS: ReadonlyArray<{ name: string; lat: number; lng: number }> = [
  { name: "Ericeira", lat: 38.9667, lng: -9.4167 },
  { name: "Carcavelos", lat: 38.6797, lng: -9.3372 },
];

/** UserId des lokalen Test-Users, oder `null` wenn er noch nicht existiert. */
export async function getTestUserId(): Promise<string | null> {
  const [row] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, TEST_USER_EMAIL))
    .limit(1);
  return row?.id ?? null;
}

/**
 * Bringt den Test-User in den gewuenschten Einstiegs-Zustand. Idempotent:
 * jeder Aufruf loescht zuerst alle Spots des Users (cascade entfernt
 * Profile + Snapshots), sodass wiederholte Dev-Logins die App deterministisch
 * zuruecksetzen.
 */
export async function seedTestUserState(
  userId: string,
  state: DevLoginState,
): Promise<void> {
  // Sequenziell loeschen (kein Promise.all): SQLite im WAL-Modus ohne
  // umschliessende Transaktion — paralleles Loeschen mit FK-Cascades kann
  // sich verzahnen. Bei <=5 Spots sind die Roundtrips vernachlaessigbar.
  const existing = await listSpotsForUser(userId);
  for (const s of existing) {
    await deleteSpot(s.id, userId);
  }

  if (state === "onboarding") {
    // Kein Kalender, Onboarding offen -> Wizard ab Schritt 1 (Willkommen).
    await updateSettings(userId, {
      defaultCalendarId: null,
      onboardingCompletedAt: null,
    });
    return;
  }

  if (state === "spot-wizard") {
    // Platzhalter-Kalender gesetzt, Onboarding offen, keine Spots ->
    // Wizard ab Schritt 3 (Spot-Wizard).
    await updateSettings(userId, {
      defaultCalendarId: TEST_CALENDAR_ID,
      onboardingCompletedAt: null,
    });
    return;
  }

  // state === "dashboard": voll onboardeter User mit Spots + Forecast.
  await updateSettings(userId, {
    defaultCalendarId: TEST_CALENDAR_ID,
    onboardingCompletedAt: new Date(),
  });

  for (const seed of SEED_SPOTS) {
    const spot = await createSpot({
      userId,
      name: seed.name,
      lat: seed.lat,
      lng: seed.lng,
    });
    // Forecast best-effort holen (Open-Meteo Marine, keyless). Faellt der
    // Fetch aus, bleibt der Spot ohne Snapshots -> Dashboard zeigt den
    // "needs forecast"-Zustand statt zu crashen.
    try {
      await syncForecastForSpot({
        spotId: spot.id,
        lat: spot.lat,
        lng: spot.lng,
        timezone: spot.timezone,
        daysAhead: 14,
      });
    } catch {
      // best-effort — Forecast ist fuer den UI-Test nicht zwingend.
    }
  }
}
