"use client";

import { X } from "lucide-react";
import Image from "next/image";
import { useSyncExternalStore } from "react";

import { useT } from "@/lib/i18n/provider";

/** Chromium offers this event, the DOM types do not know it yet. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
}

const DISMISSED_KEY = "rs_install_hint_dismissed";

type Hint = { kind: "ios" } | { kind: "prompt"; event: InstallPromptEvent } | null;

let hint: Hint = null;
let isReady = false;
const listeners = new Set<() => void>();

function setHint(next: Hint): void {
  hint = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!isReady) {
    isReady = true;
    detect();
  }
  return () => listeners.delete(listener);
}

/** Runs once in the browser: which way of installing works here, if any? */
function detect(): void {
  const isInstalled = window.matchMedia("(display-mode: standalone)").matches;
  if (isInstalled || localStorage.getItem(DISMISSED_KEY)) return;
  if (/iphone|ipad|ipod/i.test(navigator.userAgent)) {
    setHint({ kind: "ios" });
    return;
  }
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    setHint({ kind: "prompt", event: event as InstallPromptEvent });
  });
}

export function InstallHint() {
  const t = useT();
  const current = useSyncExternalStore(
    subscribe,
    () => hint,
    () => null,
  );
  if (!current) return null;

  function dismiss() {
    localStorage.setItem(DISMISSED_KEY, "1");
    setHint(null);
  }

  return (
    <aside className="paper flex items-start gap-4 p-4">
      <Image src="/icon-192.png" alt="" width={48} height={48} />
      <div className="flex-1">
        <h2 className="font-semibold">{t("install.title")}</h2>
        <p className="mt-0.5 text-sm text-muted">
          {t("install.body")} {current.kind === "ios" ? t("install.ios") : null}
        </p>
        {current.kind === "prompt" ? (
          <button
            type="button"
            className="stamp mt-3"
            onClick={() => void current.event.prompt().then(() => setHint(null))}
          >
            {t("install.button")}
          </button>
        ) : null}
      </div>
      <button
        type="button"
        className="icon-button -mt-1 -mr-1"
        onClick={dismiss}
        aria-label={t("common.close")}
      >
        <X className="size-4" strokeWidth={3} aria-hidden="true" />
      </button>
    </aside>
  );
}
