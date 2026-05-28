// scripts/integration-test.ts
//
// End-to-end Integration-Test fuer remote-surf:
//   1. Cleanup: alte Spots + Snapshots loeschen
//   2. 3 Spots anlegen (Praia de Sul, Praia do Norte, Foz do Lizandro)
//   3. Discovery-Pfad pro Spot durchspielen (1. = needs-manual-input + Area
//      anlegen, 2. + 3. = matched-existing-area)
//   4. Sync-Trigger fuer Area
//   5. Snapshot-Count + Match-Engine durchlaufen
//   6. Bericht
//
// Lokal ausfuehren:
//   npx tsx scripts/integration-test.ts
//
// LOCAL-ONLY. Benutzt User dev@example.com aus der DB. Ohne diesen User
// failed der Test mit klarer Message.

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
  type Spot,
} from "@/lib/db/schema";
import { syncForecastForSpot } from "@/lib/forecast/sync";
import { syncSunTimesForSpot } from "@/lib/forecast/sun-times";
import {
  createAreaAndLinkSpot,
  discoverAreaForSpot,
  linkSpotToArea,
} from "@/lib/spots/discovery";
import { createProfileForSpot, getProfileForSpot } from "@/lib/profiles/repository";
import { matchPointAgainstProfile } from "@/lib/match/engine";
import type { MatchInput } from "@/lib/match/types";
import { normalizeProfile } from "@/lib/profiles/defaults";
import {
  createSpot,
  listSpotsForUser,
  setSpotExternalIds,
} from "@/lib/spots/repository";

const USER_EMAIL = "dev@example.com";

const SPOTS_TO_CREATE = [
  {
    name: "Praia de Sul",
    lat: 38.9585,
    lng: -9.4171,
    surfForecastSlug: "Praia-do-Sul-1",
  },
  {
    name: "Praia do Norte",
    lat: 38.972,
    lng: -9.42,
    surfForecastSlug: "Praiado-Norte",
  },
  {
    name: "Foz do Lizandro",
    lat: 38.9437,
    lng: -9.4192,
    surfForecastSlug: "Fozdo-Lizandro",
  },
] as const;

const AREA_NAME = "Ericeira";
const WINDGURU_SPOT_ID = "9472"; // Ericeira-Region

function log(msg: string) {
  console.log(msg);
}

function logHeader(title: string) {
  console.log(`\n${"=".repeat(60)}`);
  console.log(`  ${title}`);
  console.log(`${"=".repeat(60)}`);
}

async function lookupUserId(): Promise<string> {
  const [u] = await db
    .select()
    .from(user)
    .where(eq(user.email, USER_EMAIL))
    .limit(1);
  if (!u) {
    throw new Error(
      `User ${USER_EMAIL} nicht in DB. Bitte vorher einmal in der App einloggen.`,
    );
  }
  return u.id;
}

async function cleanupExistingSpots(userId: string): Promise<void> {
  logHeader("PHASE 1 — Cleanup");
  const existing = await listSpotsForUser(userId);
  log(`Existing spots: ${existing.length}`);
  const spotIds = existing.map((s) => s.id);
  // Snapshots + SunTimes der User-Spots wegraeumen, BEVOR die Spots fallen
  // (die FK ON DELETE CASCADE wuerde das auch tun, aber explizit ist es
  // robuster — und unscoped wuerden wir bei einem zweiten User dessen Daten
  // mit-wipen).
  if (spotIds.length > 0) {
    await db
      .delete(forecastSnapshot)
      .where(inArray(forecastSnapshot.spotId, spotIds));
    await db.delete(sunTime).where(inArray(sunTime.spotId, spotIds));
  }
  for (const s of existing) {
    log(`  Deleting "${s.name}" (${s.id})`);
    await db.delete(spot).where(eq(spot.id, s.id));
  }
  log("Snapshots + sun_times geleert (user-scoped).");
}

interface SpotSetup {
  spot: Spot;
  areaSpotId: string | null;
}

