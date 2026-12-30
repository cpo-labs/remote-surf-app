"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { setLocaleAction } from "@/lib/i18n/actions";
import { LOCALES } from "@/lib/i18n/dict";
import { useLocale, useT } from "@/lib/i18n/provider";

export function LocaleSwitch() {
  const current = useLocale();
  const t = useT();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  return (
    <div
      role="radiogroup"
      aria-label={t("header.language")}
      className="flex border-2 border-ink"
    >
      {LOCALES.map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={option === current}
          disabled={isPending}
          onClick={() =>
            startTransition(async () => {
              await setLocaleAction(option);
              router.refresh();
            })
          }
          className="px-2 py-1.5 font-block text-xs leading-none uppercase aria-checked:bg-sun not-aria-checked:text-muted not-aria-checked:hover:text-ink"
        >
          {option}
        </button>
      ))}
    </div>
  );
}
