"use client";

import { CalendarClock, MapPin, RefreshCw, Waves } from "lucide-react";

import { useT } from "@/lib/i18n/provider";
import { cn } from "@/lib/utils";

import type { DashboardTab } from "./types";

const TABS = [
  { id: "week", icon: Waves },
  { id: "spots", icon: MapPin },
  { id: "schedule", icon: CalendarClock },
] as const satisfies ReadonlyArray<{ id: DashboardTab; icon: unknown }>;

const ITEM =
  "flex min-h-14 flex-1 flex-col items-center justify-center gap-1.5 font-label text-xs font-semibold tracking-wide uppercase";

/** Tab bar for small screens. The sync button sticks out on purpose. */
export function BottomNav({
  tab,
  onTabChange,
  onSync,
  isSyncing,
  canSync,
}: {
  tab: DashboardTab;
  onTabChange: (tab: DashboardTab) => void;
  onSync: () => void;
  isSyncing: boolean;
  canSync: boolean;
}) {
  const t = useT();
  return (
    <nav
      aria-label={t("nav.label")}
      className="fixed inset-x-0 bottom-0 z-40 flex gap-2 border-t-3 border-ink bg-paper px-3 pt-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] lg:hidden"
    >
      {TABS.map(({ id, icon: Icon }) => (
        <button
          key={id}
          type="button"
          aria-current={id === tab ? "page" : undefined}
          onClick={() => onTabChange(id)}
          className={cn(ITEM, id === tab ? "bg-ink text-paper" : "text-muted")}
        >
          <Icon className="size-5" aria-hidden="true" />
          {t(`nav.${id}`)}
        </button>
      ))}
      <button
        type="button"
        onClick={onSync}
        disabled={!canSync || isSyncing}
        className={cn(
          ITEM,
          "border-2 border-ink bg-sun shadow-stamp-sm active:translate-0.5 active:shadow-none",
        )}
      >
        <RefreshCw
          className={cn("size-5", isSyncing && "animate-spin")}
          strokeWidth={2.5}
          aria-hidden="true"
        />
        {t("nav.sync")}
      </button>
    </nav>
  );
}
