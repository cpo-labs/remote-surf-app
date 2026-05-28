// Public surface fuer das i18n-System. Server-only-Helper wird bewusst NICHT
// re-exportiert — sonst zieht ein "use client"-Konsument den `headers`-Import
// in den Client-Bundle. Server-Components importieren `./server` direkt.
export {
  DEFAULT_LOCALE,
  LOCALES,
  t,
  type Locale,
} from "./dict";
export {
  LocaleProvider,
  useLocale,
  useT,
  useTranslation,
} from "./provider";
