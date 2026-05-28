import type { Locale } from "./dict";

/**
 * Parst einen `Accept-Language`-HTTP-Header zu einer unterstuetzten Locale.
 *
 * Browser senden die Sprach-Tags bereits nach q-Wert vorsortiert (hoechste
 * Praeferenz zuerst). Wir laufen die Tags in dieser Reihenfolge ab und nehmen
 * die erste, die wir auf `de` oder `en` abbilden koennen — eine `de`-Variante
 * (`de`, `de-DE`, `de-AT`, …) vor einer `en`-Variante → `de`.
 *
 * Ohne Header oder ohne erkennbares Tag: `en` (Wunschverhalten — Default ist
 * Englisch, Deutsch nur bei explizit deutschem Browser).
 *
 * Reine Funktion ohne IO — bewusst aus `server.ts` ausgelagert, damit sie
 * ohne das dortige `server-only`-Gate unit-testbar bleibt.
 */
export function parseAcceptLanguage(header: string | null): Locale {
  if (!header) return "en";
  const tags = header
    .toLowerCase()
    .split(",")
    .map((part) => part.split(";")[0]!.trim())
    .filter(Boolean);
  for (const tag of tags) {
    if (tag === "de" || tag.startsWith("de-")) return "de";
    if (tag === "en" || tag.startsWith("en-")) return "en";
  }
  return "en";
}
