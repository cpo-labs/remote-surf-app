"use client";

import { CalendarClock, MapPin, RefreshCw, Waves } from "lucide-react";
import { useEffect, useState } from "react";

import { useT } from "@/lib/i18n";

import {
  DASHBOARD_TABS,
  SYNC_STATE_EVENT,
  SYNC_TRIGGER_EVENT,
  type DashboardTab,
  type SyncStateEventDetail,
} from "./dashboard-tabs";

const TAB_ICONS: Record<
  DashboardTab,
  typeof Waves
> = {
  overview: Waves,
  spots: MapPin,
  schedule: CalendarClock,
};

type Props = {
  activeTab: DashboardTab;
  onSelect: (tab: DashboardTab) => void;
};

/**
 * Feste Bottom-Navigation — nur Mobile (`lg:hidden`). Drei Tabs plus ein
 * hervorgehobener Sync-Button. Der Sync-Button loest den Sync ueber
 * `SYNC_TRIGGER_EVENT` aus (die `SyncBar` fuehrt ihn aus) und spiegelt den
 * Lauf-Status via `SYNC_STATE_EVENT` (Spinner).
 */
export function BottomNav({ activeTab, onSelect }: Props) {
  const t = useT();
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    function onState(event: Event) {
      const detail = (event as CustomEvent<SyncStateEventDetail>).detail;
      setSyncing(detail?.kind === "running");
    }
    window.addEventListener(SYNC_STATE_EVENT, onState);
    return () => window.removeEventListener(SYNC_STATE_EVENT, onState);
  }, []);

  function handleSync() {
    window.dispatchEvent(new CustomEvent(SYNC_TRIGGER_EVENT));
  }

  return (
    <nav
      aria-label={t("bottomNav.ariaLabel")}
      // Safe-Area-Inset-Bottom auf der <nav> selbst: die untere Flaeche des
      // Navigationsbereichs wird um den iOS-Home-Indicator-Inset vergroessert.
      // Zusaetzlich hat der innere Wrapper `pt-2 pb-2` — so bleibt zwischen
      // den Button-Unterkanten und dem Inset-Beginn immer Luft, auch wenn der
      // Inset 0 ist (Android / non-notch). Ergebnis: auf iPhone 13/15 liegen
      // die Icons sauber ueber dem Home-Indicator, auf 320px kein Overflow.
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      className="lg:hidden fixed bottom-0 inset-x-0 z-40 border-t-[3px] border-[var(--stone)] bg-white dark:bg-zinc-950"
    >
      {/* Innerer Wrapper: fester vertikaler Puffer UEBERHALB des Insets. */}
      <div className="flex items-stretch gap-1.5 px-2 pt-2 pb-2">
        {DASHBOARD_TABS.map((tab) => {
          const Icon = TAB_ICONS[tab.id];
          const active = tab.id === activeTab;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelect(tab.id)}
              aria-current={active ? "page" : undefined}
              // min-h-[56px]: etwas groesseres Touch-Target (Apple HIG: 44pt,
              // wir nehmen 56px fuer komfortablen Tap auf kleinen Screens).
              className={`flex flex-1 flex-col items-center justify-center gap-1 rounded-sm py-2 min-h-[56px] font-stencil text-[10px] uppercase tracking-[0.08em] transition-colors ${
                active
                  ? // Aktiver Tab: navy gefuellt. NICHT gelb — Sync-Button
                    // ist das einzige Gelb, sonst konkurrieren zwei Flaechen.
                    "bg-[var(--surf-deep)] text-white dark:bg-white dark:text-[var(--surf-deep)]"
                  : "text-[var(--surf-deep)]/55 dark:text-white/55 hover:text-[var(--surf-deep)] dark:hover:text-white"
              }`}
            >
              <Icon strokeWidth={2.25} className="size-5 shrink-0" aria-hidden="true" />
              <span className="leading-none">{t(tab.labelKey)}</span>
            </button>
          );
        })}
        {/* Sync — hervorgehobener 4. Punkt: durchgehend gelb + Stempel-Schatten. */}
        <button
          type="button"
          onClick={handleSync}
          aria-label={t("bottomNav.sync")}
          className="flex flex-1 flex-col items-center justify-center gap-1 rounded-sm py-2 min-h-[56px] font-stencil text-[10px] uppercase tracking-[0.08em] bg-[var(--volcom-yellow)] text-[var(--surf-deep)] border-2 border-[var(--stone)] shadow-[2px_2px_0_var(--stone)] active:translate-y-0.5 active:shadow-[1px_1px_0_var(--stone)]"
        >
          <RefreshCw
            strokeWidth={2.5}
            className={`size-5 shrink-0 ${syncing ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          <span className="leading-none">{t("bottomNav.sync")}</span>
        </button>
      </div>
    </nav>
  );
}
