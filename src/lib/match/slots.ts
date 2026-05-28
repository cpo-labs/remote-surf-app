import {
  ALL_TIME_SLOT_KEYS,
  TIME_SLOT_PRIORITY_MULTIPLIER,
  type ConditionsProfileJSON,
  type PrioritizedTimeWindowConfig,
  type TimeSlotKey,
  type TimeSlotPriority,
  type TimeWindowSlot,
  type WeekdayKey,
  type WeeklyTimeWindowConfig,
} from "@/lib/db/schema";
import { matchPointAgainstProfile, type TideRange } from "./engine";
import type { MatchInput, MatchResult, MatchStatus } from "./types";

// ─── Typen ─────────────────────────────────────────────────────────────────

export interface Slot {
  start: Date;
  end: Date;
  forecastPoints: MatchInput[];
  matchResult: MatchResult;
  /**
   * Welcher Time-Slot (morning/lunch/afternoon/evening) der User-Config
   * diesen Slot ausgespuckt hat. Bleibt undefined fuer Legacy-Aufrufer die
   * den `weeklyTimeWindows`-Pfad nutzen — nur Caller die ueber
   * `prioritizedTimeWindows` arbeiten bekommen den Wert garantiert gesetzt.
   */
  timeSlot?: TimeSlotKey;
  /**
   * Priority des Time-Slots aus der User-Config (favorite/alternative). Wird
   * vom Conflict-Resolver mit `SpotPriority` multipliziert. Legacy-Caller
   * lassen das Feld leer → Conflict-Resolver behandelt das als `favorite`
   * (neutral, kein Discount).
   */
  timeSlotPriority?: Exclude<TimeSlotPriority, "off">;
}

interface HourPoint extends MatchInput {
  validAt: Date;
}

/**
 * Pro Spot-lokalem Datum (`YYYY-MM-DD`) die zugehoerigen Sun-Times. Wenn
 * vorhanden, werden Slots, die vor sunrise starten oder nach sunset enden,
 * verworfen. Ist `sunTimes` nicht uebergeben oder fehlt fuer einen Tag,
 * passieren ALLE Slots — der Filter ist eine Anreicherung, kein
 * Hard-Requirement.
 */
export interface SunTimeWindow {
  sunriseUtc: Date;
  sunsetUtc: Date;
}

// ─── Time-Window-Definitionen ──────────────────────────────────────────────
//
// Time-windows in PrioritizedTimeWindowConfig are LOCAL hours at the spot. We
// use `Intl.DateTimeFormat` to project a UTC timestamp into the spot's IANA
// timezone and read the resulting hour. When no timezone is supplied we fall
// back to UTC, which keeps the legacy behaviour for spots that haven't been
// backfilled with a timezone yet.

// ─── Hilfen ────────────────────────────────────────────────────────────────

const SPOT_TZ_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

function getHourFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = SPOT_TZ_FORMATTER_CACHE.get(timeZone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    hour12: false,
  });
  SPOT_TZ_FORMATTER_CACHE.set(timeZone, formatter);
  return formatter;
}

const SPOT_TZ_DAY_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

function getDayFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = SPOT_TZ_DAY_FORMATTER_CACHE.get(timeZone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  SPOT_TZ_DAY_FORMATTER_CACHE.set(timeZone, formatter);
  return formatter;
}

const SPOT_TZ_WEEKDAY_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

function getWeekdayFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = SPOT_TZ_WEEKDAY_FORMATTER_CACHE.get(timeZone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
  });
  SPOT_TZ_WEEKDAY_FORMATTER_CACHE.set(timeZone, formatter);
  return formatter;
}

/**
 * Spot-lokaler Wochentag des uebergebenen Zeitpunkts. Wird vom Slot-Builder
 * genutzt, um die richtige Bucket-Liste (weekdays vs weekends) aus
 * `PrioritizedTimeWindowConfig` zu picken.
 *
 * `en-US` mit `weekday: "short"` liefert "Mon", "Tue", ... — wir lowercasen
 * und schneiden auf 3 Zeichen, damit "Tue" sicher zu "tue" wird (auf manchen
 * Runtimes liefert es 4-Char-Strings wie "Tue."). Das mappt 1:1 auf
 * `WeekdayKey`.
 */
