import "server-only";

import { cookies, headers } from "next/headers";

import { auth } from "@/lib/auth";
import { getOrCreateSettings } from "@/lib/settings/repository";

import { parseAcceptLanguage } from "./accept-language";
import { LOCALES, type Locale } from "./dict";
import { LOCALE_COOKIE } from "./cookies";

/**
 * Liefert die Locale fuer den aktuellen Request.
 *
 * Praezedenz:
 *   1. Cookie `rs_locale` (vom Toggle gesetzt, funktioniert auch ohne Login).
 *   2. `user_settings.locale` aus der DB (langfristig persistiert).
 *   3. `Accept-Language`-Header des Browsers — fuer Erst-Besucher ohne
 *      Cookie/Login: deutscher Browser → `de`, sonst `en`.
 *
 * Cookie schlaegt DB, weil der Toggle den Cookie sofort setzt — die DB-
 * Persistierung passiert im selben Action-Call, aber `revalidatePath` /
 * `window.location.reload()` rennen schneller, sodass die DB unter Umstaenden
 * noch den alten Wert hat wenn der naechste Render startet. Cookie reflektiert
 * IMMER den letzten User-Klick.
 *
 * Fallback ist defensiv: jeder Fehlerpfad faellt auf die Browser-Sprache und
 * im aeussersten Fehlerfall (Header nicht lesbar) auf `en` — der Locale-Pfad
 * darf niemals den Render einer Seite blockieren.
 */
export async function getServerLocale(userId?: string): Promise<Locale> {
  // 1. Cookie — explizite User-Wahl, schlaegt alles andere.
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(LOCALE_COOKIE)?.value;
    if (raw && (LOCALES as readonly string[]).includes(raw)) {
      return raw as Locale;
    }
  } catch {
    // cookies() darf nur in Server-Components/Actions aufgerufen werden —
    // wenn der Aufruf-Kontext das nicht erlaubt, fallen wir auf DB durch.
  }

  // 2. DB-Locale des eingeloggten Users.
  let effectiveUserId = userId;
  if (!effectiveUserId) {
    try {
      const session = await auth.api.getSession({ headers: await headers() });
      effectiveUserId = session?.user?.id;
    } catch {
      return browserLocale();
    }
  }
  if (effectiveUserId) {
    try {
      const settings = await getOrCreateSettings(effectiveUserId);
      const raw = settings.locale;
      if (
        typeof raw === "string" &&
        (LOCALES as readonly string[]).includes(raw)
      ) {
        return raw as Locale;
      }
    } catch {
      // DB-Fehler — kein harter Bruch, runter auf Browser-Sprache.
    }
  }

  // 3. Erst-Besucher ohne Cookie und ohne persistierte Wahl → Browser-Sprache.
  return browserLocale();
}

/**
 * Ermittelt die Locale aus dem `Accept-Language`-Header des Browsers.
 * Wunschverhalten: deutscher Browser → `de`, alles andere → `en`.
 *
 * Wenn die Header gar nicht lesbar sind (z.B. falscher Aufruf-Kontext) ist die
 * Browser-Sprache unbekannt — dann gilt dieselbe Regel wie fuer "kein
 * Accept-Language": `en`. Bewusst NICHT `DEFAULT_LOCALE` ("de"), das ist die
 * Translation-Fallback-Sprache und eine andere Sache als die UI-Default-Wahl.
 */
async function browserLocale(): Promise<Locale> {
  try {
    const h = await headers();
    return parseAcceptLanguage(h.get("accept-language"));
  } catch {
    return "en";
  }
}