async function setupSpot(
  userId: string,
  cfg: (typeof SPOTS_TO_CREATE)[number],
  isFirst: boolean,
): Promise<SpotSetup> {
  logHeader(`PHASE 2 — Spot: ${cfg.name}`);
  const created = await createSpot({
    userId,
    name: cfg.name,
    lat: cfg.lat,
    lng: cfg.lng,
  });
  await createProfileForSpot({ userId, spotId: created.id });
  log(`Created spot ${created.id}`);

  // Discovery exakt wie createSpotAction es macht
  log(`\nDiscovery laeuft...`);
  const discovery = await discoverAreaForSpot({
    userId,
    spotLat: created.lat,
    spotLng: created.lng,
    spotName: created.name,
  });
  log(`Status: ${discovery.status}`);
  log(`  suggestedRegionName: "${discovery.suggestedRegionName}"`);
  log(
    `  suggestedSurfForecastSlug: "${discovery.suggestedSurfForecastSlug ?? "(none)"}"`,
  );
  log(`  windguruSearchLink: ${discovery.windguruSearchLink}`);
  log(`  surfForecastSearchLink: ${discovery.surfForecastSearchLink}`);

  let areaSpotId: string | null = null;
  if (
    discovery.status === "matched-existing-area" &&
    discovery.areaSpotId !== undefined
  ) {
    log(`→ Match auf Area ${discovery.areaSpotId} — linke Spot ein`);
    await linkSpotToArea({
      userId,
      spotId: created.id,
      areaSpotId: discovery.areaSpotId,
    });
    areaSpotId = discovery.areaSpotId;
    // Plus: SETZE den per-spot surfForecastSlug auf den korrekten lokalen Slug
    // (Norte != Sul != Foz, jeder Spot hat seinen eigenen Surf-Forecast).
    // Aber: Architektur sagt externalIds nur an Area. Heisst Forecast wird
    // pro Area gefetched, nicht pro lokalem Spot. Hmm.
    // Workaround: setze surfForecastSlug auf den lokalen Slug AM SPOT (nicht
    // an der Area). Damit der Provider den richtigen Slug nutzt fuer Norte/Foz.
    // → das verlangt eine Architektur-Aenderung. Fuer V1: nur Area-Slug wird
    // verwendet. Norte/Foz erben Praia-do-Sul-1-Forecast. Trade-off.
  } else if (
    discovery.status === "needs-manual-input" &&
    isFirst
  ) {
    log(
      `→ Erste Area "${AREA_NAME}" anlegen mit windguru=${WINDGURU_SPOT_ID}, surfForecastSlug=${cfg.surfForecastSlug}`,
    );
    const areaResult = await createAreaAndLinkSpot({
      userId,
      spotId: created.id,
      regionName: AREA_NAME,
      windguruSpotId: WINDGURU_SPOT_ID,
      surfForecastSlug: cfg.surfForecastSlug,
    });
    areaSpotId = areaResult.areaSpotId;
    log(`Area created: ${areaSpotId}`);
  } else {
    log(
      `WARN: Discovery returned ${discovery.status} but isFirst=${isFirst}, areaSpotId=${discovery.areaSpotId}. Inconsistent state.`,
    );
  }
  // Worker LL: jeder lokale Spot bekommt seinen EIGENEN Surf-Forecast-Slug
  // damit Sul/Norte/Foz unterschiedliche Snapshots haben (Bathymetrie-
  // korrigiert pro Spot). Windguru bleibt am Area-Parent.
  if (areaSpotId !== null) {
    await setSpotExternalIds(created.id, userId, {
      surfForecastSlug: cfg.surfForecastSlug,
    });
    log(`Local-Spot eigener slug gesetzt: ${cfg.surfForecastSlug}`);
  }
  return { spot: created, areaSpotId };
}

async function dumpDbState(userId: string): Promise<void> {
  logHeader("PHASE 3 — DB-State nach Setup");
  const all = await listSpotsForUser(userId);
  for (const s of all) {
    log(
      `  ${s.name.padEnd(20)} ${s.isArea ? "AREA" : "spot"}  area=${(s.areaSpotId ?? "-").padEnd(36)}  externalIds=${JSON.stringify(s.externalIds ?? null)}`,
    );
  }
}

