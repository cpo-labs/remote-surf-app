// End-to-End-Test fuer Calendar-Block-Generierung.
// Simuliert syncCalendarAction-Pfad bis zur Block-Liste (was an
// syncCalendarBlocks uebergeben wuerde). Zeigt explizit Dauer pro Block.

import { config as dotenvConfig } from "dotenv";
dotenvConfig({ path: ".env.local" });

import { eq, inArray, gte, lte, and, isNotNull } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  forecastSnapshot,
  spot,
  sunTime,
  user,
  type ConditionsProfileJSON,
} from "@/lib/db/schema";
import { matchPointAgainstProfile } from "@/lib/match/engine";
import { buildSlotsFromForecast, type SunTimeWindow } from "@/lib/match/slots";
import type { MatchInput } from "@/lib/match/types";
import { normalizeProfile } from "@/lib/profiles/defaults";
import { getProfileForSpot } from "@/lib/profiles/repository";
import { effectivePrioritizedWindows, getOrCreateSettings } from "@/lib/settings/repository";
import { listSpotsForUser } from "@/lib/spots/repository";
import { enrichMergedWithInterpolatedTide } from "@/lib/sync/tide-interpolation";

async function main() {
  const [u] = await db.select().from(user).where(eq(user.email, "dev@example.com"));
  if (!u) throw new Error("User not found");

  const settings = await getOrCreateSettings(u.id);
  const prioritizedTimeWindows = effectivePrioritizedWindows(settings);
  console.log(`settings.maxSessionsPerDay=${settings.maxSessionsPerDay}`);

  const spots = await listSpotsForUser(u.id);
  const locals = spots.filter((s) => !s.isArea);
  console.log(`Locals: ${locals.map((s) => `${s.name}(${s.priority})`).join(", ")}\n`);

  type Candidate = {
    spotName: string;
    startUtc: Date;
    endUtc: Date;
    status: string;
    score: number;
    durationMin: number;
    expectedDurationMin: number;
  };
  const allCandidates: Candidate[] = [];

  for (const ls of locals) {
    const profile = await getProfileForSpot(u.id, ls.id);
    if (!profile) continue;
    const norm = normalizeProfile(profile.data as ConditionsProfileJSON);

    const ids = [ls.id];
    if (ls.areaSpotId !== null) ids.push(ls.areaSpotId);
    const allSnaps = await db.select().from(forecastSnapshot).where(inArray(forecastSnapshot.spotId, ids));

    type SrcSnap = (typeof allSnaps)[number];
    const byHour = new Map<number, { sf?: SrcSnap; wg?: SrcSnap }>();
    for (const s of allSnaps) {
      const t = s.validAt instanceof Date ? s.validAt.getTime() : s.validAt;
      const slot = byHour.get(t) ?? {};
      if (s.source === "surf-forecast") slot.sf = s;
      if (s.source === "windguru-widget") slot.wg = s;
      byHour.set(t, slot);
    }
    const rawInputs: Array<MatchInput & { validAt: Date }> = [];
    for (const [t, slot] of byHour.entries()) {
      const sf = slot.sf, wg = slot.wg;
      rawInputs.push({
        validAt: new Date(t),
        swellHeightM: sf?.swellHeightM ?? wg?.swellHeightM ?? undefined,
        swellPeriodS: sf?.swellPeriodS ?? wg?.swellPeriodS ?? undefined,
        swellDirectionDeg: sf?.swellDirectionDeg ?? wg?.swellDirectionDeg ?? undefined,
        swellEnergyKjm2: sf?.swellEnergyKjm2 ?? wg?.swellEnergyKjm2 ?? undefined,
        windSpeedKts: sf?.windSpeedKts ?? wg?.windSpeedKts ?? undefined,
        windDirectionDeg: sf?.windDirectionDeg ?? wg?.windDirectionDeg ?? undefined,
        tideHeightM: sf?.tideHeightM ?? undefined,
        coastFacingDeg: ls.coastFacingDeg ?? 270,
      });
    }
    const inputs = enrichMergedWithInterpolatedTide(rawInputs, allSnaps);

    const sourceSpotId = ls.areaSpotId ?? ls.id;
    const sunRows = await db.select().from(sunTime).where(eq(sunTime.spotId, sourceSpotId));
    const sunMap = new Map<string, SunTimeWindow>();
    for (const sr of sunRows) {
      const d = sr.date instanceof Date ? sr.date : new Date(sr.date);
      sunMap.set(d.toISOString().slice(0, 10), {
        sunriseUtc: sr.sunriseUtc instanceof Date ? sr.sunriseUtc : new Date(sr.sunriseUtc),
        sunsetUtc: sr.sunsetUtc instanceof Date ? sr.sunsetUtc : new Date(sr.sunsetUtc),
      });
    }

    const builtSlots = buildSlotsFromForecast({
      forecastByHour: inputs,
      profile: norm,
      prioritizedTimeWindows,
      sunTimes: sunMap,
      timezone: ls.timezone ?? "UTC",
      coastFacingDeg: ls.coastFacingDeg ?? 270,
    });

    for (const slot of builtSlots) {
      if (slot.matchResult.status === "red") continue;
      const durationMin = Math.round((slot.end.getTime() - slot.start.getTime()) / 60000);
      allCandidates.push({
        spotName: ls.name,
        startUtc: slot.start,
        endUtc: slot.end,
        status: slot.matchResult.status,
        score: slot.matchResult.score,
        durationMin,
        expectedDurationMin: norm.sessionDurationMinutes,
      });
    }
  }

  console.log(`Total Candidates: ${allCandidates.length}`);

  const grouped = new Map<string, Candidate[]>();
  for (const c of allCandidates) {
    const day = c.startUtc.toISOString().slice(0, 10);
    const arr = grouped.get(day) ?? [];
    arr.push(c);
    grouped.set(day, arr);
  }

  console.log("\nDauer-Check pro Tag (nach Slot-Builder, vor capping):");
  for (const day of [...grouped.keys()].sort()) {
    const slots = grouped.get(day)!.sort((a, b) => b.score - a.score);
    console.log(`\n  ${day}:`);
    for (const s of slots) {
      const startHm = s.startUtc.toISOString().slice(11, 16);
      const endHm = s.endUtc.toISOString().slice(11, 16);
      const flag =
        s.durationMin !== s.expectedDurationMin
          ? `  ← DAUER-PROBLEM (erwartet ${s.expectedDurationMin}min)`
          : "";
      console.log(`    ${startHm}-${endHm}  (${s.durationMin}min)  ${s.status.padEnd(6)} score=${s.score.toString().padStart(3)}  ${s.spotName}${flag}`);
    }
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
