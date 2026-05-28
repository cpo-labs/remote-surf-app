"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";

import { auth } from "@/lib/auth";
import { getGoogleAccessToken } from "@/lib/auth/google-token";
import { deleteEvent } from "@/lib/calendar/events";
import { db } from "@/lib/db";
import {
  calendarBlock,
  conditionsProfile,
  spot,
} from "@/lib/db/schema";
import { updateSettings } from "@/lib/settings/repository";
import type { ActionResult } from "@/lib/spots/actions";

export interface ResetAccountSummary {
  eventsDeleted: number;
  eventsFailed: number;
  spotsDeleted: number;
}

async function requireUserId(): Promise<string> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    throw new Error("Not authenticated");
  }
  return session.user.id;
}

/**
 * "Account auf Anfangsstatus zurueck":
 *  - loescht alle Calendar-Events die wir je angelegt haben
 *  - loescht Spots (+ cascade: profiles/snapshots/sun_times/blocks/scores)
 *  - loescht globale Conditions-Profile (spotId NULL — werden nicht per cascade
 *    abgeraeumt, weil sie an keinen Spot haengen)
 *  - setzt `onboardingCompletedAt` + `defaultCalendarId` auf null, damit der
 *    User nach dem Reset wieder im Onboarding-Wizard von vorne startet
 *    (Willkommen → Kalender → erster Spot).
 *  - laesst user, session, account stehen — der User bleibt eingeloggt und
 *    muss sich nicht neu mit Google anmelden.
 */
export async function resetAccountAction(): Promise<
  ActionResult<ResetAccountSummary>
> {
  try {
    const userId = await requireUserId();

    // 1) Alle bekannten Blocks (mit googleEventId + calendarId) laden
    const blocks = await db
      .select({
        id: calendarBlock.id,
        googleEventId: calendarBlock.googleEventId,
        googleCalendarId: calendarBlock.googleCalendarId,
      })
      .from(calendarBlock)
      .where(eq(calendarBlock.userId, userId));

    // 2) Google-Events loeschen (best effort, per-event try/catch).
    //    Wenn kein Token verfuegbar: Events zaehlen als failed, DB-Cleanup
    //    laeuft trotzdem.
    const accessToken = await getGoogleAccessToken(userId);

    let eventsDeleted = 0;
    let eventsFailed = 0;

    if (accessToken) {
      for (const block of blocks) {
        if (!block.googleEventId || !block.googleCalendarId) continue;
        try {
          await deleteEvent({
            accessToken,
            calendarId: block.googleCalendarId,
            eventId: block.googleEventId,
          });
          eventsDeleted += 1;
        } catch (error: unknown) {
          if (isAlreadyGoneError(error)) {
            // User hat das Event im Kalender selbst schon geloescht — passt.
            eventsDeleted += 1;
            continue;
          }
          eventsFailed += 1;
        }
      }
    } else {
      eventsFailed = blocks.filter(
        (b) => b.googleEventId && b.googleCalendarId,
      ).length;
    }

    // 3) DB-Cleanup
    //    Wir loeschen Spots — cascade kuemmert sich um conditions_profile
    //    (spotId set), forecast_snapshot, sun_time, match_score, calendar_block.
    //    Global-Profiles (spotId NULL) muessen wir manuell killen.
    //    calendar_block via user_id zuerst loeschen — schon der spot-cascade
    //    wuerde sie wegraeumen, aber wir machen es vorher explizit damit ein
    //    Spot-Delete-Fehlschlag nicht Block-Reste ohne lebenden Spot hinterlaesst.
    const spotRows = await db
      .select({ id: spot.id })
      .from(spot)
      .where(eq(spot.userId, userId));
    const spotsDeleted = spotRows.length;

    await db.delete(calendarBlock).where(eq(calendarBlock.userId, userId));
    await db.delete(spot).where(eq(spot.userId, userId));
    await db
      .delete(conditionsProfile)
      .where(eq(conditionsProfile.userId, userId));

    // 4) Onboarding-Flag + Kalender-Wahl zuruecksetzen. Ohne das greift in
    //    page.tsx der "onboardingDone"-Bypass (onboardingCompletedAt !== null)
    //    und der User landet nach dem Reset in einem leeren Dashboard statt
    //    im Onboarding-Wizard. Mit dem Reset auf null startet er wieder bei
    //    Schritt 1 — echtes "von vorne anfangen".
    await updateSettings(userId, {
      onboardingCompletedAt: null,
      defaultCalendarId: null,
    });

    revalidatePath("/");

    return {
      ok: true,
      data: {
        eventsDeleted,
        eventsFailed,
        spotsDeleted,
      },
    };
  } catch (error: unknown) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Reset failed",
    };
  }
}

/**
 * Google Calendar antwortet mit 404 (Not Found) oder 410 (Gone), wenn das
 * Event bereits geloescht oder nie sichtbar war. Beides ist fuer uns ein
 * Erfolg ("ist weg") und kein Fehler.
 */
function isAlreadyGoneError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const maybe = error as { code?: unknown; status?: unknown };
  const code = typeof maybe.code === "number" ? maybe.code : undefined;
  const status = typeof maybe.status === "number" ? maybe.status : undefined;
  const value = code ?? status;
  return value === 404 || value === 410;
}