function weekdayKeyForTimezone(date: Date, timeZone: string): WeekdayKey {
  const raw = getWeekdayFormatter(timeZone).format(date).toLowerCase();
  const trimmed = raw.slice(0, 3);
  return trimmed as WeekdayKey;
}

const WEEKEND_DAYS: ReadonlySet<WeekdayKey> = new Set(["sat", "sun"]);

function bucketForDay(day: WeekdayKey): "weekdays" | "weekends" {
  return WEEKEND_DAYS.has(day) ? "weekends" : "weekdays";
}

function getLocalHour(date: Date, timeZone: string): number {
  // `en-US` + `hour12=false` returns "0".."23" or sometimes "24" at midnight
  // on certain runtimes. We coerce "24" → 0 to stay consistent.
  const raw = getHourFormatter(timeZone).format(date);
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return 0;
  return parsed === 24 ? 0 : parsed;
}

function isHourInWindow(
  date: Date,
  window: { startHour: number; endHour: number },
  timeZone: string,
): boolean {
  const hour = getLocalHour(date, timeZone);
  return hour >= window.startHour && hour < window.endHour;
}

function statusRank(status: MatchStatus): number {
  // red > yellow > green (worst-case-Aggregation).
  switch (status) {
    case "red":
      return 2;
    case "yellow":
      return 1;
    case "green":
      return 0;
  }
}

function worstStatus(a: MatchStatus, b: MatchStatus): MatchStatus {
  return statusRank(a) >= statusRank(b) ? a : b;
}

function dedupe(items: string[]): string[] {
  return Array.from(new Set(items));
}

/**
 * Aggregiert mehrere MatchResults zu einem Slot-Result.
 * - status: worst-case
 * - score: minimum
 * - reasoning: union (deduped)
 */
function aggregateResults(results: MatchResult[]): MatchResult {
  if (results.length === 0) {
    return {
      status: "red",
      score: 0,
      reasoning: { failed: ["no forecast data"], warnings: [] },
    };
  }
  let status: MatchStatus = "green";
  let score = 100;
  const failed: string[] = [];
  const warnings: string[] = [];
  for (const r of results) {
    status = worstStatus(status, r.status);
    if (r.score < score) score = r.score;
    failed.push(...r.reasoning.failed);
    warnings.push(...r.reasoning.warnings);
  }
  return {
    status,
    score,
    reasoning: { failed: dedupe(failed), warnings: dedupe(warnings) },
  };
}

interface PointGroup {
  points: HourPoint[];
  /** Detektierte Aufloesung der Gruppe in Millisekunden. */
  stepMs: number;
}

const ONE_HOUR_MS = 60 * 60 * 1000;
const STEP_TOLERANCE_MS = 30 * 60 * 1000; // 30 Min Drift pro step

/**
 * Detektiert den implied step einer Daten-Sequenz aus dem ersten Gap.
 * 1h-resolution forecasts (hourly upstream) produce step ~1h.
 * 3h-resolution forecasts (coarse weather models) produce step ~3h.
 *
 * Fallback: 1h wenn nur EIN Punkt vorhanden ist (kein Gap messbar).
 */
function detectStepMs(points: HourPoint[]): number {
  if (points.length < 2) return ONE_HOUR_MS;
  return points[1]!.validAt.getTime() - points[0]!.validAt.getTime();
}

/**
 * Gruppiert sortierte Stunden-Punkte eines einzigen Time-Windows in
 * konsekutive Bloecke. "Konsekutiv" = naechste Stunde liegt im erwarteten
 * Aufloesungs-Abstand (±30 Min Toleranz fuer leichte API-Drift).
 *
 * Der erwartete Abstand wird aus den **ersten zwei Punkten** der Input-
 * Sequenz abgeleitet. Damit:
 *   - 1h-data (fine-grained source): max-gap = 1h+30min = 1.5h. Eine 3h-Luecke
 *     bricht die Gruppe.
 *   - 3h-data (coarse model): max-gap = 3h+30min = 3.5h. Reale
 *     Gruppe ohne kuenstliche Bruch.
 *
 * Wenn mitten in der Sequenz der step wechselt (z.B. 1h → 3h beim Uebergang
 * from fine-grained to coarse-only days), bricht das die Gruppe — was
 * korrekt ist, weil dann eine echte Luecke zwischen den Daten-Quellen
 * existiert.
 */
