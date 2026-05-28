// Mobile-Tab-Modell des Dashboards. Auf < lg rendert `DashboardShell` statt
// der langen Scroll-Seite eine Tab-Ansicht mit fixer Bottom-Navigation.
// Desktop (>= lg) ignoriert dieses Modell komplett.

export type DashboardTab = "overview" | "spots" | "schedule";

export const DASHBOARD_TABS: ReadonlyArray<{
  id: DashboardTab;
  /** i18n-Key fuer das Tab-Label. */
  labelKey: string;
}> = [
  { id: "overview", labelKey: "bottomNav.overview" },
  { id: "spots", labelKey: "bottomNav.spots" },
  { id: "schedule", labelKey: "bottomNav.schedule" },
];

/**
 * CustomEvent, mit dem der Sync-Button der Bottom-Navigation einen vollen
 * Sync ausloest. Die `SyncBar` lauscht darauf und fuehrt `runFullSync` aus —
 * derselbe Entkopplungs-Trick wie beim `WIZARD_EVENT` des Spot-Wizards.
 */
export const SYNC_TRIGGER_EVENT = "remote-surf:trigger-sync";

/**
 * CustomEvent, mit dem die `SyncBar` ihren Lauf-Status broadcastet, damit der
 * Bottom-Nav-Sync-Button einen Spinner / ein Ergebnis-Icon zeigen kann.
 * `detail.kind` ist der `SyncStatus`-Diskriminator.
 */
export const SYNC_STATE_EVENT = "remote-surf:sync-state";

export type SyncStateEventDetail = {
  kind: "idle" | "running" | "done" | "error";
};
