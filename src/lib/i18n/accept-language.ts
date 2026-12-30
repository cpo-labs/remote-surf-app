import type { Locale } from "./dict";

/**
 * First supported language of an `Accept-Language` header. Browsers send the
 * list in order of preference, so the q values can be ignored.
 */
export function parseAcceptLanguage(header: string | null): Locale {
  for (const part of (header ?? "").toLowerCase().split(",")) {
    const tag = part.split(";")[0]?.trim() ?? "";
    if (tag === "de" || tag.startsWith("de-")) return "de";
    if (tag === "en" || tag.startsWith("en-")) return "en";
  }
  return "en";
}