async function syncAll(userId: string): Promise<void> {
  logHeader("PHASE 4 — Forecast-Sync");
  const all = await listSpotsForUser(userId);
  // Areas + Standalones: voller Sync (Windguru + Surf-Forecast).
  // Locals mit eigenem surfForecastSlug: zusaetzlicher Surf-Forecast-only-Sync
  // (Wind/Swell-Hoehe sind Bathymetrie-korrigiert pro Spot, Windguru bleibt
  // am Area).
  const targets = all.filter((s) => {
    if (s.isArea) return true;
    if (s.areaSpotId === null) return true;
    const hasOwnSlug =
      s.externalIds !== null &&
      typeof s.externalIds === "object" &&
      typeof (s.externalIds as Record<string, unknown>).surfForecastSlug ===
        "string";
    return hasOwnSlug;
  });
  log(`Sync targets: ${targets.length}`);
  for (const t of targets) {
    log(`\nSync ${t.name} (${t.isArea ? "AREA" : "standalone"})...`);
    try {
      const result = await syncForecastForSpot({
        spotId: t.id,
        lat: t.lat,
        lng: t.lng,
        externalIds: t.externalIds ?? null,
        timezone: t.timezone ?? null,
      });
      log(
        `  → ${result.snapshotCount} snapshots from ${result.sources.join(", ") || "(none)"}`,
      );
      if (result.errors.length > 0) {
        for (const e of result.errors) log(`  ERROR: ${e}`);
      }
    } catch (e: unknown) {
      log(`  THREW: ${e instanceof Error ? e.message : String(e)}`);
    }

    // Sun-Times sync auch
    try {
      await syncSunTimesForSpot({
        spotId: t.id,
        lat: t.lat,
        lng: t.lng,
      });
      log(`  + sun_times synced`);
    } catch (e: unknown) {
      log(`  sun_times FAILED: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

async function dumpSnapshotStats(userId: string): Promise<void> {
  logHeader("PHASE 5 — Snapshots in DB");
  const all = await listSpotsForUser(userId);
  const spotIds = all.map((s) => s.id);
  const snapshots =
    spotIds.length === 0
      ? []
      : await db
          .select()
          .from(forecastSnapshot)
          .where(inArray(forecastSnapshot.spotId, spotIds));
  log(`Total snapshots: ${snapshots.length}`);

  const bySource: Record<string, number> = {};
  for (const s of snapshots) {
    bySource[s.source] = (bySource[s.source] ?? 0) + 1;
  }
  log(`By source: ${JSON.stringify(bySource)}`);

  const bySpot: Record<string, number> = {};
  for (const s of snapshots) {
    bySpot[s.spotId] = (bySpot[s.spotId] ?? 0) + 1;
  }
  for (const [spotId, count] of Object.entries(bySpot)) {
    const sp = all.find((x) => x.id === spotId);
    log(`  ${sp?.name ?? spotId}: ${count} snapshots`);
  }

  // Vollstaendigkeits-Check pro Provider (sample)
  for (const source of Object.keys(bySource)) {
    const sample = snapshots.find((s) => s.source === source);
    if (!sample) continue;
    log(`\nSample ${source}:`);
    log(
      `  valid_at=${new Date(sample.validAt).toISOString()} swell=${sample.swellHeightM}m@${sample.swellPeriodS}s dir=${sample.swellDirectionDeg}° wind=${sample.windSpeedKts}kts@${sample.windDirectionDeg}° tide=${sample.tideHeightM}m`,
    );
  }
}

async function runMatchEngine(userId: string): Promise<void> {
  logHeader("PHASE 6 — Match-Engine pro Spot");
  const all = await listSpotsForUser(userId);
  const localSpots = all.filter((s) => !s.isArea);

  for (const ls of localSpots) {
    log(`\n--- ${ls.name} ---`);
    const profile = await getProfileForSpot(userId, ls.id);
    if (!profile) {
      log(`  Kein Profile.`);
      continue;
    }
    const norm = normalizeProfile(profile.data as ConditionsProfileJSON);

    // Snapshot-Quelle: bei Local-Spot → Area-Parent. Bei Standalone → self.
    // Worker LL: lokale Spots haben ggf. eigene Snapshots (Surf-Forecast pro
    // Spot). Wir lesen beide Quellen — Area-Parent UND lokalen Spot — und
    // lassen den per-hour-Merge first-non-null-wins greifen. WICHTIG: lokal
    // muss VORHER iteriert werden damit local-snapshots gegen Area-Defaults
    // gewinnen (z.B. Norte 8.1 kts statt Area-default Sul 5.4 kts).
    const sourceSpotIds: string[] = [];
    if (ls.areaSpotId !== null) sourceSpotIds.push(ls.areaSpotId);
    sourceSpotIds.push(ls.id);
    const allSnaps = await db
      .select()
      .from(forecastSnapshot)
      .where(inArray(forecastSnapshot.spotId, sourceSpotIds));
    // Lokal-Snapshots ZUERST, Area-Snapshots danach (first-wins-merge).
    const snapshots = [
      ...allSnaps.filter((s) => s.spotId === ls.id),
      ...allSnaps.filter((s) => s.spotId !== ls.id),
    ];
    log(
      `  Snapshots aus [${sourceSpotIds.join(", ")}]: ${snapshots.length} (lokal-first)`,
    );

    if (snapshots.length === 0) {
      log(`  → keine Snapshots, kann nicht matchen`);
      continue;
    }

    // Merge per valid_at: mehrere Source-Snapshots fuer denselben Zeitpunkt
    // werden zu EINEM Match-Input zusammengefasst (Surf-Forecast + Windguru).
    // Match-Engine nutzt SOURCE_RANK pro Feld; hier vereinfacht via
    // "first non-null wins" was reicht fuer den Zaehl-Test.
    const byTime = new Map<
      number,
      ReturnType<typeof toMatchInput>
    >();
    for (const snap of snapshots) {
      const t =
        snap.validAt instanceof Date ? snap.validAt.getTime() : snap.validAt;
      const incoming = toMatchInput(snap, ls.coastFacingDeg);
      const prev = byTime.get(t);
      if (!prev) {
        byTime.set(t, incoming);
      } else {
        byTime.set(t, mergeInput(prev, incoming));
      }
    }
    log(`  Merged auf ${byTime.size} timeslots`);

    let green = 0;
    let yellow = 0;
    let red = 0;
    const failedReasons: Record<string, number> = {};

    for (const input of byTime.values()) {
      const result = matchPointAgainstProfile(input, norm);
      if (result.status === "green") green++;
      else if (result.status === "yellow") yellow++;
      else red++;

      for (const fail of result.reasoning.failed) {
        failedReasons[fail] = (failedReasons[fail] ?? 0) + 1;
      }
    }
    log(`  Match-Verteilung: green=${green}, yellow=${yellow}, red=${red}`);
    if (Object.keys(failedReasons).length > 0) {
      log(`  Top-Fail-Reasons:`);
      const sorted = Object.entries(failedReasons).sort(
        (a, b) => b[1] - a[1],
      );
      for (const [reason, count] of sorted.slice(0, 5)) {
        log(`    ${count.toString().padStart(4)}× ${reason}`);
      }
    }

    // Zoom auf Mittwoch 20. Mai — laut User-Erwartung sollte das DER Surf-Tag sein
    log(`\n  Zoom: Wed 20 May 2026 (UTC):`);
    for (const [t, input] of [...byTime.entries()].sort(
      ([a], [b]) => a - b,
    )) {
      const d = new Date(t);
      if (d.getUTCFullYear() !== 2026) continue;
      if (d.getUTCMonth() !== 4) continue; // 0-indexed: 4 = Mai
      if (d.getUTCDate() !== 20) continue;
      const r = matchPointAgainstProfile(input, norm);
      log(
        `    ${d.toISOString().slice(11, 16)}  ${r.status.padEnd(6)}  swell=${input.swellHeightM?.toFixed(1) ?? "-"}m@${input.swellPeriodS?.toFixed(0) ?? "-"}s/${input.swellDirectionDeg?.toFixed(0) ?? "-"}° wind=${input.windSpeedKts?.toFixed(1) ?? "-"}kts@${input.windDirectionDeg?.toFixed(0) ?? "-"}° ${r.reasoning.failed.join("; ")}`,
      );
    }
  }
}

function toMatchInput(
  snap: typeof forecastSnapshot.$inferSelect,
  coastFacingDeg: number | null,
): MatchInput {
  return {
    swellHeightM: snap.swellHeightM ?? undefined,
    swellPeriodS: snap.swellPeriodS ?? undefined,
    swellDirectionDeg: snap.swellDirectionDeg ?? undefined,
    windSpeedKts: snap.windSpeedKts ?? undefined,
    windDirectionDeg: snap.windDirectionDeg ?? undefined,
    tideHeightM: snap.tideHeightM ?? undefined,
    swellEnergyKjm2: snap.swellEnergyKjm2 ?? undefined,
    coastFacingDeg: coastFacingDeg ?? 270,
  };
}

function mergeInput(a: MatchInput, b: MatchInput): MatchInput {
  return {
    swellHeightM: a.swellHeightM ?? b.swellHeightM,
    swellPeriodS: a.swellPeriodS ?? b.swellPeriodS,
    swellDirectionDeg: a.swellDirectionDeg ?? b.swellDirectionDeg,
    windSpeedKts: a.windSpeedKts ?? b.windSpeedKts,
    windDirectionDeg: a.windDirectionDeg ?? b.windDirectionDeg,
    tideHeightM: a.tideHeightM ?? b.tideHeightM,
    swellEnergyKjm2: a.swellEnergyKjm2 ?? b.swellEnergyKjm2,
    coastFacingDeg: a.coastFacingDeg ?? b.coastFacingDeg,
  };
}

async function main() {
  log("remote-surf integration test");
  log(`Started: ${new Date().toISOString()}`);

  const userId = await lookupUserId();
  log(`User: ${userId}`);

  await cleanupExistingSpots(userId);

  // 3 Spots anlegen + Discovery durchspielen
  for (let i = 0; i < SPOTS_TO_CREATE.length; i++) {
    await setupSpot(userId, SPOTS_TO_CREATE[i]!, i === 0);
  }

  await dumpDbState(userId);
  await syncAll(userId);
  await dumpSnapshotStats(userId);
  await runMatchEngine(userId);

  log("\n✓ Done.");
}

main()
  .then(() => process.exit(0))
  .catch((e: unknown) => {
    console.error("\n✗ FAILED:", e);
    process.exit(1);
  });
