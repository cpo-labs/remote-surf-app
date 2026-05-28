import type { ConditionsProfileJSON } from "@/lib/db/schema";

// Public Typen fuer die Match-Engine. Halten wir bewusst flach, damit sie
// auch ausserhalb von Drizzle-Snapshot-Reihen wiederverwendbar sind (z.B.
// fuer Tests, MCP-Server, einfache Skripte).

export type MatchStatus = "green" | "yellow" | "red";

export interface MatchInput {
  swellHeightM?: number;
  swellPeriodS?: number;
  swellDirectionDeg?: number;
  /**
   * Optional precomputed swell energy in kJ/m². If absent, the engine
   * approximates it from H²×T when both height and period are present.
   */
  swellEnergyKjm2?: number;
  windSpeedKts?: number;
  windDirectionDeg?: number;
  tideHeightM?: number;
  tideState?: "low" | "mid" | "high";
  /**
   * Coast-facing direction for the spot this point applies to (degrees,
   * 0=N). When defined together with `windDirectionDeg`, the engine uses
   * sector-specific wind limits (offshore / sideshoreLeft / sideshoreRight
   * / onshore). When absent, the engine falls back to the legacy single-max
   * wind check.
   */
  coastFacingDeg?: number;
}

export interface MatchReasoning {
  /** Hart verletzte Kriterien — fuehren immer zu red. */
  failed: string[];
  /** Weiche, knappe Abweichungen — koennen yellow ausloesen. */
  warnings: string[];
}

export interface MatchResult {
  status: MatchStatus;
  /** Numerischer Score von 0 (komplett daneben) bis 100 (perfekter Match). */
  score: number;
  reasoning: MatchReasoning;
}

/**
 * Hauptfunktion der Match-Engine. Reine Funktion ohne IO.
 *
 * @param point   Forecast-Datenpunkt (alle Felder optional — fehlende Werte
 *                werden als "unbekannt" behandelt und nicht bewertet).
 * @param profile Konditionsprofil des Users (Quelle: ConditionsProfileJSON).
 * @returns       MatchResult mit Status, Score (0-100) und Begruendung.
 */
export type MatchPointFn = (
  point: MatchInput,
  profile: ConditionsProfileJSON,
) => MatchResult;

export type { ConditionsProfileJSON };
