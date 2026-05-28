"use client";

import { useEffect, useState } from "react";

import { useT } from "@/lib/i18n";

import { IosInstallAnimation } from "./ios-install-animation";

/**
 * `beforeinstallprompt` ist (noch) nicht in den DOM-Typen — minimal selbst
 * deklariert. Chromium-basierte Browser feuern es, wenn die PWA-Kriterien
 * erfuellt sind (Manifest + Icons + HTTPS).
 */
type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

type Mode = "hidden" | "ios" | "installable";

const DISMISS_KEY = "rs_install_hint_dismissed";

/**
 * Prominente Install-Anleitung auf der Landing-Page (fuer Gaeste, vor dem Login).
 *
 * Zwei Pfade, plattformabhaengig:
 *  - **iOS Safari** kennt keinen programmatischen Install — wir zeigen eine
 *    animierte iPhone-Demo, die den Teilen → Zum Home-Bildschirm-Flow
 *    vorspielt (siehe `IosInstallAnimation`).
 *  - **Chromium** (Android, Desktop) feuert `beforeinstallprompt` — wir fangen
 *    es ab und bieten einen echten "Installieren"-Button.
 *
 * Nicht gezeigt wenn: die App bereits im Standalone-Modus laeuft (also schon
 * installiert) oder der User die Karte einmal weggeklickt hat.
 */
export function InstallHint() {
  const t = useT();
  const [mode, setMode] = useState<Mode>("hidden");
  const [prompt, setPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone ===
        true;
    if (standalone) return;

    try {
      if (localStorage.getItem(DISMISS_KEY) === "1") return;
    } catch {
      // localStorage kann im Private-Mode werfen — dann zeigen wir den Hint,
      // das ist die harmlosere Variante.
    }

    const ua = window.navigator.userAgent;
    const isIOS =
      /iphone|ipad|ipod/i.test(ua) ||
      // iPadOS 13+ meldet sich als "Macintosh" — Touch-Support entlarvt es.
      (/macintosh/i.test(ua) && "ontouchend" in document);

    if (isIOS) {
      // Mount-Detection ist rein client-seitig (userAgent / matchMedia /
      // localStorage) — der Modus kann nicht im Render bestimmt werden, ohne
      // einen SSR-Hydration-Mismatch zu riskieren. Ein einmaliger setState im
      // Mount-Effect ist hier das korrekte Muster.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMode("ios");
      return;
    }

    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPrompt(event as BeforeInstallPromptEvent);
      setMode("installable");
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  if (mode === "hidden") return null;

  async function handleInstall() {
    if (!prompt) return;
    await prompt.prompt();
    const choice = await prompt.userChoice;
    // Lehnt der User den nativen Prompt ab, merken wir uns das — sonst
    // erscheint die Karte bei jedem Reload erneut. Bei "accepted" verbirgt
    // sie kuenftig ohnehin der Standalone-Check.
    if (choice.outcome === "dismissed") {
      try {
        localStorage.setItem(DISMISS_KEY, "1");
      } catch {
        // ignorieren — siehe handleDismiss.
      }
    }
    setPrompt(null);
    setMode("hidden");
  }

  function handleDismiss() {
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // ignorieren — schliessen funktioniert auch ohne Persistenz fuer
      // diese Sitzung.
    }
    setMode("hidden");
  }

  return (
    <aside
      aria-labelledby="install-hint-title"
      className="relative w-full max-w-md mx-auto"
    >
      <div className="polaroid-card polaroid-card-rotate-r p-5 pb-7 flex flex-col gap-4">
        {/* Kopfzeile: App-Icon + Titel + Dismiss */}
        <div className="flex items-start gap-3 pr-7">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/icon-192.png"
            alt=""
            width={44}
            height={44}
            className="size-11 rounded-lg shrink-0 mt-0.5"
          />
          <div className="flex-1 min-w-0">
            <p className="font-tape text-[9px] tracking-[0.25em] uppercase text-[var(--stone)]/50 dark:text-white/40">
              {t("installHint.eyebrow")}
            </p>
            <h2
              id="install-hint-title"
              className="font-stencil text-lg leading-none text-[var(--surf-deep)] dark:text-white mt-0.5"
            >
              {t("installHint.headline")}
            </h2>
          </div>
        </div>

        {/* Erklaer-Text: Warum installieren */}
        <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">
          {mode === "ios"
            ? t("installHint.iosBodyExpanded")
            : t("installHint.installableBody")}
        </p>

        {mode === "ios" ? (
          /* iOS: animierte iPhone-Demo des "Zum Home-Bildschirm"-Flows */
          <IosInstallAnimation />
        ) : (
          /* Android/Chromium: echter Install-Button */
          <button
            type="button"
            onClick={handleInstall}
            className="ink-stamp ink-stamp-yellow self-start"
          >
            {t("installHint.installButton")}
          </button>
        )}
      </div>

      {/* Dismiss-Button ausserhalb des Polaroid-Flows — absolute positioniert */}
      <button
        type="button"
        onClick={handleDismiss}
        aria-label={t("installHint.dismiss")}
        title={t("installHint.dismiss")}
        className="absolute top-3 right-3 grid size-7 place-items-center rounded-sm text-zinc-400 hover:text-[var(--surf-coral)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--volcom-yellow)] z-10"
      >
        <CloseGlyph />
      </button>
    </aside>
  );
}

function CloseGlyph() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
    >
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}
