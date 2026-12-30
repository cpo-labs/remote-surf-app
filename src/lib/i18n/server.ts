import "server-only";

import { cookies, headers } from "next/headers";

import { getCurrentUser } from "@/lib/auth/session";
import { getOrCreateSettings } from "@/lib/settings/repository";

import { parseAcceptLanguage } from "./accept-language";
import { LOCALE_COOKIE } from "./cookies";
import { LOCALES, type Locale } from "./dict";

/**
 * Language for this request. The cookie comes first because the switch in the
 * header sets it for guests as well. Then the saved setting of the user, then
 * the language of the browser.
 */
export async function getServerLocale(): Promise<Locale> {
  const chosen = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = LOCALES.find((supported) => supported === chosen);
  if (locale) return locale;

  const browser = parseAcceptLanguage((await headers()).get("accept-language"));
  const user = await getCurrentUser();
  if (!user) return browser;
  // This may create the settings, so the browser language becomes the saved one.
  return (await getOrCreateSettings(user.id, { initialLocale: browser })).locale;
}
