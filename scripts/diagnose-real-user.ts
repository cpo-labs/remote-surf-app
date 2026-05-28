// scripts/diagnose-real-user.ts
//
// READ-ONLY Diagnose des echten Users (dev@example.com). Loescht
// NICHTS. Zeigt warum die Match-Pipeline ggf. 0 Slots produziert.
//
// Ausfuehren:  npx tsx --tsconfig tsconfig.json scripts/diagnose-real-user.ts

import { config as dotenvConfig } from "dotenv";
dotenvConfig({ path: ".env.local" });

import { eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  forecastSnapshot,
  spot,
  sunTime,
  user,
  type ConditionsProfileJSON,
} from "@/lib/db/schema";
import { matchPointAgainstProfile, type TideRange } from "@/lib/match/engine";
import {
  buildSlotsFromForecast,
  type SunTimeWindow,
} from "@/lib/match/slots";
import type { MatchInput } from "@/lib/match/types";
import { normalizeProfile } from "@/lib/profiles/defaults";
import { getProfileForSpot } from "@/lib/profiles/repository";
import {
  effectiveTimeWindows,
  getOrCreateSettings,
} from "@/lib/settings/repository";
import { listSpotsForUser } from "@/lib/spots/repository";
import {
  enrichMergedWithInterpolatedTide,
  extractTideEvents,
} from "@/lib/sync/tide-interpolation";

const USER_EMAIL = "dev@example.com";

function log(s: string) {
  console.log(s);
}
function h(s: string) {
  console.log("\n" + "=".repeat(70));
  console.log("  " + s);
  console.log("=".repeat(70));
}

