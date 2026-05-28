import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  foreignKey,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// ─── Auth (better-auth conventions; tables are extended in Step 2) ──────────

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name"),
  image: text("image"),
  emailVerified: integer("email_verified", { mode: "boolean" })
    .notNull()
    .default(false),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export const session = sqliteTable("session", {
  id: text("id").primaryKey(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  token: text("token").notNull().unique(),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const account = sqliteTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: integer("access_token_expires_at", {
    mode: "timestamp",
  }),
  refreshTokenExpiresAt: integer("refresh_token_expires_at", {
    mode: "timestamp",
  }),
  scope: text("scope"),
  password: text("password"),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

// ─── Spots ──────────────────────────────────────────────────────────────────
//
// Invariant: max MAX_SPOTS_PER_USER spots per user. Enforced in the application
// layer (server action) — SQLite CHECK constraints can't reference COUNT across
// rows.
//
// Area-Spot-Architektur:
//   - Ein "Area-Spot" (`isArea=true`, `areaSpotId=null`) ist ein virtueller
//     Container fuer eine Surf-Region (z.B. "Ericeira"). Areas fetchen
//     Forecast-Daten und teilen sie mit allen lokalen Child-Spots.
//   - Ein "Local-Spot" (`isArea=false`, `areaSpotId=<area-id>`) gehoert zu
//     einer Area. Hat eigenes Conditions-Profile (Wind-Sektoren, Tide,
//     Bathymetrie), aber liest Forecast-Snapshots vom Parent.
//   - Ein "Standalone-Spot" (`isArea=false`, `areaSpotId=null`) ist die
//     Legacy-Form: eigener Forecast, eigenes Profile. Backwards-compat fuer
//     existierende Spots vor der Area-Migration.
//
// Constraint-Invariante (enforced in app-layer, nicht in SQLite):
//   - Areas haben NIE `areaSpotId` (keine verschachtelten Areas).
//   - Local-Spots MUESSEN auf eine Area zeigen die dem GLEICHEN User gehoert.
//   - Areas zaehlen NICHT zum MAX_SPOTS_PER_USER-Limit — sie sind Container,
//     keine Surf-Spots im engeren Sinn.

export const spot = sqliteTable(
  "spot",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    lat: real("lat").notNull(),
    lng: real("lng").notNull(),
    // IANA timezone name (e.g. "Europe/Lisbon"). Resolved at spot-creation
    // time via Open-Meteo `timezone=auto`. Nullable, because (a) older spots
    // pre-migration have no value and (b) Open-Meteo can fail. Callers MUST
    // treat null as "fall back to UTC" — the slot-builder, sunrise filter,
    // and calendar-event writer all rely on this contract.
    timezone: text("timezone"),
    /**
     * Direction the spot's coastline faces, in degrees (0=N, 90=E, 180=S,
     * 270=W). Winds coming FROM this direction are offshore (i.e. blowing
     * from land to sea — the surfer-friendly direction).
     *
     * Optional / nullable for two reasons:
     *   1. Pre-migration spots have no value.
     *   2. The user may skip the heuristic in the wizard.
     *
     * When NULL, the match engine falls back to 270° (a conservative
     * westerly default that matches the user's existing European-coast
     * defaults) so old spots keep producing matches without a forced edit.
     */
    coastFacingDeg: real("coast_facing_deg"),
    /**
     * `true` markiert diesen Eintrag als Area-Spot (virtueller Container fuer
     * eine Surf-Region wie "Ericeira"). Areas fetchen Forecast-Daten und
     * geben sie an alle Child-Spots weiter, halten aber selbst KEIN
     * Conditions-Profile (Match-Logik laeuft pro lokalem Spot). Default
     * `false` — bestehende Spots vor der Area-Migration bleiben Standalones.
     */
    isArea: integer("is_area", { mode: "boolean" }).notNull().default(false),
    /**
     * Verweis auf den Area-Parent dieses Spots (self-referencing FK). NULL
     * fuer Areas (eine Area gehoert zu KEINER Area) und Standalone-Spots
     * (Legacy / nicht gruppiert). NOT NULL fuer Local-Spots in einer Area.
     *
     * `AnySQLiteColumn` ist noetig weil TypeScript sonst die Referenz nicht
     * aufloesen kann (das Feld referenziert die gleiche Tabelle die es selbst
     * definiert — Henne/Ei).
     *
     * onDelete: "set null" — wird die Area geloescht, werden die ehemaligen
     * Child-Spots automatisch zu Standalones. Verlust ist tragbar, weil der
     * Forecast-Sync sie ab dem naechsten Refresh als eigenstaendige Spots
     * behandelt und ihre Profiles erhalten bleiben.
     */
    areaSpotId: text("area_spot_id").references(
      (): AnySQLiteColumn => spot.id,
      { onDelete: "set null" },
    ),
    /**
     * Tier-Label fuer den Conflict-Resolver. Multiplier auf den Match-Score
     * beim Tie-Breaking, wenn mehrere Spots gleichzeitig grün/yellow sind:
     *
     *   favorite     → score × 1.25  (Lieblings-Spot, Default — gewinnt
     *                                 selbst gegen mathematisch leicht
     *                                 besseren Konkurrent)
     *   alternative  → score × 0.75  (Ausweich-Spot, gewinnt nur wenn
     *                                 deutlich besser ODER kein Favorit
     *                                 verfuegbar)
     *
     * Default `"favorite"` — neuer Spot startet automatisch als Favorit,
     * User klickt explizit auf "Alternative" wenn er Fallback haben will.
     */
    priority: text("priority", {
      enum: ["favorite", "alternative"],
    })
      .notNull()
      .default("favorite"),
    /**
     * Manuelle Sortier-Position fuer die UI-Liste. Niedriger Wert = oben.
     * Wird via Drag-and-Drop in der SpotList neu vergeben (siehe
     * `reorderSpotsAction` in `src/lib/spots/actions.ts`). Hat KEINE
     * Auswirkung auf Match-Engine, Conflict-Resolver oder Calendar-Sync —
     * rein visuelle Reihenfolge.
     *
     * Default `0` — neue Spots landen oben (siehe `createSpot`-Logik).
     * Existierende Spots vor der Migration bekommen `0`; der Tiebreak
     * `createdAt asc` in `listSpotsForUser` haelt die alte Reihenfolge
     * stabil bis der User aktiv sortiert.
     */
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    index("idx_spot_user").on(table.userId),
    index("idx_spot_area").on(table.areaSpotId),
    // Self-referencing FK explizit deklarieren, damit Drizzle die richtige
    // Constraint-Reihenfolge im SQL emittiert (Migration createTable +
    // anschliessender ALTER TABLE ADD CONSTRAINT). Die `references()`-Annotation
    // oben deckt das eigentlich schon ab, aber Drizzle's Kompiler springt fuer
    // die self-reference manchmal — der explizite Block ist defensive.
    foreignKey({
      name: "spot_area_spot_id_fk",
      columns: [table.areaSpotId],
      foreignColumns: [table.id],
    }).onDelete("set null"),
  ],
);

// ─── Conditions profile ─────────────────────────────────────────────────────
//
// Stored as a single JSON blob so we can evolve the shape without migrations.
// Runtime validation happens with Zod (see src/lib/conditions/schema.ts in
// Step 4). A profile is either global (spotId NULL) or per-spot (spotId set).
//
// Invariant: at most ONE global profile per user, plus optional one per spot.
// SQLite partial unique indexes are messy; enforced in the application layer.

export type TimeWindowKey = "morning" | "lunch" | "afternoon" | "evening";

export type TimeWindowConfig = {
  window: TimeWindowKey;
  /** Local-time hour, 0-23 (inclusive). */
  startHour: number;
  /** Local-time hour, 0-24 (exclusive). */
  endHour: number;
};

/**
 * Five-step tide sub-state. Replaces the older 3-step low/mid/high vocabulary
 * for user preferences. The match engine maps these to spot-specific percentile
 * heights when historic quartiles are available (engine.ts `tideRange`):
 *
 *   "low-low"   → p10  (deepest low tide)
 *   "low-mid"   → p30
 *   "mid"       → p50  (median)
 *   "mid-high"  → p70
 *   "high-high" → p90  (peak high tide)
 *
 * When no spot-specific range exists, the engine falls back to static
 * approximations in TIDE_SUB_STATE_APPROX_M.
 */
export type TideSubState =
  | "low-low"
  | "low-mid"
  | "mid"
  | "mid-high"
  | "high-high";

export const ALL_TIDE_SUB_STATES: readonly TideSubState[] = [
  "low-low",
  "low-mid",
  "mid",
  "mid-high",
  "high-high",
];

/**
 * Sector-specific wind limits. Speeds are stored in the unit declared on
 * the parent `wind.unit`.
 *
 * 4-Sektor-Modell (seit Bug-Fix 2026-05):
 *   - offshore        Wind kommt VOM LAND → glaettet Welle, hoechste Toleranz.
 *   - sideshoreLeft   Wind quer von links (counter-clockwise relativ zu Offshore).
 *   - sideshoreRight  Wind quer von rechts (clockwise relativ zu Offshore).
 *   - onshore         Wind kommt VOM MEER → zerschiesst Welle, niedrigste Toleranz.
 *
 * Linke vs rechte Sideshore werden bewusst getrennt, weil viele Spots
 * asymmetrisch reagieren (z.B. Pointbreak haelt N-Side, S-Side macht die
 * Welle unfahrbar). Legacy-Profile mit einem einzigen `sideshore`-Wert
 * werden im Repository via `normalizeProfile` automatisch auf sideshoreLeft
 * = sideshoreRight = sideshore gespiegelt.
 */
export type WindMaxBySector = {
  offshore: number;
  sideshoreLeft: number;
  sideshoreRight: number;
  onshore: number;
};

export type ConditionsProfileJSON = {
  swellHeight: { min: number; max: number; unit: "m" | "ft" };
  swellDirection: { minDeg: number; maxDeg: number };
  swellPeriod: { min: number; max: number };
  /**
   * Approximated wave energy (proxy: H² × T). Stored in kJ/m² for
   * recognizability — actual computation uses the H²×T proxy and a
   * scaling constant in the match engine.
   */
  swellEnergy: { min: number; max: number; unit: "kJ/m²" };
  wind: {
    unit: "kts" | "kmh" | "m/s" | "bft";
    /**
     * Sector-specific max wind speeds. Match engine resolves the sector
     * from wind-direction + spot.coastFacingDeg. When undefined (legacy
     * profile), the engine falls back to `maxSpeed` + `allowedDirections`
     * for backwards compatibility.
     */
    maxBySector?: WindMaxBySector;
    /**
     * Legacy field — single global maximum used when `maxBySector` is
     * absent (older profile rows). New profiles should set `maxBySector`
     * and leave this in place only for backwards-compat.
     */
    maxSpeed?: number;
    /**
     * Legacy field — kept so older profiles that opted out of the sector
     * model keep working. Newer profiles ignore this and rely on the
     * sector check derived from `spot.coastFacingDeg`.
     */
    allowedDirections?: Array<[number, number]>;
  };
  tide: {
    /**
     * New preferred sub-states (5-step). Primary tide preference for
     * spots where height range isn't authoritative (e.g. WorldTides not
     * configured). When defined, the engine warns on a slot whose
     * sub-state isn't in the list.
     */
    preferredSubStates?: TideSubState[];
    /** Legacy fallback when no sub-states or height range is configured. */
    preferredStates: Array<"low" | "mid" | "high">;
    /** Primary tide preference — defined as absolute height range. */
    preferredHeightRange?: { min: number; max: number; unit: "m" | "ft" };
  };
  timeWindows: TimeWindowConfig[];
  sessionDurationMinutes: number;
};

export const conditionsProfile = sqliteTable(
  "conditions_profile",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    spotId: text("spot_id").references(() => spot.id, {
      onDelete: "cascade",
    }),
    data: text("data", { mode: "json" })
      .$type<ConditionsProfileJSON>()
      .notNull(),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    index("idx_profile_user").on(table.userId),
    index("idx_profile_spot").on(table.spotId),
  ],
);

// ─── Forecast snapshots ─────────────────────────────────────────────────────
//
// One row per (spot, validAt, source). The (spotId, validAt) index covers the
// hot lookup in the match engine (Step 6) and dedup checks in the fetcher
// (Step 5).

export const forecastSnapshot = sqliteTable(
  "forecast_snapshot",
  {
    id: text("id").primaryKey(),
    spotId: text("spot_id")
      .notNull()
      .references(() => spot.id, { onDelete: "cascade" }),
    source: text("source").notNull(), // active: "open-meteo-marine"
    // Timestamp of the forecast slot (when the condition applies in the future)
    validAt: integer("valid_at", { mode: "timestamp" }).notNull(),
    // Wave / swell
    swellHeightM: real("swell_height_m"),
    swellPeriodS: real("swell_period_s"),
    swellDirectionDeg: real("swell_direction_deg"),
    windWaveHeightM: real("wind_wave_height_m"),
    // Wind
    windSpeedKts: real("wind_speed_kts"),
    windDirectionDeg: real("wind_direction_deg"),
    // Tide
    tideHeightM: real("tide_height_m"),
    tideState: text("tide_state", { enum: ["low", "mid", "high"] }),
    // Derived swell-energy (kJ/m^2) — computed by the provider from
    // height + period at fetch time. Stored so the match engine and dashboard
    // can read it without recomputing.
    swellEnergyKjm2: real("swell_energy_kjm2"),
    // Provenance
    rawPayload: text("raw_payload", { mode: "json" }).$type<unknown>(),
    fetchedAt: integer("fetched_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    index("idx_snapshot_spot_valid").on(table.spotId, table.validAt),
    index("idx_snapshot_spot_source").on(table.spotId, table.source),
  ],
);

// ─── Sun times ──────────────────────────────────────────────────────────────
//
// Sunrise/Sunset pro Spot pro UTC-Datum. Separate Tabelle (statt in
// forecast_snapshot) weil daily-Aufloesung — wuerde sonst pro Stunde
// dupliziert werden. (spotId, date) ist unique: pro Tag exakt eine Zeile.

export const sunTime = sqliteTable(
  "sun_time",
  {
    id: text("id").primaryKey(),
    spotId: text("spot_id")
      .notNull()
      .references(() => spot.id, { onDelete: "cascade" }),
    // Start-of-day in UTC. Wird als Unique-Key zusammen mit spotId genutzt.
    date: integer("date", { mode: "timestamp" }).notNull(),
    sunriseUtc: integer("sunrise_utc", { mode: "timestamp" }).notNull(),
    sunsetUtc: integer("sunset_utc", { mode: "timestamp" }).notNull(),
    fetchedAt: integer("fetched_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    uniqueIndex("uq_sun_time_spot_date").on(table.spotId, table.date),
  ],
);

// ─── Match scores ───────────────────────────────────────────────────────────
//
// forecastSnapshotId is nullable + onDelete:set null so historical scores
// survive snapshot retention pruning. Without this FK, Step 7 cannot trace
// a CalendarBlock back to the forecast it was based on.

export const matchScore = sqliteTable(
  "match_score",
  {
    id: text("id").primaryKey(),
    spotId: text("spot_id")
      .notNull()
      .references(() => spot.id, { onDelete: "cascade" }),
    profileId: text("profile_id")
      .notNull()
      .references(() => conditionsProfile.id, { onDelete: "cascade" }),
    forecastSnapshotId: text("forecast_snapshot_id").references(
      () => forecastSnapshot.id,
      { onDelete: "set null" },
    ),
    // The slot this score applies to
    slotStart: integer("slot_start", { mode: "timestamp" }).notNull(),
    slotEnd: integer("slot_end", { mode: "timestamp" }).notNull(),
    status: text("status", { enum: ["green", "yellow", "red"] }).notNull(),
    score: integer("score").notNull(), // 0-100
    reasoning: text("reasoning", { mode: "json" }).$type<{
      failed: string[];
      warnings: string[];
    }>(),
    computedAt: integer("computed_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    index("idx_score_spot_slot").on(table.spotId, table.slotStart),
  ],
);

// ─── Calendar blocks ────────────────────────────────────────────────────────
//
// A block we wrote into Google Calendar. We track googleEventId so we can
// update / delete it in subsequent syncs. lockedByUser=true means hands off.
//
// matchScoreId is nullable because a user-created block (lockedByUser=true
// without prior score) is conceivable, and because score-pruning shouldn't
// orphan the block. App-layer ensures non-null on system-created blocks.

export const calendarBlock = sqliteTable(
  "calendar_block",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    spotId: text("spot_id")
      .notNull()
      .references(() => spot.id, { onDelete: "cascade" }),
    matchScoreId: text("match_score_id").references(() => matchScore.id, {
      onDelete: "set null",
    }),
    startTime: integer("start_time", { mode: "timestamp" }).notNull(),
    endTime: integer("end_time", { mode: "timestamp" }).notNull(),
    status: text("status", { enum: ["green", "yellow"] }).notNull(),
    lockedByUser: integer("locked_by_user", { mode: "boolean" })
      .notNull()
      .default(false),
    googleEventId: text("google_event_id"),
    googleCalendarId: text("google_calendar_id"),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    index("idx_block_user_start").on(table.userId, table.startTime),
  ],
);

// ─── User settings ──────────────────────────────────────────────────────────
//
// One row per user. Holds defaults that aren't part of a conditions profile.

export const userSettings = sqliteTable("user_settings", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  defaultCalendarId: text("default_calendar_id"),
  forecastHorizonDays: integer("forecast_horizon_days").notNull().default(14),
  /**
   * UI-Sprache. Persistiert pro User damit die Wahl beim Re-Login erhalten
   * bleibt. Default `"de"` — Initial-Stand der App war komplett deutsch,
   * neue User starten so wie vorher.
   *
   * Der Toggle im Header schreibt diesen Wert via `updateSettingsAction`.
   * Server-Components lesen ihn ueber `getServerLocale`, Client-Components
   * ueber `useT()` (gespeist vom `LocaleProvider` im Root-Layout).
   */
  locale: text("locale", { enum: ["de", "en"] }).notNull().default("de"),
  // Auto-Sync: browser-driven interval that re-runs forecast + calendar sync
  // while the tab is open. `lastAutoSyncAt` is informational only — the
  // interval lives in the client and only fires when mounted.
  autoSyncEnabled: integer("auto_sync_enabled", { mode: "boolean" })
    .notNull()
    .default(false),
  // Valid range 1..24. Enforced in the Zod schema on the action layer.
  autoSyncIntervalHours: integer("auto_sync_interval_hours")
    .notNull()
    .default(3),
  lastAutoSyncAt: integer("last_auto_sync_at", { mode: "timestamp" }),
  // Hartes Cap: wie viele Sessions pro Tag maximal in den Kalender geschrieben
  // werden. Sind mehr Slots verfuegbar als der Cap erlaubt, picken wir die
  // mit dem hoechsten Score (siehe `capSlotsPerDay` in src/lib/sync/actions.ts).
  // Default 2 — User-Default fuer das Local-MVP. Valid range 1..5 (Zod).
  maxSessionsPerDay: integer("max_sessions_per_day").notNull().default(2),
  // Session-Dauer in Minuten — wie lang ein Surf-Block im Kalender wird.
  // Global pro User (war frueher pro-Spot im `ConditionsProfileJSON`, ist
  // 2026-05 in die Settings gewandert: ein Wert fuer alle Spots, passend zur
  // globalen Tageszeit-Wahl). Valid range 30..480 (Zod). Default 120.
  sessionDurationMinutes: integer("session_duration_minutes")
    .notNull()
    .default(120),
  // Zeitpunkt an dem der User den Onboarding-Wizard abgeschlossen hat.
  // `null` = Onboarding noch offen. Steuert das Routing in `page.tsx`
  // (Bestandsuser mit Kalender + Spots werden ueber einen Bypass NICHT
  // erneut ins Onboarding geworfen).
  onboardingCompletedAt: integer("onboarding_completed_at", {
    mode: "timestamp",
  }),
  /**
   * Globale Tageszeit-Fenster fuer den Slot-Builder. Ueberschreibt die
   * pro-Spot `profile.timeWindows` ab 2026-05 — User pflegt die Zeiten genau
   * einmal in den Settings (oben im Dashboard), statt fuer jeden Spot
   * dieselben Werte zu klicken.
   *
   * Drei Speicher-Formen koexistieren als JSON-Blob (kein Migrationslauf
   * noetig). Read-Pfad: `effectivePrioritizedWindows` liest und normalisiert
   * defensiv.
   *
   *  1. Legacy-Array `TimeWindowConfig[]` (vor 2026-05-18, einheitlich fuer
   *     alle Wochentage). Wird beim Read als "alle Slots = Favorit" auf
   *     beide Buckets (weekdays + weekends) gespreizt.
   *  2. Worker-SS `WeeklyTimeWindowConfig` (2026-05-18). 7 Wochentag-Listen.
   *     Wird auf weekdays (Mo-Fr aggregiert) + weekends (Sa+So aggregiert)
   *     kollabiert, jedes vorhandene Window als "Favorit".
   *  3. Neue Form `PrioritizedTimeWindowConfig` (ab 2026-05-19) — zwei
   *     Buckets (`weekdays`, `weekends`) mit je 4 Slots, jeder Slot hat
   *     eine `priority` (`favorite | alternative | off`). Off-Slots werden
   *     vom Builder uebersprungen, favorite/alternative kommen in den
   *     Match-Score-Multiplier.
   *
   * `null` heisst "noch nie befuellt" — der Sync nimmt dann
   * DEFAULT_PRIORITIZED_TIME_WINDOWS.
   */
  timeWindows: text("time_windows", { mode: "json" }).$type<
    PrioritizedTimeWindowConfig | WeeklyTimeWindowConfig | TimeWindowConfig[]
  >(),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

/**
 * Default-Belegung fuer `user_settings.timeWindows`, wenn der User noch nie
 * eigene Werte gesetzt hat. Bewusst identisch zu DEFAULT_PROFILE.timeWindows
 * in `src/lib/profiles/defaults.ts`, damit ein frischer User dieselben
 * "klassischen" Slots bekommt wie ein Spot ohne explizite Override.
 *
 * Source-of-truth ist hier (Schema), weil der Repository-Layer fuer
 * `user_settings` keine Profile-Defaults importieren soll (Layer-Disziplin).
 */
export const DEFAULT_TIME_WINDOWS: TimeWindowConfig[] = [
  { window: "morning", startHour: 6, endHour: 11 },
  { window: "lunch", startHour: 11, endHour: 14 },
  { window: "afternoon", startHour: 14, endHour: 18 },
  { window: "evening", startHour: 18, endHour: 22 },
];

/**
 * 3-Letter-Lower-Case-Keys fuer Wochentage. Bewusst identisch zur
 * `Intl.DateTimeFormat({ weekday: "short" }).format(...).toLowerCase().slice(0, 3)`
 * Ausgabe — damit der Slot-Builder den Day-Key direkt formatieren und in
 * `WeeklyTimeWindowConfig` nachschlagen kann, ohne Mapping-Tabelle.
 */
export type WeekdayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

export const ALL_WEEKDAYS: readonly WeekdayKey[] = [
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
  "sun",
];

/**
 * Pro Wochentag eigene Time-Window-Liste. Wochentag ohne Eintrag bzw. leeres
 * Array heisst "kein Surf an dem Tag, Slot-Builder ueberspringt diesen Tag".
 *
 * Wichtig: der Wochentag wird im SPOT-LOKALEN Kalender berechnet (Spot-TZ),
 * nicht UTC. Sonst kippen Slots ueber Mitternacht in den falschen Tag und
 * der User wuerde am Sonntag-Abend Mittwoch-Windows sehen.
 */
export type WeeklyTimeWindowConfig = Record<WeekdayKey, TimeWindowConfig[]>;

/**
 * Default fuer noch nie befuellte `user_settings.timeWindows`. Spreizt
 * `DEFAULT_TIME_WINDOWS` auf alle 7 Tage — User bekommt sofort die
 * klassischen Fenster fuer jeden Wochentag und kann pro Tab deaktivieren.
 *
 * Bleibt fuer Migrations-Pfade (Worker-SS-Reads) erhalten, ist aber NICHT
 * mehr der Default beim ersten Create — der neue Default ist
 * `DEFAULT_PRIORITIZED_TIME_WINDOWS`.
 */
export const DEFAULT_WEEKLY_TIME_WINDOWS: WeeklyTimeWindowConfig = {
  mon: DEFAULT_TIME_WINDOWS,
  tue: DEFAULT_TIME_WINDOWS,
  wed: DEFAULT_TIME_WINDOWS,
  thu: DEFAULT_TIME_WINDOWS,
  fri: DEFAULT_TIME_WINDOWS,
  sat: DEFAULT_TIME_WINDOWS,
  sun: DEFAULT_TIME_WINDOWS,
};

// ─── Prioritized Time Windows (ab 2026-05-19) ──────────────────────────────
//
// Vereinfachte UI-Form: 2 Buckets (Werktage Mo-Fr, Wochenende Sa-So) statt
// 7 Wochentag-Tabs. Pro Bucket 4 Slots (morning/lunch/afternoon/evening) mit
// je einer `priority`-Wahl: favorite, alternative oder off. Die Priority
// multipliziert spaeter den Match-Score im Conflict-Resolver — Mittag-Slot
// als "alternative" gewinnt nur wenn kein Favorit-Window auf den gleichen Tag
// faellt.

/**
 * Prioritaet eines einzelnen Time-Slots. `"off"` schliesst den Slot vom
 * Slot-Builder aus (keine Sessions in dem Fenster). `"favorite"` und
 * `"alternative"` geben dem Score einen Multiplier (1.25 / 0.75) — analog
 * zum bereits existierenden `SpotPriority`-System auf Spot-Ebene.
 */
export type TimeSlotPriority = "favorite" | "alternative" | "off";

export const ALL_TIME_SLOT_PRIORITIES: readonly TimeSlotPriority[] = [
  "favorite",
  "alternative",
  "off",
];

/**
 * Die 4 fix definierten Tageszeit-Slots. Identisch zum bestehenden
 * `TimeWindowKey`, aber als eigener Alias gehalten damit ein zukuenftiges
 * 5-Slot-System (z.B. "dawn-patrol") nicht den Legacy-Code anfasst.
 */
export type TimeSlotKey = TimeWindowKey;

export const ALL_TIME_SLOT_KEYS: readonly TimeSlotKey[] = [
  "morning",
  "lunch",
  "afternoon",
  "evening",
];

/**
 * Ein einzelner Time-Slot in einem Bucket. `slot` ist der Bucket-Schluessel,
 * `startHour`/`endHour` sind in lokaler Spot-Zeit (Stunden 0-24, endHour
 * exklusiv), `priority` steuert den Multiplier.
 */
export interface TimeWindowSlot {
  slot: TimeSlotKey;
  /** Local-time hour, 0-23 (inclusive). */
  startHour: number;
  /** Local-time hour, 1-24 (exclusive). */
  endHour: number;
  priority: TimeSlotPriority;
}

/**
 * Zwei Buckets, weekdays (Mo-Fr) und weekends (Sa+So). Pro Bucket EIN
 * Eintrag pro `TimeSlotKey` (also max 4 Slots, jeder mit eigener priority).
 * Slot-Builder normalisiert defensiv: doppelte Slots oder unbekannte Keys
 * werden uebersprungen, fehlende Slots als `"off"` behandelt.
 */
export interface PrioritizedTimeWindowConfig {
  weekdays: TimeWindowSlot[];
  weekends: TimeWindowSlot[];
}

/**
 * Default-Hours pro Slot. Source-of-truth fuer den Pre-Fill beim erstmaligen
 * Anlegen, Migrationspfade aus Legacy-Strukturen sowie die Hint-Texte in
 * der UI ("Klassisch 6-11 Uhr"). Wird vom Repository / Slot-Builder NICHT
 * gegen User-Edits validiert — der User darf z.B. Morgen auf 5-10 verschieben.
 */
export const DEFAULT_TIME_SLOT_HOURS: Record<
  TimeSlotKey,
  { startHour: number; endHour: number }
> = {
  morning: { startHour: 6, endHour: 11 },
  lunch: { startHour: 11, endHour: 14 },
  afternoon: { startHour: 14, endHour: 18 },
  evening: { startHour: 18, endHour: 22 },
};

/**
 * Default-Belegung fuer einen noch nie konfigurierten User.
 *
 *  - weekdays: morning + afternoon = favorite (Klassische Arbeitstage-Surf-
 *    Slots vor und nach der Arbeit). Lunch + evening = alternative (gehen
 *    auch, aber kollidieren oft mit Meetings / Abendessen — wird nur
 *    eingeplant wenn kein favorite-Window passt).
 *  - weekends: alle 4 Slots = favorite. Wochenende ist frei, jeder Slot ist
 *    gleichberechtigt erste Wahl.
 */
export const DEFAULT_PRIORITIZED_TIME_WINDOWS: PrioritizedTimeWindowConfig = {
  weekdays: [
    {
      slot: "morning",
      ...DEFAULT_TIME_SLOT_HOURS.morning,
      priority: "favorite",
    },
    {
      slot: "lunch",
      ...DEFAULT_TIME_SLOT_HOURS.lunch,
      priority: "alternative",
    },
    {
      slot: "afternoon",
      ...DEFAULT_TIME_SLOT_HOURS.afternoon,
      priority: "favorite",
    },
    {
      slot: "evening",
      ...DEFAULT_TIME_SLOT_HOURS.evening,
      priority: "alternative",
    },
  ],
  weekends: [
    {
      slot: "morning",
      ...DEFAULT_TIME_SLOT_HOURS.morning,
      priority: "favorite",
    },
    {
      slot: "lunch",
      ...DEFAULT_TIME_SLOT_HOURS.lunch,
      priority: "favorite",
    },
    {
      slot: "afternoon",
      ...DEFAULT_TIME_SLOT_HOURS.afternoon,
      priority: "favorite",
    },
    {
      slot: "evening",
      ...DEFAULT_TIME_SLOT_HOURS.evening,
      priority: "favorite",
    },
  ],
};

/**
 * Multiplier-Tabelle fuer den Slot-Builder + Conflict-Resolver. Identische
 * Skala wie `SpotPriority` (siehe `src/lib/sync/actions.ts::PRIORITY_MULTIPLIER`).
 * Off-Slots tauchen hier nicht auf — sie werden vom Builder gar nicht erst
 * gerendert.
 */
export const TIME_SLOT_PRIORITY_MULTIPLIER: Record<
  Exclude<TimeSlotPriority, "off">,
  number
> = {
  favorite: 1.25,
  alternative: 0.75,
};

// ─── Convenience type exports ───────────────────────────────────────────────

/**
 * Tier-Label fuer den Conflict-Resolver. Source-of-truth ist die
 * `spot.priority`-Spalte; dieser Type spiegelt das Enum aus dem Schema fuer
 * Action/Repository/UI ohne zirkulaere Dependencies.
 */
export type SpotPriority = "favorite" | "alternative";

export const ALL_SPOT_PRIORITIES: readonly SpotPriority[] = [
  "favorite",
  "alternative",
];

export type User = typeof user.$inferSelect;
export type Spot = typeof spot.$inferSelect;
export type ConditionsProfile = typeof conditionsProfile.$inferSelect;
export type ForecastSnapshot = typeof forecastSnapshot.$inferSelect;
export type SunTime = typeof sunTime.$inferSelect;
export type MatchScore = typeof matchScore.$inferSelect;
export type CalendarBlock = typeof calendarBlock.$inferSelect;
export type UserSettings = typeof userSettings.$inferSelect;