function groupConsecutive(
  points: HourPoint[],
  /**
   * Optionaler step-Hint vom Caller. Wird genutzt wenn `points` selbst zu
   * wenige Punkte hat um den step zu detecten (z.B. nach time-window-Filter
   * bleibt nur 1 Punkt uebrig — dann weiss diese Funktion nicht ob die
   * Original-Forecast-Daten 1h oder 3h Aufloesung haben). Caller sollte den
   * Hint aus dem UNgefilterten dayPoints-Array bilden.
   */
  stepHint?: number,
): PointGroup[] {
  if (points.length === 0) return [];
  const expectedStep =
    points.length >= 2 ? detectStepMs(points) : (stepHint ?? ONE_HOUR_MS);
  const maxGap = expectedStep + STEP_TOLERANCE_MS;
  const groups: PointGroup[] = [];
  let current: HourPoint[] = [points[0]!];
  let currentStep = expectedStep;
  let currentMaxGap = maxGap;
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1]!;
    const cur = points[i]!;
    const delta = cur.validAt.getTime() - prev.validAt.getTime();
    if (delta > 0 && delta <= currentMaxGap) {
      current.push(cur);
    } else {
      groups.push({ points: current, stepMs: currentStep });
      current = [cur];
      // Step fuer naechste Gruppe neu detecten. Wenn nur EIN Punkt nach
      // dem Bruch existiert (Folgepunkt liegt ausserhalb der Sequenz),
      // hat `detectStepMs` keinen Gap zum Messen und wuerde auf 1h-Fallback
      // gehen. Behalte stattdessen den vorigen step bei — der ist wahr-
      // scheinlicher korrekt als ein blinder 1h-Fallback (z.B. 3h-Modell-
      // Daten mit einem isolierten Randpunkt im Time-Window).
      const remainingForDetect = points.slice(i);
      if (remainingForDetect.length >= 2) {
        currentStep = detectStepMs(remainingForDetect);
        currentMaxGap = currentStep + STEP_TOLERANCE_MS;
      }
      // sonst: currentStep / currentMaxGap unveraendert weiterverwenden.
    }
  }
  groups.push({ points: current, stepMs: currentStep });
  return groups;
}

interface SessionSlice {
  points: HourPoint[];
  stepMs: number;
}

/**
 * Schneidet eine Gruppe in Sessions der gewuenschten Dauer. Step (1h, 3h)
 * stammt aus der Gruppe selbst — Caller braucht keine zusaetzlichen
 * Annahmen ueber die Forecast-Aufloesung machen.
 *
 * Bei 1h-Daten + 120min Session: 2 Punkte pro Session.
 * Bei 3h-Daten + 120min Session: 1 Punkt reicht (Punkt deckt 3h ab).
 *
 * Partial-Window am Ende: ausgeliefert nur wenn step >= 2h. Sonst (1h-Daten)
 * werden 1-Stunden-Restposten verworfen — sonst landet z.B. "1h Session"
 * am Window-Ende im Kalender, was die Domain-Invariante "Sessions sind
 * mindestens sessionDurationMinutes lang" bricht.
 */
function sliceIntoSessions(
  group: PointGroup,
  sessionDurationMinutes: number,
): SessionSlice[] {
  const { points, stepMs } = group;
  if (points.length === 0) return [];
  // Single-Point-Gruppe: intentional als 1-Punkt-Session ausliefern. Slot-
  // Dauer wird im Caller via `Math.min(lastPoint + stepMs, start + sessionMs)`
  // gecappt — bei 3h-Daten ergibt das Window-konformen 120min-Slot, bei
  // 1h-Daten einen 1h-Slot (Notfall-Coverage wenn nur 1 Datenpunkt im Window).
  if (points.length === 1) return [{ points, stepMs }];
  const sessionMs = sessionDurationMinutes * 60 * 1000;
  const pointsPerSession = Math.max(1, Math.ceil(sessionMs / stepMs));
  const sessions: SessionSlice[] = [];
  for (let i = 0; i + pointsPerSession <= points.length; i += pointsPerSession) {
    sessions.push({ points: points.slice(i, i + pointsPerSession), stepMs });
  }
  const remaining = points.length % pointsPerSession;
  if (remaining > 0 && stepMs >= 2 * ONE_HOUR_MS) {
    sessions.push({ points: points.slice(-remaining), stepMs });
  }
  return sessions;
}

