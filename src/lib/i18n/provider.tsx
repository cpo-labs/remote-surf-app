"use client";

import { createContext, useCallback, useContext } from "react";

import { t, type Locale, type MessageKey, type MessageParams } from "./dict";

const LocaleContext = createContext<Locale>("en");

/** Hands the locale chosen on the server to all client components. */
export function LocaleProvider({
  locale,
  children,
}: {
  locale: Locale;
  children: React.ReactNode;
}) {
  return <LocaleContext value={locale}>{children}</LocaleContext>;
}

export function useLocale(): Locale {
  return useContext(LocaleContext);
}

export type Translate = (key: MessageKey, params?: MessageParams) => string;

export function useT(): Translate {
  const locale = useLocale();
  return useCallback((key, params) => t(locale, key, params), [locale]);
}
