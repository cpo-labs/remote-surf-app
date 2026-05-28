import de from "./de.json";
import en from "./en.json";

/**
 * Unterstuetzte UI-Sprachen. Default ist `"de"` — der Initial-Stand der App.
 * Toggle im Header schaltet pro User (persistiert in `user_settings.locale`).
 *
 * Bewusst kein next-intl / react-i18next: fuer DE/EN ohne Plural-Rules /
 * ICU-MessageFormat reicht ein eigener Dictionary-Loader. Bundle-Cost ist
 * praktisch null (zwei JSON-Files, keine Runtime).
 */
export type Locale = "de" | "en";

export const LOCALES: readonly Locale[] = ["de", "en"];
export const DEFAULT_LOCALE: Locale = "de";

const DICTS = { de, en } as const;

type DictNode =
  | string
  | { [key: string]: DictNode };

/**
 * Dot-Path-Lookup im Dictionary. Key z.B. `"header.signIn"` → Wert string.
 * Fallback-Strategie:
 *   1. Treffer in der angeforderten Locale → zurueck.
 *   2. Treffer in DEFAULT_LOCALE → zurueck (verhindert Bruch bei fehlenden
 *      Translations in der Zweit-Sprache).
 *   3. Key roh zurueck (devtool-Signal: "diese Translation fehlt komplett").
 *
 * `params`-Ersetzung: `{name}` → entsprechender Wert. Mehrfach-Vorkommen
 * werden alle ersetzt (global regex).
 */
export function t(
  locale: Locale,
  key: string,
  params?: Record<string, string | number>,
): string {
  const primary = resolveKey(DICTS[locale], key);
  const fallback =
    primary === null && locale !== DEFAULT_LOCALE
      ? resolveKey(DICTS[DEFAULT_LOCALE], key)
      : null;
  const raw = primary ?? fallback ?? key;
  if (!params) return raw;
  return applyParams(raw, params);
}

function resolveKey(dict: DictNode, key: string): string | null {
  const parts = key.split(".");
  let cursor: DictNode = dict;
  for (const part of parts) {
    if (typeof cursor !== "object" || cursor === null) return null;
    if (!(part in cursor)) return null;
    cursor = cursor[part];
  }
  return typeof cursor === "string" ? cursor : null;
}

function applyParams(
  raw: string,
  params: Record<string, string | number>,
): string {
  let out = raw;
  for (const [k, v] of Object.entries(params)) {
    out = out.replace(new RegExp(`\\{${k}\\}`, "g"), String(v));
  }
  return out;
}
