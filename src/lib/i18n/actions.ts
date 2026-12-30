"use server";

import { cookies } from "next/headers";

import { requireUserId } from "@/lib/auth/session";
import { updateSettings } from "@/lib/settings/repository";

import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE } from "./cookies";
import { LOCALES, type Locale } from "./dict";

/** Switches the language. Guests keep it in a cookie, users in their settings. */
export async function setLocaleAction(input: Locale): Promise<void> {
  const locale = LOCALES.find((supported) => supported === input);
  if (!locale) return;
  (await cookies()).set(LOCALE_COOKIE, locale, {
    maxAge: LOCALE_COOKIE_MAX_AGE,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  const userId = await requireUserId().catch(() => null);
  if (userId) await updateSettings(userId, { locale });
}
