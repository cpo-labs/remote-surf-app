// Tide-Interpolation
//
// External tide sources typically provide tides only as diskrete high/low-Events (typisch ~4
// per day, minute-precision). Hourly snapshots from forecast sources
// Forecast Wave/Wind) haben dagegen `tideHeightM=null`. Im merge-Output
// hatte deshalb nur die rare Stunde, in deren Bucket exakt ein Event
// fiel, ueberhaupt tide-Daten — alle anderen Stunden gingen ohne tide in
// die Match-Engine, und `checkTideSubState` wurde schlicht uebersprungen.
//
// Konsequenz: zwei Spots mit demselben Forecast-Slug aber unterschiedlichen
// tide-Praeferenzen (z.B. Praia do Norte = high-tide-Spot vs Sao Sebastiao
// = low-tide-Spot) bekamen identische Match-Resultate. Genau diesen Bug
// fixen wir hier.
//
// Loesung: zwischen tide-Events linear interpolieren. Tide ist eigentlich
// sinusoidal, aber ueber ~6h-Spannen ist linear akzeptable Naeherung
// (Worst-Case-Fehler in der Mitte ~10%, Match-Engine ist toleranter als
// das). Pro merged hour ohne tide-Daten setzen wir interpolierten
// `tideHeightM` + abgeleiteten `tideState` aus dem flankierenden
// Event-Paar. Stunden VOR dem ersten oder NACH dem letzten Event bleiben
// untouched (keine Extrapolation — wir erfinden nichts).
//
// Pure Functions ohne IO — in eigener Datei, damit sie auch aus dem
// `"use server"`-actions.ts importiert UND aus Diagnose-Scripts / Tests
// genutzt werden koennen.

import type { ForecastSnapshot } from "@/lib/db/schema";
import type { MatchInput } from "@/lib/match/types";

export type TideEvent = {
  ms: number;
  heightM: number;
  state: "low" | "high";
};

/**
 * Extrahiert tide-Events (high/low mit Minuten-Genauigkeit) aus den raw
 * snapshots, sortiert nach Zeit. Werden zur Interpolation der hourly
 * merged-Reihen benoetigt — siehe `enrichMergedWithInterpolatedTide`.
 */
export function extractTideEvents(snapshots: ForecastSnapshot[]): TideEvent[] {
  const events: TideEvent[] = [];
  for (const snap of snapshots) {
    if (typeof snap.tideHeightM !== "number" || !Number.isFinite(snap.tideHeightM)) {
      continue;
    }
    if (snap.tideState !== "low" && snap.tideState !== "high") continue;
    events.push({
      ms: snap.validAt.getTime(),
      heightM: snap.tideHeightM,
      state: snap.tideState,
    });
  }
  events.sort((a, b) => a.ms - b.ms);
  return events;
}

/**
 * Lineare Interpolation eines tide-Werts zur Stunde `hourMs` zwischen zwei
 * flankierenden Events. Liefert `undefined` wenn die Stunde ausserhalb des
 * Event-Bereichs liegt (vor erstem oder nach letztem Event) oder wenn es
 * weniger als 2 Events gibt.
 *
 * Der `state` wird aus dem interpolierten Hoehenverhaeltnis zwischen low
 * und high abgeleitet (Drittel-Buckets). Klassifizierung in 5-Stufen
 * (low-low etc.) erfolgt spaeter in der Match-Engine via
 * `classifyTideSubState`, sobald `tideHeightM` + `tideRange` vorliegen.
 */
export function interpolateTideForHour(
  hourMs: number,
  events: TideEvent[],
): { heightM: number; state: "low" | "mid" | "high" } | undefined {
  if (events.length < 2) return undefined;
  // Schnell-Reject: vor dem ersten oder nach dem letzten Event keine Extrapolation.
  if (hourMs < events[0]!.ms || hourMs > events[events.length - 1]!.ms) {
    return undefined;
  }
  // Flankierendes Paar finden — linearer Scan reicht (typisch 50-80 Events
  // ueber 7-14 Tage Horizont, pro Spot einmalig vor dem hour-loop).
  let prev = events[0]!;
  let next = events[events.length - 1]!;
  for (let i = 0; i < events.length - 1; i += 1) {
    const a = events[i]!;
    const b = events[i + 1]!;
    if (a.ms <= hourMs && b.ms >= hourMs) {
      prev = a;
      next = b;
      break;
    }
  }
  const span = next.ms - prev.ms;
  if (span === 0) {
    return { heightM: prev.heightM, state: prev.state };
  }
  const t = (hourMs - prev.ms) / span;
  const heightM = prev.heightM + (next.heightM - prev.heightM) * t;

  // State-Drittel relativ zur lokalen Tide-Spanne. Bewusst NICHT global,
  // weil aufeinanderfolgende high/low-Paare bereits den gesamten Hub
  // abdecken — der relative Index ist intuitiv ("nahe high"/"nahe low").
  const lowH = Math.min(prev.heightM, next.heightM);
  const highH = Math.max(prev.heightM, next.heightM);
  const range = highH - lowH;
  if (range === 0) {
    return { heightM, state: prev.state };
  }
  const ratio = (heightM - lowH) / range;
  const state: "low" | "mid" | "high" =
    ratio < 1 / 3 ? "low" : ratio > 2 / 3 ? "high" : "mid";
  return { heightM, state };
}

/**
 * Anreichert merged hourly-Reihen mit interpolierten tide-Werten. Mutiert
 * NICHT — gibt eine neue Liste zurueck.
 *
 * - Stunden mit bereits gesetztem `tideHeightM` (= rare Stunde, in deren
 *   Bucket exakt ein tide-Event fiel via `floorToHourMs`) bleiben unangetastet.
 * - Stunden ohne `tideHeightM` bekommen Interpolation aus den flankierenden
 *   high/low-Events.
 * - Stunden ausserhalb des Event-Bereichs bleiben ohne tide.
 */
export function enrichMergedWithInterpolatedTide(
  merged: ReadonlyArray<{ validAt: Date } & MatchInput>,
  snapshots: ReadonlyArray<ForecastSnapshot>,
): Array<{ validAt: Date } & MatchInput> {
  const events = extractTideEvents([...snapshots]);
  if (events.length < 2) return merged.map((row) => ({ ...row }));
  return merged.map((row) => {
    if (typeof row.tideHeightM === "number" && Number.isFinite(row.tideHeightM)) {
      return { ...row };
    }
    const interp = interpolateTideForHour(row.validAt.getTime(), events);
    if (!interp) return { ...row };
    return {
      ...row,
      tideHeightM: interp.heightM,
      tideState: interp.state,
    };
  });
}