async function main() {
  const [u] = await db.select().from(user).where(eq(user.email, USER_EMAIL));
  if (!u) throw new Error("User nicht gefunden");

  const spots = await listSpotsForUser(u.id);
  log(`User ${u.email} (${u.id}) hat ${spots.length} Spots`);

  const locals = spots.filter((s) => !s.isArea);
  log(`Lokale Spots: ${locals.length}, Areas: ${spots.length - locals.length}`);

  // Per-Wochentag Time-Windows aus den Settings — fuer Slot-Builder.
  // Diagnose laeuft mit den effektiven Werten des echten Users.
  const settings = await getOrCreateSettings(u.id);
  const weeklyTimeWindows = effectiveTimeWindows(settings);
  log(
    `Weekly time-windows: ${Object.entries(weeklyTimeWindows)
      .map(([day, wins]) => `${day}=${wins.length}`)
      .join(" ")}`,
  );

  for (const ls of locals) {
    h(`SPOT: ${ls.name}  (timezone=${ls.timezone ?? "(none)"}, coastFacing=${ls.coastFacingDeg ?? "(none)"})`);

    const profile = await getProfileForSpot(u.id, ls.id);
    if (!profile) {
      log("Kein Profile.");
      continue;
    }
    const norm = normalizeProfile(profile.data as ConditionsProfileJSON);
    log(`Profile-Fingerprint:`);
    log(`  swellHeight: ${norm.swellHeight.min}-${norm.swellHeight.max} ${norm.swellHeight.unit}`);
    log(`  swellPeriod: ${norm.swellPeriod.min}-${norm.swellPeriod.max} s`);
    log(`  swellEnergy: ${norm.swellEnergy.min}-${norm.swellEnergy.max} ${norm.swellEnergy.unit}`);
    log(`  swellDirection: ${norm.swellDirection.minDeg}-${norm.swellDirection.maxDeg}°`);
    log(`  wind.maxBySector: ${JSON.stringify(norm.wind.maxBySector)} (${norm.wind.unit})`);
    log(`  tide.preferredSubStates: ${JSON.stringify(norm.tide.preferredSubStates)}`);
    log(`  timeWindows: ${norm.timeWindows.map((w) => `${w.window}=${w.startHour}-${w.endHour}`).join(", ")} (LOCAL TIME)`);
    log(`  sessionDurationMinutes: ${norm.sessionDurationMinutes}`);

    // Snapshots laden (lokal + area)
    const ids: string[] = [];
    if (ls.areaSpotId !== null) ids.push(ls.areaSpotId);
    ids.push(ls.id);
    const allSnaps = await db
      .select()
      .from(forecastSnapshot)
      .where(inArray(forecastSnapshot.spotId, ids));

    // Per-hour merge mit SOURCE_RANK-aequivalenter Logik:
    // - swell: surf-forecast > windguru
    // - wind:  surf-forecast > windguru (nach Fix vom heute)
    // - tide:  surf-forecast only
    type SrcSnap = (typeof allSnaps)[number];
    const byHour = new Map<number, { sf?: SrcSnap; wg?: SrcSnap }>();
    for (const s of allSnaps) {
      const t = s.validAt instanceof Date ? s.validAt.getTime() : s.validAt;
      const slot = byHour.get(t) ?? {};
      if (s.source === "surf-forecast") slot.sf = s;
      if (s.source === "windguru-widget") slot.wg = s;
      byHour.set(t, slot);
    }

    function mergedInput(slot: { sf?: SrcSnap; wg?: SrcSnap }, validAt: Date): MatchInput & { validAt: Date } {
      const sf = slot.sf;
      const wg = slot.wg;
      return {
        validAt,
        // Surf-Forecast wins for swell + wind, Windguru fills gaps
        swellHeightM: sf?.swellHeightM ?? wg?.swellHeightM ?? undefined,
        swellPeriodS: sf?.swellPeriodS ?? wg?.swellPeriodS ?? undefined,
        swellDirectionDeg: sf?.swellDirectionDeg ?? wg?.swellDirectionDeg ?? undefined,
        swellEnergyKjm2: sf?.swellEnergyKjm2 ?? wg?.swellEnergyKjm2 ?? undefined,
        windSpeedKts: sf?.windSpeedKts ?? wg?.windSpeedKts ?? undefined,
        windDirectionDeg: sf?.windDirectionDeg ?? wg?.windDirectionDeg ?? undefined,
        tideHeightM: sf?.tideHeightM ?? undefined,
        coastFacingDeg: ls.coastFacingDeg ?? 270,
      };
    }

    const rawInputs: Array<MatchInput & { validAt: Date }> = [];
    for (const [t, slot] of byHour.entries()) {
      rawInputs.push(mergedInput(slot, new Date(t)));
    }
    rawInputs.sort((a, b) => a.validAt.getTime() - b.validAt.getTime());

    // Tide-Interpolation: gleiche Logik wie im Sync (sonst hat fast jede
    // hourly Reihe `tideHeightM=undefined` und die Match-Engine ueberspringt
    // den substate-Check).
    const inputs = enrichMergedWithInterpolatedTide(rawInputs, allSnaps);
    const tideEvents = extractTideEvents(allSnaps);
    log(`Tide-Events fuer Interpolation: ${tideEvents.length} (Spot+Area)`);

    // Tide-Range aus historischen Snapshots ist im Mini-MVP-DB-Stand
    // typischerweise nicht vorhanden — der Sync verwendet auch dann eine
    // Default-Fallback-Bandbreite. Im Diagnose-Script reichen wir explizit
    // `undefined` durch, damit die Engine auf TIDE_SUB_STATE_APPROX_M
    // (statische Default-Heights) faellt — identisch zum Sync wenn keine
    // 14-Tage-Historie da ist.
    const tideRange: TideRange | undefined = undefined;

    // Per-hour match-engine zaehlen
    let green = 0, yellow = 0, red = 0;
    const failReasons: Record<string, number> = {};
    const warnReasons: Record<string, number> = {};
    for (const i of inputs) {
      const r = matchPointAgainstProfile(i, norm, tideRange);
      if (r.status === "green") green++;
      else if (r.status === "yellow") yellow++;
      else red++;
      for (const f of r.reasoning.failed) failReasons[f] = (failReasons[f] ?? 0) + 1;
      for (const w of r.reasoning.warnings) warnReasons[w] = (warnReasons[w] ?? 0) + 1;
    }
    log(`\nHour-Match: green=${green} yellow=${yellow} red=${red} total=${inputs.length}`);
    if (Object.keys(failReasons).length > 0) {
      log(`Top-Fail-Reasons:`);
      const sorted = Object.entries(failReasons).sort((a, b) => b[1] - a[1]);
      for (const [r, c] of sorted.slice(0, 5)) log(`  ${c.toString().padStart(3)}× ${r}`);
    }
    if (Object.keys(warnReasons).length > 0) {
      log(`Top-Warning-Reasons:`);
      const sortedW = Object.entries(warnReasons).sort((a, b) => b[1] - a[1]);
      for (const [r, c] of sortedW.slice(0, 5)) log(`  ${c.toString().padStart(3)}× ${r}`);
    }

    // Sun-times laden
    const sourceSpotId = ls.areaSpotId ?? ls.id;
    const sunRows = await db.select().from(sunTime).where(eq(sunTime.spotId, sourceSpotId));
    const sunMap = new Map<string, SunTimeWindow>();
    for (const sr of sunRows) {
      const d = sr.date instanceof Date ? sr.date : new Date(sr.date);
      const sunrise = sr.sunriseUtc instanceof Date ? sr.sunriseUtc : new Date(sr.sunriseUtc);
      const sunset = sr.sunsetUtc instanceof Date ? sr.sunsetUtc : new Date(sr.sunsetUtc);
      sunMap.set(d.toISOString().slice(0, 10), { sunriseUtc: sunrise, sunsetUtc: sunset });
    }
    log(`Sun-times geladen: ${sunMap.size} Tage`);

    // Slot-Builder mit + ohne Sun-Filter
    const slotsNoSun = buildSlotsFromForecast({
      forecastByHour: inputs,
      profile: norm,
      weeklyTimeWindows,
      tideRange,
      timezone: ls.timezone ?? "UTC",
      coastFacingDeg: ls.coastFacingDeg ?? 270,
    });
    const slots = buildSlotsFromForecast({
      forecastByHour: inputs,
      profile: norm,
      weeklyTimeWindows,
      sunTimes: sunMap,
      tideRange,
      timezone: ls.timezone ?? "UTC",
      coastFacingDeg: ls.coastFacingDeg ?? 270,
    });
    const g1 = slots.filter((s) => s.matchResult.status === "green").length;
    const y1 = slots.filter((s) => s.matchResult.status === "yellow").length;
    log(`Slot-Builder (mit sun-filter):    total=${slots.length}  green=${g1}  yellow=${y1}`);
    log(`Slot-Builder (ohne sun-filter):   total=${slotsNoSun.length}  green=${slotsNoSun.filter((s) => s.matchResult.status === "green").length}`);

    if (slots.length > 0) {
      log(`Top 5 Slots (sun-filtered):`);
      const top = slots
        .filter((s) => s.matchResult.status !== "red")
        .sort((a, b) => b.matchResult.score - a.matchResult.score)
        .slice(0, 5);
      for (const s of top) {
        log(`  ${s.start.toISOString().slice(0, 16)}-${s.end.toISOString().slice(11, 16)}  ${s.matchResult.status.padEnd(6)} score=${s.matchResult.score}`);
      }
    }

    // ZOOM: morning-Window des "Zoom-Tages". Default = naechster Tag —
    // ueberschreibbar via ENV DIAGNOSE_ZOOM_DATE=YYYY-MM-DD.
    const zoomEnv = process.env.DIAGNOSE_ZOOM_DATE;
    const zoom = zoomEnv ? new Date(`${zoomEnv}T00:00:00Z`) : new Date(Date.now() + 86_400_000);
    const zoomY = zoom.getUTCFullYear();
    const zoomM = zoom.getUTCMonth();
    const zoomD = zoom.getUTCDate();
    log(`\nZoom ${zoom.toISOString().slice(0, 10)}, lokale Stunden 8-10 (morning):`);
    for (const i of inputs) {
      const d = i.validAt;
      if (d.getUTCFullYear() !== zoomY || d.getUTCMonth() !== zoomM || d.getUTCDate() !== zoomD) continue;
      const tzHour = ls.timezone
        ? Number(
            new Intl.DateTimeFormat("en-US", {
              timeZone: ls.timezone,
              hour: "numeric",
              hour12: false,
            }).format(d),
          )
        : d.getUTCHours();
      if (tzHour < 7 || tzHour > 11) continue;
      const r = matchPointAgainstProfile(i, norm, tideRange);
      const swellH = i.swellHeightM?.toFixed(1) ?? "-";
      const period = i.swellPeriodS?.toFixed(0) ?? "-";
      const wind = i.windSpeedKts?.toFixed(1) ?? "-";
      const energy = i.swellEnergyKjm2?.toFixed(0) ?? "-";
      const tideH = i.tideHeightM?.toFixed(2) ?? "-";
      const tideS = i.tideState ?? "-";
      const reasons = [...r.reasoning.failed, ...r.reasoning.warnings].join("; ");
      log(`  UTC ${d.toISOString().slice(11, 16)} (lokal ~${tzHour}:00) ${r.status.padEnd(6)} swell=${swellH}m@${period}s wind=${wind}kts energy=${energy} tide=${tideH}m/${tideS}  ${reasons}`);
    }
  }

  log("\nDone.");
}

main().then(() => process.exit(0)).catch((e) => {
  console.error("FAIL:", e);
  process.exit(1);
});
