"use server";

import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";

import { auth } from "@/lib/auth";
import { updateSettings } from "@/lib/settings/repository";

import { LOCALES, type Locale } from "./dict";
import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE } from "./cookies";

/**
 * Setzt die UI-Sprache. Funktioniert IMMER (auch ohne Login) via Cookie.
 * Wenn der User eingeloggt ist, wird die Praeferenz zusaetzlich in der DB
 * persistiert — so bleibt sie nach Logout/Re-Login erhalten.
 *
 * Dedizierte Action statt `updateSettingsAction({ locale })`, weil letztere
 * `requireUserId()` aufruft und ohne Session stumm fehlschlaegt — der Toggle
 * auf der Login-Seite wuerde gar nichts tun.
 */
export async function setLocaleAction(
  locale: Locale,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(LOCALES as readonly string[]).includes(locale)) {
    return { ok: false, error: `Invalid locale: ${locale}` };
  }

  // Cookie immer setzen — auch wenn die DB-Persistierung spaeter fehlschlaegt.
  // `httpOnly: false` damit Client-Code (z.B. Datums-Formatter) den Wert
  // ohne Server-Roundtrip lesen kann. `secure` greift unter HTTPS (prod) und
  // ist in `next dev` auf HTTP egal — der Cookie wird trotzdem gesetzt.
  const cookieStore = await cookies();
  cookieStore.set(LOCALE_COOKIE, locale, {
    maxAge: LOCALE_COOKIE_MAX_AGE,
    path: "/",
    sameSite: "lax",
    httpOnly: false,
    secure: process.env.NODE_ENV === "production",
  });

  // Optional: bei eingeloggtem User auch in der DB festhalten. Fehler hier
  // sind kein User-sichtbares Problem — das Cookie tut's auch alleine.
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (session?.user?.id) {
      await updateSettings(session.user.id, { locale });
    }
  } catch {
    // Silent: Locale-Toggle ist niedrig-stakes, ein zweiter Klick fixt es.
  }

  revalidatePath("/");
  return { ok: true };
}
