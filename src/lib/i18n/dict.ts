import de from "./de.json";
import en from "./en.json";

export type Locale = "de" | "en";

export const LOCALES: readonly Locale[] = ["en", "de"];

/** Every dotted path in en.json that leads to a text. */
type PathsOf<T> = {
  [K in keyof T & string]: T[K] extends string ? K : `${K}.${PathsOf<T[K]>}`;
}[keyof T & string];

export type MessageKey = PathsOf<typeof en>;
export type MessageParams = Record<string, string | number>;

const MESSAGES: Record<Locale, unknown> = { de, en };

/** Looks up a text and fills in `{placeholders}`. Falls back to English. */
export function t(
  locale: Locale,
  key: MessageKey,
  params: MessageParams = {},
): string {
  const text = lookUp(MESSAGES[locale], key) ?? lookUp(en, key) ?? key;
  return text.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    String(params[name] ?? placeholder),
  );
}

function lookUp(messages: unknown, key: string): string | undefined {
  let node = messages;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : undefined;
}
