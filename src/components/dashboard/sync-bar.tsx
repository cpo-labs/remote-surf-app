"use client";

import { RefreshCw } from "lucide-react";
import { useState, useTransition } from "react";

import { useNow } from "@/hooks/use-now";
import { signInWithGoogle } from "@/lib/auth-client";
import { useT, type Translate } from "@/lib/i18n/provider";
import { updateSettingsAction } from "@/lib/settings/actions";
import { cn } from "@/lib/utils";

import type { SyncState } from "./use-sync";

const INTERVAL_HOURS = [1, 3, 6, 12, 24] as const;

export interface AutoSync {
  enabled: boolean;
  intervalHours: number;
}

export function SyncBar({
  calendarName,
  sync,
  canSync,
  autoSync,
  onAutoSyncChange,
  lastSyncAt,
}: {
  calendarName: string | null;
  sync: SyncState;
  canSync: boolean;
  autoSync: AutoSync;
  onAutoSyncChange: (next: AutoSync) => void;
  lastSyncAt: number | null;
}) {
  const t = useT();
  const now = useNow();
  const [, startSaving] = useTransition();
  const [saveFailed, setSaveFailed] = useState(false);

  function changeAutoSync(next: AutoSync) {
    const previous = autoSync;
    onAutoSyncChange(next);
    startSaving(async () => {
      const result = await updateSettingsAction({
        autoSyncEnabled: next.enabled,
        autoSyncIntervalHours: next.intervalHours,
      });
      setSaveFailed(!result.ok);
      if (!result.ok) onAutoSyncChange(previous);
    });
  }

  return (
    <section className="paper flex flex-col gap-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
        <div className="min-w-0 flex-1">
          <p className="label">{t("sync.writesInto")}</p>
          <p className="mt-1 truncate text-lg leading-tight font-semibold">
            {calendarName ?? t("sync.calendarUnavailable")}
          </p>
          <p className="mt-0.5 text-sm text-muted">
            {lastSyncAt === null
              ? t("sync.never")
              : now === null
                ? "\u00a0"
                : t("sync.last", { ago: formatAgo(now - lastSyncAt, t) })}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            role="switch"
            aria-checked={autoSync.enabled}
            disabled={!canSync}
            onClick={() =>
              changeAutoSync({ ...autoSync, enabled: !autoSync.enabled })
            }
            className="group flex min-h-11 items-center gap-2.5 text-sm font-medium disabled:opacity-50"
          >
            <span className="flex h-6 w-11 items-center border-2 border-ink bg-paper p-0.5 transition-colors group-aria-checked:bg-ink">
              <span className="size-4 bg-ink transition-transform group-aria-checked:translate-x-5 group-aria-checked:bg-sun" />
            </span>
            {t("sync.auto")}
          </button>
          {autoSync.enabled ? (
            <select
              aria-label={t("sync.interval")}
              value={autoSync.intervalHours}
              onChange={(event) =>
                changeAutoSync({
                  ...autoSync,
                  intervalHours: Number(event.target.value),
                })
              }
              className="field w-auto"
            >
              {INTERVAL_HOURS.map((hours) => (
                <option key={hours} value={hours}>
                  {t("sync.everyHours", { hours })}
                </option>
              ))}
            </select>
          ) : null}
        </div>

        <button
          type="button"
          onClick={sync.run}
          disabled={!canSync || sync.isRunning}
          className="stamp stamp-sun max-lg:hidden"
        >
          <RefreshCw
            className={cn("size-4", sync.isRunning && "animate-spin")}
            strokeWidth={3}
            aria-hidden="true"
          />
          {t("sync.now")}
        </button>
      </div>

      <div aria-live="polite" className="contents">
        {sync.message ? (
          <div
            className={cn(
              "notice flex flex-wrap items-center justify-between gap-3",
              sync.message.tone === "error" && "notice-error",
            )}
          >
            <p>{sync.message.text}</p>
            {sync.message.reconnect ? (
              <button
                type="button"
                onClick={signInWithGoogle}
                className="stamp min-h-9"
              >
                {t("common.reconnect")}
              </button>
            ) : null}
          </div>
        ) : null}
        {saveFailed ? (
          <p className="notice notice-error">{t("sync.saveFailed")}</p>
        ) : null}
      </div>
    </section>
  );
}

function formatAgo(ms: number, t: Translate): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 2) return t("time.now");
  if (minutes < 60) return t("time.minutes", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return t("time.hours", { count: hours });
  return t("time.days", { count: Math.floor(hours / 24) });
}
