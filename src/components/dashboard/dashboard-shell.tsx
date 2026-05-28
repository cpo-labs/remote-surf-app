"use client";

import { useMemo, useState } from "react";

import { BottomNav } from "@/components/dashboard/bottom-nav";
import { CalendarSettings } from "@/components/dashboard/calendar-settings";
import type { DashboardTab } from "@/components/dashboard/dashboard-tabs";
import { ForecastGrid } from "@/components/dashboard/forecast-grid";
import { SpotList, type SpotPin, type AreaPin } from "@/components/dashboard/spot-list";
import { SyncBar } from "@/components/dashboard/sync-bar";
import { WizardDrawer } from "@/components/spot-wizard/wizard-drawer";
import type {
  ConditionsProfileJSON,
  PrioritizedTimeWindowConfig,
} from "@/lib/db/schema";

import type { DashboardBlock, SerializedStatus } from "./types";

type Props = {
  spots: SpotPin[];
  /**
   * Area-Spots des Users (virtuelle Container). Werden in der SpotList als
   * Gruppen-Header gerendert und sind im Wizard als "Bestehende Area"
   * waehlbar. Leere Liste = keine Areas, alle Spots laufen als Standalones.
   */
  areas: AreaPin[];
  statuses: SerializedStatus[];
  profiles: Record<string, ConditionsProfileJSON>;
  maxSpots: number;
  defaultCalendarId: string;
  defaultCalendarName: string;
  forecastHorizonDays: number;
  autoSyncEnabled: boolean;
  autoSyncIntervalHours: number;
  lastAutoSyncAt: number | null;
  maxSessionsPerDay: number;
  /** Globale Session-Dauer (Minuten) — editierbar im Zeitplan/CalendarSettings. */
  sessionDurationMinutes: number;
  /**
   * 2-Bucket Time-Windows (weekdays Mo–Fr / weekends Sa–So) aus
   * `user_settings.timeWindows`, aufgeloest via `effectivePrioritizedWindows`.
   * Wird an CalendarSettings als initiale UI-Werte durchgereicht.
   */
  prioritizedTimeWindows: PrioritizedTimeWindowConfig;
};

export function DashboardShell({
  spots,
  areas,
  statuses,
  profiles,
  maxSpots,
  defaultCalendarId,
  defaultCalendarName,
  forecastHorizonDays,
  autoSyncEnabled,
  autoSyncIntervalHours,
  lastAutoSyncAt,
  maxSessionsPerDay,
  sessionDurationMinutes,
  prioritizedTimeWindows,
}: Props) {
  const [selectedSpotId, setSelectedSpotId] = useState<string | null>(
    spots[0]?.id ?? null,
  );
  // Aktiver Mobile-Tab. Auf Desktop (>= lg) ignoriert — dort rendert der
  // Desktop-Zweig immer das volle 2-Spalten-Layout.
  const [activeTab, setActiveTab] = useState<DashboardTab>("overview");

  // Tab-Wechsel setzt den Scroll auf den Seitenanfang. Ohne das landet man
  // im neuen Tab mittendrin, weil die Fenster-Scroll-Position des alten
  // Tabs erhalten bleibt (Tabs teilen sich denselben Scroll-Container).
  function handleTabChange(tab: DashboardTab) {
    setActiveTab(tab);
    // `behavior: "instant"` explizit — ein Tab-Wechsel soll hart auf den
    // Anfang springen, nicht weich scrollen (falls global `scroll-behavior:
    // smooth` gesetzt ist, wuerde der Default sonst animieren).
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  const blocks = useMemo<DashboardBlock[]>(() => {
    return statuses
      .filter((s): s is Extract<SerializedStatus, { kind: "match" }> => s.kind === "match")
      .flatMap((s) => s.blocks);
  }, [statuses]);

  const spotList = (
    <SpotList
      spots={spots}
      areas={areas}
      statuses={statuses}
      profiles={profiles}
      selectedSpotId={selectedSpotId}
      onSelect={setSelectedSpotId}
      maxSpots={maxSpots}
      forecastHorizonDays={forecastHorizonDays}
    />
  );
  const forecastGrid = (
    <ForecastGrid
      spots={spots}
      blocks={blocks}
      forecastHorizonDays={forecastHorizonDays}
    />
  );
  const calendarSettings = (
    <CalendarSettings
      defaultCalendarId={defaultCalendarId}
      defaultCalendarName={defaultCalendarName}
      maxSessionsPerDay={maxSessionsPerDay}
      sessionDurationMinutes={sessionDurationMinutes}
      prioritizedTimeWindows={prioritizedTimeWindows}
    />
  );

  return (
    // Mobile pb: Nav-Hoehe (~60px) + innerer Puffer (8px) + Safe-Area-Inset.
    // `pb-[calc(env(safe-area-inset-bottom)+4.5rem)]` greift auf Mobile.
    // `lg:pb-8` ueberschreibt das auf Desktop (>= 1024px), wo keine BottomNav
    // sichtbar ist — kein Extra-Puffer notwendig.
    <div className="w-full max-w-6xl mx-auto px-4 lg:px-6 py-5 lg:py-8 flex flex-col gap-5 lg:gap-6 pb-[calc(env(safe-area-inset-bottom)+4.5rem)] lg:pb-8">
      {/* SyncBar — Singleton: haelt den SYNC_TRIGGER-Listener, darf nicht
          doppelt gemountet sein. Desktop: immer sichtbar. Mobile: nur auf
          dem Uebersicht-Tab — auf Spots/Zeitplan via `hidden` ausgeblendet
          (der Window-Listener laeuft im versteckten Zustand weiter), damit
          der Status-Block nicht ueber jedem Tab klebt. Der prominente
          Sync-Trigger bleibt die BottomNav. */}
      <div className={activeTab === "overview" ? "" : "hidden lg:block"}>
        <SyncBar
          calendarName={defaultCalendarName}
          forecastHorizonDays={forecastHorizonDays}
          hasSpots={spots.length > 0}
          spotsCount={spots.length}
          autoSyncEnabled={autoSyncEnabled}
          autoSyncIntervalHours={autoSyncIntervalHours}
          lastAutoSyncAt={lastAutoSyncAt}
        />
      </div>

      {/* Desktop (>= lg): unveraendertes Layout — CalendarSettings + 2-Spalten-Grid. */}
      <div className="hidden lg:flex lg:flex-col lg:gap-6">
        {calendarSettings}
        <div className="grid gap-6 lg:grid-cols-[minmax(280px,360px)_1fr]">
          {spotList}
          {forecastGrid}
        </div>
      </div>

      {/* Mobile (< lg): Tab-Ansicht. Die fixe BottomNav schaltet `activeTab`. */}
      <div className="lg:hidden">
        {activeTab === "overview" && forecastGrid}
        {activeTab === "spots" && spotList}
        {activeTab === "schedule" && calendarSettings}
      </div>

      <BottomNav activeTab={activeTab} onSelect={handleTabChange} />

      <WizardDrawer />
    </div>
  );
}
