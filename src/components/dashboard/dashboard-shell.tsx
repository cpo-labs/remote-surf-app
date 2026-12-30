"use client";

import { useState } from "react";

import {
  SpotWizard,
  type EditableSpot,
} from "@/components/spot-wizard/spot-wizard";
import type { CalendarSummary } from "@/lib/calendar/types";
import type { PrioritizedTimeWindowConfig } from "@/lib/settings/time-windows";
import { cn } from "@/lib/utils";

import { BottomNav } from "./bottom-nav";
import { ScheduleSettings } from "./schedule-settings";
import { SpotList } from "./spot-list";
import { SyncBar } from "./sync-bar";
import type { DashboardSpot, DashboardTab } from "./types";
import { useSync } from "./use-sync";
import { Week } from "./week";

export interface DashboardSettings {
  calendarId: string;
  autoSyncEnabled: boolean;
  autoSyncIntervalHours: number;
  lastSyncAt: number | null;
  maxSessionsPerDay: number;
  sessionDurationMinutes: number;
  timeWindows: PrioritizedTimeWindowConfig;
}

/**
 * Wide screens show everything at once, small ones one tab at a time. Both
 * share the same markup, the tab only hides sections.
 */
export function DashboardShell({
  spots,
  maxSpots,
  days,
  calendars,
  hasTideSource,
  settings,
}: {
  spots: DashboardSpot[];
  maxSpots: number;
  days: string[];
  calendars: CalendarSummary[] | null;
  hasTideSource: boolean;
  settings: DashboardSettings;
}) {
  const [tab, setTab] = useState<DashboardTab>("week");
  const [wizard, setWizard] = useState<{ spot?: EditableSpot } | null>(null);
  const [autoSync, setAutoSync] = useState({
    enabled: settings.autoSyncEnabled,
    intervalHours: settings.autoSyncIntervalHours,
  });
  const sync = useSync({
    days: days.length,
    lastSyncAt: settings.lastSyncAt,
    hasNewSpot: spots.some((spot) => spot.insight.forecast === null),
    intervalHours:
      autoSync.enabled && spots.length > 0 ? autoSync.intervalHours : null,
  });
  const onlyIn = (name: DashboardTab) => (tab === name ? "" : "max-lg:hidden");

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-6 px-4 pt-6 pb-[calc(env(safe-area-inset-bottom)+6.5rem)] lg:grid-cols-[22rem_1fr] lg:gap-8 lg:px-6 lg:py-8">
      <div className={cn("lg:col-span-2", onlyIn("week"))}>
        <SyncBar
          calendarName={
            calendars?.find((c) => c.id === settings.calendarId)?.summary ?? null
          }
          sync={sync}
          canSync={spots.length > 0}
          autoSync={autoSync}
          onAutoSyncChange={setAutoSync}
          lastSyncAt={settings.lastSyncAt}
        />
      </div>
      <div className={onlyIn("spots")}>
        <SpotList
          spots={spots}
          maxSpots={maxSpots}
          onCreate={() => setWizard({})}
          onEdit={(spot) => setWizard({ spot })}
        />
      </div>
      <div className={onlyIn("week")}>
        <Week spots={spots} days={days} />
      </div>
      <div className={cn("lg:col-span-2", onlyIn("schedule"))}>
        <ScheduleSettings settings={settings} calendars={calendars} />
      </div>

      <BottomNav
        tab={tab}
        onTabChange={(next) => {
          setTab(next);
          window.scrollTo({ top: 0 });
        }}
        onSync={() => {
          // The result shows up in the week view.
          setTab("week");
          sync.run();
        }}
        isSyncing={sync.isRunning}
        canSync={spots.length > 0}
      />

      {wizard ? (
        <SpotWizard
          spot={wizard.spot}
          hasTideSource={hasTideSource}
          onClose={() => setWizard(null)}
        />
      ) : null}
    </div>
  );
}
