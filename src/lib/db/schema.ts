import { sql } from "drizzle-orm";
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import type { ConditionsProfileJSON } from "@/lib/profiles/types";
import type { PrioritizedTimeWindowConfig } from "@/lib/settings/time-windows";

// ─── Auth ───────────────────────────────────────────────────────────────────
// Table and column names follow the better-auth conventions.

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
    /** IANA name, looked up after creation. Treat null as UTC. */
    timezone: text("timezone"),
    /** Direction the beach looks out to sea (0 = N, 90 = E). Null means west. */
    coastFacingDeg: real("coast_facing_deg"),
    /** Weighs the score when several spots compete for the same time. */
    priority: text("priority", { enum: ["favorite", "alternative"] })
      .notNull()
      .default("favorite"),
    /** Position in the list. Display only. */
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [index("idx_spot_user").on(table.userId)],
);

export const conditionsProfile = sqliteTable(
  "conditions_profile",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    spotId: text("spot_id").references(() => spot.id, { onDelete: "cascade" }),
    data: text("data", { mode: "json" }).$type<ConditionsProfileJSON>().notNull(),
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

// ─── Forecast ───────────────────────────────────────────────────────────────

/** One row per spot, hour and source. A new fetch overwrites the old values. */
export const forecastSnapshot = sqliteTable(
  "forecast_snapshot",
  {
    id: text("id").primaryKey(),
    spotId: text("spot_id")
      .notNull()
      .references(() => spot.id, { onDelete: "cascade" }),
    /** Provider id, e.g. "open-meteo-marine". */
    source: text("source").notNull(),
    /** The moment the forecast is for, not when it was fetched. */
    validAt: integer("valid_at", { mode: "timestamp" }).notNull(),
    swellHeightM: real("swell_height_m"),
    swellPeriodS: real("swell_period_s"),
    swellDirectionDeg: real("swell_direction_deg"),
    swellEnergyKjm2: real("swell_energy_kjm2"),
    windSpeedKts: real("wind_speed_kts"),
    windDirectionDeg: real("wind_direction_deg"),
    tideHeightM: real("tide_height_m"),
    tideState: text("tide_state", { enum: ["low", "mid", "high"] }),
    fetchedAt: integer("fetched_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    uniqueIndex("uq_snapshot_spot_source_valid").on(
      table.spotId,
      table.source,
      table.validAt,
    ),
    index("idx_snapshot_spot_valid").on(table.spotId, table.validAt),
  ],
);

// ─── Calendar ───────────────────────────────────────────────────────────────

/** A session remote-surf wrote to the calendar. */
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
    startTime: integer("start_time", { mode: "timestamp" }).notNull(),
    endTime: integer("end_time", { mode: "timestamp" }).notNull(),
    status: text("status", { enum: ["green", "yellow"] }).notNull(),
    /** Set once the user moved the event. The sync then leaves it alone. */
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
  (table) => [index("idx_block_user_start").on(table.userId, table.startTime)],
);

// ─── User settings ──────────────────────────────────────────────────────────

export const userSettings = sqliteTable("user_settings", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  defaultCalendarId: text("default_calendar_id"),
  /**
   * Written into every calendar event of this user. Random, so it differs per
   * user and per installation and tells other people in a shared calendar
   * nothing. Never changes, or the old events could not be found any more.
   */
  calendarTag: text("calendar_tag")
    .notNull()
    .$defaultFn(() => crypto.randomUUID()),
  locale: text("locale", { enum: ["de", "en"] }).notNull().default("en"),
  autoSyncEnabled: integer("auto_sync_enabled", { mode: "boolean" })
    .notNull()
    .default(false),
  autoSyncIntervalHours: integer("auto_sync_interval_hours").notNull().default(3),
  lastAutoSyncAt: integer("last_auto_sync_at", { mode: "timestamp" }),
  /** At most this many sessions per day reach the calendar. */
  maxSessionsPerDay: integer("max_sessions_per_day").notNull().default(2),
  sessionDurationMinutes: integer("session_duration_minutes").notNull().default(120),
  /** Null while the onboarding wizard is still open. */
  onboardingCompletedAt: integer("onboarding_completed_at", { mode: "timestamp" }),
  timeWindows: text("time_windows", { mode: "json" }).$type<PrioritizedTimeWindowConfig>(),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export type Spot = typeof spot.$inferSelect;
export type SpotPriority = Spot["priority"];
export type ConditionsProfile = typeof conditionsProfile.$inferSelect;
export type ForecastSnapshot = typeof forecastSnapshot.$inferSelect;
export type CalendarBlock = typeof calendarBlock.$inferSelect;
export type UserSettings = typeof userSettings.$inferSelect;
