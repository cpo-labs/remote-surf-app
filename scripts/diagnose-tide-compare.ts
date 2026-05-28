// scripts/diagnose-tide-compare.ts
//
// READ-ONLY ad-hoc Vergleich: Norte (high-tide-spot) vs Sao Sebastiao
// (low-tide-spot). Zeigt fuer 18.05.2026 (Standard) jeden Slot beider Spots
// nebeneinander mit tide-height + state + match-status.
//
// Ausfuehren:  npx tsx --tsconfig tsconfig.json scripts/diagnose-tide-compare.ts

import { config as dotenvConfig } from "dotenv";
dotenvConfig({ path: ".env.local" });

import { eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  DEFAULT_WEEKLY_TIME_WINDOWS,
  forecastSnapshot,
  user,
  type ConditionsProfileJSON,
} from "@/lib/db/schema";
import { matchPointAgainstProfile, type TideRange } from "@/lib/match/engine";
import { buildSlotsFromForecast } from "@/lib/match/slots";
import type { MatchInput } from "@/lib/match/types";
import { normalizeProfile } from "@/lib/profiles/defaults";
import { getProfileForSpot } from "@/lib/profiles/repository";
import { listSpotsForUser } from "@/lib/spots/repository";
import {
  enrichMergedWithInterpolatedTide,
  extractTideEvents,
} from "@/lib/sync/tide-interpolation";

const USER_EMAIL = "dev@example.com";
const ZOOM_DATE = process.env.DIAGNOSE_ZOOM_DATE ?? "2026-05-18";

function log(s: string) {
  console.log(s);
}

