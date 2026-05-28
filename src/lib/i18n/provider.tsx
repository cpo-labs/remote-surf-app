"use client";

import { createContext, useCallback, useContext, useMemo } from "react";

import { DEFAULT_LOCALE, type Locale, t as translate } from "./dict";

const LocaleContext = createContext<Locale>(DEFAULT_LOCALE);

/**
 * Client-Component-Provider. Bekommt die vom Server aufgeloeste Locale
 * (siehe `getServerLocale` in `./server.ts`) und stellt sie via Context
 * fuer alle `useT()`-Konsumenten bereit.
 *
 * Initial-Render bleibt zwischen Server + Client identisch, weil der Provider
 * exakt dieselbe Locale durchreicht — keine Hydration-Mismatches.
 */
export function LocaleProvider({
  locale,
  children,
}: {
  locale: Locale;
  children: React.ReactNode;
}) {
  return (
    <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>
  );
}

/**
 * Liefert die aktuelle Locale aus dem Provider. Fallback ist DEFAULT_LOCALE
 * (wenn die Komponente versehentlich ohne Provider montiert wird).
 */
export function useLocale(): Locale {
  return useContext(LocaleContext);
}

/**
 * Translation-Hook. Identisches Interface wie `t(locale, key, params)` aus
 * dem Dict-Modul, aber die Locale wird transparent aus dem Context geholt.
 *
 * `useCallback`-Memoization ist hier echt sinnvoll: viele Komponenten geben
 * `t` an Sub-Renderfunktionen weiter, und ohne Stable-Reference wuerde jedes
 * Render des Parents Children unnoetig neu rendern.
 */
export function useT(): (
  key: string,
  params?: Record<string, string | number>,
) => string {
  const locale = useContext(LocaleContext);
  return useCallback(
    (key: string, params?: Record<string, string | number>) =>
      translate(locale, key, params),
    [locale],
  );
}

/**
 * Sammelt sowohl die aktuelle Locale als auch den Translation-Helper in einem
 * Memo-Objekt. Praktisch wenn eine Komponente beides braucht (z.B. fuer
 * locale-abhaengige Datumsformatierung neben `t`).
 */
export function useTranslation(): {
  locale: Locale;
  t: ReturnType<typeof useT>;
} {
  const locale = useContext(LocaleContext);
  const t = useT();
  return useMemo(() => ({ locale, t }), [locale, t]);
}