/**
 * `YYYY-MM-DD` for the day this timestamp falls on in the spot's local
 * timezone. Exported so callers (e.g. the sync action) build the same lookup
 * keys we use when grouping hours into days here.
 */
export function dayKeyForTimezone(date: Date, timeZone: string): string {
  if (timeZone === "UTC") {
    // Fast path: ISO already gives us the UTC day. Avoids Intl overhead in
    // the legacy / no-timezone case.
    return date.toISOString().slice(0, 10);
  }
  // `en-CA` formats as `YYYY-MM-DD` already.
  return getDayFormatter(timeZone).format(date);
}

function pickMatchInput(
  point: HourPoint,
  coastFacingDeg?: number,
): MatchInput {
  // Bewusst nur die MatchInput-Felder uebernehmen — keine ID/Quelle.
  // `coastFacingDeg` ist eine Spot-Eigenschaft; wir injizieren sie hier in
  // jeden MatchInput, damit die Engine den Wind-Sektor aufloesen kann.
  return {
    swellHeightM: point.swellHeightM,
    swellPeriodS: point.swellPeriodS,
    swellDirectionDeg: point.swellDirectionDeg,
    swellEnergyKjm2: point.swellEnergyKjm2,
    windSpeedKts: point.windSpeedKts,
    windDirectionDeg: point.windDirectionDeg,
    tideHeightM: point.tideHeightM,
    tideState: point.tideState,
    coastFacingDeg,
  };
}

/**
 * Bridge: konvertiert die Worker-SS-Form (Per-Wochentag) in das neue
 * Prioritized-Format (2 Buckets). Wird vom Legacy-Pfad benutzt, damit der
 * neue Slot-Builder nur EINE Form zu kennen braucht.
 *
 * Konflikt-Resolution analog Repository: Slot vorhanden in mind. einem
 * Bucket-Tag → "favorite" (User soll nichts verlieren).
 */
function liftWeeklyToPrioritized(
  weekly: WeeklyTimeWindowConfig,
): PrioritizedTimeWindowConfig {
  const weekdayKeys: WeekdayKey[] = ["mon", "tue", "wed", "thu", "fri"];
  const weekendKeys: WeekdayKey[] = ["sat", "sun"];

  function aggregate(days: WeekdayKey[]): TimeWindowSlot[] {
    const merged = new Map<
      TimeSlotKey,
      { startHour: number; endHour: number }
    >();
    for (const d of days) {
      for (const w of weekly[d] ?? []) {
        if (!ALL_TIME_SLOT_KEYS.includes(w.window)) continue;
        const existing = merged.get(w.window);
        if (!existing) {
          merged.set(w.window, {
            startHour: w.startHour,
            endHour: w.endHour,
          });
        } else {
          merged.set(w.window, {
            startHour: Math.min(existing.startHour, w.startHour),
            endHour: Math.max(existing.endHour, w.endHour),
          });
        }
      }
    }
    return ALL_TIME_SLOT_KEYS.map((key) => {
      const present = merged.get(key);
      if (present) {
        return {
          slot: key,
          startHour: present.startHour,
          endHour: present.endHour,
          priority: "favorite",
        };
      }
      return {
        slot: key,
        startHour: 0,
        endHour: 1,
        priority: "off",
      };
    });
  }

  return {
    weekdays: aggregate(weekdayKeys),
    weekends: aggregate(weekendKeys),
  };
}

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Baut Slot-Listen aus einem stuendlichen Forecast.
 *
 * Vorgehen:
 *  1. Forecast nach Datum gruppieren (spot-lokaler Tag, IANA-TZ).
 *  2. Pro Tag: Wochentag im Spot-Lokal-Kalender bestimmen, daraus den Bucket
 *     (`weekdays` Mo-Fr vs `weekends` Sa-So) aus `prioritizedTimeWindows`
 *     auswaehlen.
 *  3. Pro Slot im Bucket: priority `"off"` → ueberspringen. Sonst Stunden
 *     filtern auf die spot-lokale Stunde innerhalb des Slot-Fensters.
 *  4. Konsekutive Stunden gruppieren.
 *  5. In Sessions der gewuenschten Dauer schneiden.
 *  6. Pro Session: MatchResult aggregieren (worst-case) + die Slot-Metadata
 *     (timeSlot + timeSlotPriority) auf das Slot-Objekt heften, damit der
 *     Conflict-Resolver den Priority-Multiplier rechnen kann.
 *
 * `timezone` ist optional und defaultet auf `"UTC"`. Spots ohne aufgeloeste
 * IANA-TZ verhalten sich damit wie frueher (UTC-Stunden, UTC-Tage).
 *
 * `prioritizedTimeWindows` ist die neue Form. Fuer Backwards-Compat akzeptiert
 * der Builder weiterhin `weeklyTimeWindows` — wird intern auf das 2-Bucket-
 * Format gehoben und alle Slots werden als "favorite" eingestuft (kein
 * Multiplier-Effekt, neutral).
 */
