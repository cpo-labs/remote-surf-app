"use client";

import { useTransition } from "react";

import { type Locale, useLocale, useT } from "@/lib/i18n";
import { setLocaleAction } from "@/lib/i18n/actions";

/**
 * Kompakter DE/EN-Sprachschalter fuer den Header — zwei Segmente, das aktive
 * gelb gefuellt. Sitzt direkt links neben dem Benutzer-Avatar.
 *
 * Der Locale-Wechsel laeuft ueber ein Server-Cookie (`setLocaleAction`);
 * danach ein Reload, damit der Server-Render die neue Sprache traegt. Ein
 * Sprachwechsel passiert selten — der Full-Reload ist hier vertretbar.
 */
export function LocaleSwitcher() {
  const currentLocale = useLocale();
  const t = useT();
  const [isPending, startTransition] = useTransition();

  function switchTo(next: Locale) {
    if (next === currentLocale || isPending) return;
    startTransition(async () => {
      const result = await setLocaleAction(next);
      if (!result.ok) {
        // Silent fail — niedrig-stakes, der Klick laesst sich wiederholen.
        return;
      }
      window.location.reload();
    });
  }

  const options: Array<{ value: Locale; label: string }> = [
    { value: "de", label: t("header.languageDE") },
    { value: "en", label: t("header.languageEN") },
  ];

  return (
    <div
      role="radiogroup"
      aria-label={t("header.languageToggleAriaLabel")}
      className="inline-flex items-center overflow-hidden rounded-sm border border-[var(--stone)]/30 dark:border-white/20"
    >
      {options.map((opt) => {
        const isActive = opt.value === currentLocale;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={isActive}
            disabled={isActive || isPending}
            onClick={() => switchTo(opt.value)}
            className={`px-2 py-1 font-stencil text-[11px] leading-none tracking-[0.1em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--volcom-yellow)] disabled:cursor-default ${
              isActive
                ? "bg-[var(--volcom-yellow)] text-[var(--stone)]"
                : "text-zinc-500 hover:bg-[var(--volcom-yellow)]/15 hover:text-[var(--surf-deep)] dark:text-zinc-400 dark:hover:text-white"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