async function main() {
  const [u] = await db.select().from(user).where(eq(user.email, USER_EMAIL));
  if (!u) throw new Error("User nicht gefunden");

  const spots = await listSpotsForUser(u.id);
  const norte = spots.find((s) => s.name === "Praia do Norte");
  const seb = spots.find((s) => s.name === "Sao Sebastiao");
  if (!norte || !seb) throw new Error("Norte oder Sao Sebastiao fehlen");

  log(`Vergleich Norte vs Sao Sebastiao am ${ZOOM_DATE} (UTC)`);
  log("");

  // Tide-Events fuer das gemeinsame Area-Parent.
  const areaId = norte.areaSpotId ?? norte.id;
  const allSnaps = await db
    .select()
    .from(forecastSnapshot)
    .where(inArray(forecastSnapshot.spotId, [areaId, norte.id, seb.id]));

  const events = extractTideEvents(allSnaps);
  const zoomMs = new Date(`${ZOOM_DATE}T00:00:00Z`).getTime();
  const zoomEndMs = zoomMs + 24 * 60 * 60 * 1000;
  log("Tide-Events am Tag (vom surf-forecast scraper):");
  for (const e of events) {
    if (e.ms < zoomMs - 6 * 3600_000 || e.ms > zoomEndMs + 6 * 3600_000) continue;
    log(`  ${new Date(e.ms).toISOString()}  ${e.state.padEnd(4)}  ${e.heightM.toFixed(2)}m`);
  }
  log("");

  type SrcSnap = (typeof allSnaps)[number];
  const byHour = new Map<number, { sf?: SrcSnap; wg?: SrcSnap }>();
  for (const s of allSnaps) {
    const t = s.validAt instanceof Date ? s.validAt.getTime() : s.validAt;
    // Floor to hour, sonst landen tide-events an HH:MM in ihrer eigenen Map-Key.
    const hourMs = t - (t % 3600_000);
    const slot = byHour.get(hourMs) ?? {};
    if (s.source === "surf-forecast") slot.sf = s;
    if (s.source === "windguru-widget") slot.wg = s;
    byHour.set(hourMs, slot);
  }

  function mergedInput(
    slot: { sf?: SrcSnap; wg?: SrcSnap },
    validAt: Date,
  ): MatchInput & { validAt: Date } {
    const sf = slot.sf;
    const wg = slot.wg;
    return {
      validAt,
      swellHeightM: sf?.swellHeightM ?? wg?.swellHeightM ?? undefined,
      swellPeriodS: sf?.swellPeriodS ?? wg?.swellPeriodS ?? undefined,
      swellDirectionDeg: sf?.swellDirectionDeg ?? wg?.swellDirectionDeg ?? undefined,
      swellEnergyKjm2: sf?.swellEnergyKjm2 ?? wg?.swellEnergyKjm2 ?? undefined,
      windSpeedKts: sf?.windSpeedKts ?? wg?.windSpeedKts ?? undefined,
      windDirectionDeg: sf?.windDirectionDeg ?? wg?.windDirectionDeg ?? undefined,
      tideHeightM:
        sf?.tideHeightM !== null && sf?.tideHeightM !== undefined
          ? sf.tideHeightM
          : undefined,
    };
  }

  const rawInputs: Array<MatchInput & { validAt: Date }> = [];
  for (const [t, slot] of byHour.entries()) {
    rawInputs.push(mergedInput(slot, new Date(t)));
  }
  rawInputs.sort((a, b) => a.validAt.getTime() - b.validAt.getTime());
  const inputs = enrichMergedWithInterpolatedTide(rawInputs, allSnaps);

  // Pro Spot match-en
  for (const spot of [norte, seb]) {
    const profile = await getProfileForSpot(u.id, spot.id);
    if (!profile) continue;
    const norm = normalizeProfile(profile.data as ConditionsProfileJSON);
    const tideRange: TideRange | undefined = undefined;

    log(`=== ${spot.name} ===`);
    log(`  preferredSubStates: ${JSON.stringify(norm.tide.preferredSubStates)}`);
    log("");
    log("  UTC-Stunde | tide-height/state (interp) | match     | reasoning");
    for (const i of inputs) {
      const d = i.validAt;
      if (d.getTime() < zoomMs || d.getTime() >= zoomEndMs) continue;
      const r = matchPointAgainstProfile(
        { ...i, coastFacingDeg: spot.coastFacingDeg ?? 270 },
        norm,
        tideRange,
      );
      const tideH = typeof i.tideHeightM === "number" ? `${i.tideHeightM.toFixed(2)}m` : "-";
      const tideS = i.tideState ?? "-";
      const warn = r.reasoning.warnings.find((w) => w.startsWith("tideSubState"));
      const fail = r.reasoning.failed.slice(0, 1).join(", ");
      const reason = [warn, fail].filter(Boolean).join(" | ");
      log(
        `  ${d.toISOString().slice(11, 16)}     | ${tideH.padEnd(7)}/${tideS.padEnd(4)}        | ${r.status.padEnd(6)} | ${reason}`,
      );
    }

    // Slot-builder mit Sun-Filter overgesprungen — wir wollen nur sehen, was die
    // Engine pro Stunde sagt. Slot-Counts pro Status fuer den Day-Bucket.
    const allSlots = buildSlotsFromForecast({
      forecastByHour: inputs,
      profile: norm,
      // Diagnose nutzt die Defaults — wir vergleichen Spot-Conditions,
      // nicht die User-spezifischen Wochentag-Praeferenzen.
      weeklyTimeWindows: DEFAULT_WEEKLY_TIME_WINDOWS,
      tideRange,
      timezone: spot.timezone ?? "UTC",
      coastFacingDeg: spot.coastFacingDeg ?? 270,
    });
    const daySlots = allSlots.filter((s) => {
      const t = s.start.getTime();
      return t >= zoomMs && t < zoomEndMs;
    });
    const sCounts = { green: 0, yellow: 0, red: 0 };
    for (const s of daySlots) sCounts[s.matchResult.status]++;
    log("");
    log(
      `  Slot-Counts am Tag: green=${sCounts.green}  yellow=${sCounts.yellow}  red=${sCounts.red}  (total=${daySlots.length})`,
    );
    log("  Slots:");
    for (const s of daySlots) {
      log(
        `    ${s.start.toISOString().slice(11, 16)}-${s.end.toISOString().slice(11, 16)}  ${s.matchResult.status.padEnd(6)} score=${s.matchResult.score}`,
      );
    }
    log("");
  }
}

main().then(() => process.exit(0)).catch((e) => {
  console.error("FAIL:", e);
  process.exit(1);
});