export function buildSlotsFromForecast(args: {
  forecastByHour: Array<{ validAt: Date } & MatchInput>;
  profile: ConditionsProfileJSON;
  /**
   * Neue Form (ab 2026-05-19). Wenn gesetzt, gewinnt dies und der Builder
   * uebernimmt die Priority-Metadaten in den Slot-Output.
   */
  prioritizedTimeWindows?: PrioritizedTimeWindowConfig;
  /**
   * Legacy-Form (2026-05-18). Wenn `prioritizedTimeWindows` nicht gesetzt
   * ist, wird das hier in den 2-Bucket-Form geliftet (alle Slots werden
   * `favorite`). Wenn BEIDE gesetzt sind, gewinnt `prioritizedTimeWindows`.
   */
  weeklyTimeWindows?: WeeklyTimeWindowConfig;
  sunTimes?: Map<string, SunTimeWindow>;
  tideRange?: TideRange;
  timezone?: string;
  coastFacingDeg?: number;
}): Slot[] {
  const {
    forecastByHour,
    profile,
    sunTimes,
    tideRange,
    coastFacingDeg,
    prioritizedTimeWindows,
    weeklyTimeWindows,
  } = args;
  const timezone = args.timezone ?? "UTC";
  if (forecastByHour.length === 0) return [];

  // Eingabe-Form normalisieren: bevorzugt prioritized, sonst weekly liften.
  // Wenn KEIN Format kommt: leere Buckets → keine Slots (Caller-Bug).
  const prioritized: PrioritizedTimeWindowConfig = prioritizedTimeWindows
    ? prioritizedTimeWindows
    : weeklyTimeWindows
      ? liftWeeklyToPrioritized(weeklyTimeWindows)
      : { weekdays: [], weekends: [] };

  // Sortieren (defensiv — Caller kann unsortiert reinreichen).
  const sorted = [...forecastByHour].sort(
    (a, b) => a.validAt.getTime() - b.validAt.getTime(),
  );

  // Nach Tag (spot-lokal) gruppieren — sonst rutschen Stunden in den
  // falschen Tag (z.B. 23:00 lokal Lissabon = 22:00 UTC, sortiert mit dem
  // morgendlichen Block des FOLGEnden UTC-Tages).
  const byDay = new Map<string, HourPoint[]>();
  for (const p of sorted) {
    const k = dayKeyForTimezone(p.validAt, timezone);
    const arr = byDay.get(k) ?? [];
    arr.push(p);
    byDay.set(k, arr);
  }

  const slots: Slot[] = [];

  for (const dayPoints of byDay.values()) {
    if (dayPoints.length === 0) continue;
    // Wochentag aus dem ERSTEN Punkt des Tages bestimmen — alle Punkte
    // dieses Tages teilen per Definition den gleichen Spot-lokalen
    // Wochentag (sie sind ja nach Spot-lokalem Tag gebuckelt).
    const weekday = weekdayKeyForTimezone(dayPoints[0]!.validAt, timezone);
    const bucket = bucketForDay(weekday);
    const slotsForDay = prioritized[bucket] ?? [];
    if (slotsForDay.length === 0) continue;

    // Step-Hint auf Tag-Basis bestimmen — vor time-window-Filter. Damit
    // weiss `groupConsecutive` auch dann die echte Forecast-Aufloesung (1h
    // vs 3h) wenn nach Window-Filter nur ein einzelner Punkt uebrig bleibt.
    const dayStepHint = detectStepMs(dayPoints);
    for (const slot of slotsForDay) {
      if (slot.priority === "off") continue;
      // Defensive: ungueltige Stunden-Konfig wuerde sonst alle Punkte
      // matchen oder gar keinen. Lieber Slot ueberspringen als stillen
      // Schaden anrichten.
      if (slot.endHour <= slot.startHour) continue;

      const inWindow = dayPoints.filter((p) =>
        isHourInWindow(p.validAt, slot, timezone),
      );
      if (inWindow.length === 0) continue;
      const groups = groupConsecutive(inWindow, dayStepHint);
      for (const group of groups) {
        const sessions = sliceIntoSessions(group, profile.sessionDurationMinutes);
        for (const session of sessions) {
          const inputs = session.points.map((p) => pickMatchInput(p, coastFacingDeg));
          const results = inputs.map((i) =>
            matchPointAgainstProfile(i, profile, tideRange),
          );
          const matchResult = aggregateResults(results);
          const start = session.points[0]!.validAt;
          const lastPoint = session.points[session.points.length - 1]!;
          // Slot-Ende: bei DICHTEN Daten (1h-step + N Punkte) = lastPoint +
          // stepMs (echte Session-Coverage). Bei SPARSEN Daten (3h-step,
          // 1 Punkt im Window) wuerde lastPoint + stepMs ueber das User-
          // konfigurierte Time-Window UND die Session-Duration hinausschiessen
          // (z.B. Window 8-10, Session 120min, aber Slot 8-11). Cappe deshalb
          // auf start + sessionDurationMinutes — das ist die explizite
          // User-Erwartung an die Block-Laenge.
          const sessionDurationMs = profile.sessionDurationMinutes * 60 * 1000;
          const rawEnd = lastPoint.validAt.getTime() + session.stepMs;
          const cappedEnd = start.getTime() + sessionDurationMs;
          const end = new Date(Math.min(rawEnd, cappedEnd));
          slots.push({
            start,
            end,
            forecastPoints: inputs,
            matchResult,
            timeSlot: slot.slot,
            timeSlotPriority: slot.priority,
          });
        }
      }
    }
  }

  // Final sortieren (Time-Windows wurden in Profile-Reihenfolge prozessiert).
  slots.sort((a, b) => a.start.getTime() - b.start.getTime());

  // Sunrise/Sunset-Filter (optional). Tage ohne Sun-Times werden NICHT
  // gefiltert — wir reichen keine Annahmen erfunden, lieber Slot durchlassen
  // als auf einer fehlenden Quelle stillschweigend canceln.
  if (sunTimes && sunTimes.size > 0) {
    return slots.filter((slot) => {
      const window = sunTimes.get(dayKeyForTimezone(slot.start, timezone));
      if (!window) return true;
      return slot.start >= window.sunriseUtc && slot.end <= window.sunsetUtc;
    });
  }

  return slots;
}

/**
 * Multiplier eines TimeSlotPriority. Wird vom Sync-Action-Layer importiert
 * damit der Conflict-Resolver-Pfad einen konsistenten Wert nutzt — Source-of-
 * truth bleibt aber `TIME_SLOT_PRIORITY_MULTIPLIER` im Schema.
 */
export function timeSlotPriorityMultiplier(
  priority: Exclude<TimeSlotPriority, "off"> | undefined,
): number {
  if (!priority) return 1;
  return TIME_SLOT_PRIORITY_MULTIPLIER[priority];
}
