import { describe, expect, it } from "vitest";

import { DEFAULT_PROFILE } from "@/lib/profiles/defaults";
import {
  convertWindSpeed,
  matchPointAgainstProfile,
  windSector,
} from "@/lib/match/engine";
import type { ConditionsProfileJSON } from "@/lib/db/schema";

import {
  makeFlat,
  makeMassive,
  makeOnshoreStorm,
  makePerfectSwell,
  makeSideshoreModerate,
} from "../fixtures/forecast";
import { SPOTS } from "../fixtures/spots";

/**
 * Match-Engine Unit-Tests. Decken:
 *   - Status-Klassifikation (green/yellow/red)
 *   - Score-Range (0..100)
 *   - Wind-Sektor-Klassifikation
 *   - Unit-Konvertierung (kts/kmh/m/s/bft)
 *   - Angle-Wrap-Around bei Direction-Checks
 *   - Required-Data-Gates (fehlende essentials → red)
 *   - Soft-Toleranzen (Wind, Energy, Direction)
 *   - Cross-Spot: alle 10 Fixture-Spots gegen DEFAULT_PROFILE
 */

describe("matchPointAgainstProfile — Status-Klassifikation", () => {
  it("perfekter Swell + offshore Wind = green", () => {
    const result = matchPointAgainstProfile(makePerfectSwell(), DEFAULT_PROFILE);
    expect(result.status).toBe("green");
    expect(result.score).toBeGreaterThanOrEqual(75);
  });

  it("onshore-Sturm = red oder yellow (Wind ueberzogen)", () => {
    const result = matchPointAgainstProfile(makeOnshoreStorm(), DEFAULT_PROFILE);
    // 25kts gegen onshore-max 8kts ist > 10% Toleranz → red.
    expect(result.status).toBe("red");
  });

  it("flach (kein Swell) = red (under min height)", () => {
    const result = matchPointAgainstProfile(makeFlat(), DEFAULT_PROFILE);
    // 0.2m < min 0.8m → failed entry → red.
    expect(result.status).toBe("red");
    expect(result.reasoning.failed.length).toBeGreaterThan(0);
  });

  it("massive Swell (4.5m) = red (over max height)", () => {
    const result = matchPointAgainstProfile(makeMassive(), DEFAULT_PROFILE);
    expect(result.status).toBe("red");
  });

  it("sideshore moderat (12kts in 15kts sector) = green oder yellow", () => {
    const result = matchPointAgainstProfile(
      makeSideshoreModerate(),
      DEFAULT_PROFILE,
    );
    expect(result.status === "green" || result.status === "yellow").toBe(true);
  });
});

describe("matchPointAgainstProfile — Required-Data-Gates", () => {
  it("kein Swell-Daten → red mit 'missing essential swell data'", () => {
    const result = matchPointAgainstProfile(
      { windSpeedKts: 5, tideState: "mid" },
      DEFAULT_PROFILE,
    );
    expect(result.status).toBe("red");
    expect(result.reasoning.failed.join(" ")).toMatch(/essential swell data/);
  });

  it("kein Wind-Daten → kein red, aber warning eingetragen", () => {
    const result = matchPointAgainstProfile(
      {
        swellHeightM: 1.5,
        swellPeriodS: 12,
        swellDirectionDeg: 270,
        tideState: "mid",
      },
      DEFAULT_PROFILE,
    );
    // Wind ist soft seit 2026-05 — fehlt warnt aber blockt nicht.
    expect(result.reasoning.warnings.join(" ")).toMatch(/wind/i);
  });

  it("komplett leerer Punkt → red mit 'no forecast data'", () => {
    const result = matchPointAgainstProfile({}, DEFAULT_PROFILE);
    expect(result.status).toBe("red");
    expect(result.reasoning.failed.join(" ")).toMatch(/no forecast data/);
  });
});

describe("matchPointAgainstProfile — Score-Range", () => {
  it("score liegt immer zwischen 0 und 100", () => {
    const cases = [
      makePerfectSwell(),
      makeOnshoreStorm(),
      makeFlat(),
      makeMassive(),
      makeSideshoreModerate(),
    ];
    for (const point of cases) {
      const { score } = matchPointAgainstProfile(point, DEFAULT_PROFILE);
      expect(score).toBeGreaterThanOrEqual(0);
      expect(score).toBeLessThanOrEqual(100);
    }
  });
});

describe("windSector", () => {
  it("Wind direkt vom Land = offshore", () => {
    // Kueste schaut nach Westen (270°), Land liegt im Osten (90°).
    // Wind kommt von Osten (90°) → offshore.
    expect(windSector(90, 270)).toBe("offshore");
  });

  it("Wind direkt vom Meer = onshore", () => {
    // Kueste 270° (Westen), Wind aus Westen (270°) → onshore.
    expect(windSector(270, 270)).toBe("onshore");
  });

  it("Wind senkrecht aus Sueden = sideshore", () => {
    // Kueste 270° (Westen), Land = 90°. Sued (180°) ist 90° clockwise von 90°.
    expect(windSector(180, 270)).toBe("sideshoreRight");
  });

  it("Wind senkrecht aus Norden = sideshore links", () => {
    expect(windSector(0, 270)).toBe("sideshoreLeft");
  });

  it("Bad-Input (NaN) faellt auf onshore (konservativ)", () => {
    expect(windSector(Number.NaN, 270)).toBe("onshore");
  });
});

describe("convertWindSpeed", () => {
  it("kts → kts (no-op)", () => {
    expect(convertWindSpeed(10, "kts", "kts")).toBe(10);
  });

  it("kmh → kts (10 kmh ≈ 5.4 kts)", () => {
    const r = convertWindSpeed(10, "kmh", "kts");
    expect(r).toBeCloseTo(5.4, 1);
  });

  it("m/s → kts (5 m/s ≈ 9.7 kts)", () => {
    const r = convertWindSpeed(5, "m/s", "kts");
    expect(r).toBeCloseTo(9.7, 1);
  });

  it("bft → kts (Beaufort 4 = 16 kts maximum)", () => {
    expect(convertWindSpeed(4, "bft", "kts")).toBe(16);
  });

  it("unbekannte unit faellt auf kts (defensive)", () => {
    // @ts-expect-error — testing runtime fallback
    expect(convertWindSpeed(7, "knots", "kts")).toBe(7);
  });
});

describe("angle wrap-around (swell direction)", () => {
  // Spezial-Profil mit wrap-around-Range: 350° bis 10° (ueber Norden).
  const wrapProfile: ConditionsProfileJSON = {
    ...DEFAULT_PROFILE,
    swellDirection: { minDeg: 350, maxDeg: 10 },
  };

  it("0° liegt im wrap-Range [350, 10]", () => {
    const point = {
      ...makePerfectSwell(),
      swellDirectionDeg: 0,
    };
    const result = matchPointAgainstProfile(point, wrapProfile);
    // 0° ist im Range → kein failed-entry fuer direction.
    expect(
      result.reasoning.failed.filter((m) => m.includes("Direction")).length,
    ).toBe(0);
  });

  it("180° (genau gegenueber) ist hard-fail", () => {
    const point = {
      ...makePerfectSwell(),
      swellDirectionDeg: 180,
    };
    const result = matchPointAgainstProfile(point, wrapProfile);
    expect(result.status).toBe("red");
    expect(result.reasoning.failed.join(" ")).toMatch(/swellDirection/i);
  });
});

describe("Cross-Spot: jeden Spot mit DEFAULT_PROFILE matchen", () => {
  it.each(SPOTS.map((s) => [s.slug, s.coastFacingDeg]))(
    "spot=%s coast=%i → DEFAULT_PROFILE gibt klassifizierbaren Status",
    (_slug, coastFacingDeg) => {
      const result = matchPointAgainstProfile(
        makePerfectSwell(coastFacingDeg),
        DEFAULT_PROFILE,
      );
      // Perfect-Swell sollte fuer jeden Spot mit DEFAULT_PROFILE green sein.
      expect(["green", "yellow"]).toContain(result.status);
    },
  );
});

describe("Soft-Toleranz Wind (10%)", () => {
  // Profil mit max=10kts. 10.8kts ist innerhalb 10% Toleranz → yellow.
  const tight: ConditionsProfileJSON = {
    ...DEFAULT_PROFILE,
    wind: {
      ...DEFAULT_PROFILE.wind,
      maxBySector: {
        offshore: 25,
        sideshoreLeft: 10,
        sideshoreRight: 10,
        onshore: 8,
      },
    },
  };

  it("Wind 10.8kts gegen 10kts (8% over) = yellow nicht red", () => {
    // sideshoreRight: 90° clockwise vom Land-Vektor (opposite).
    const sideshore = {
      ...makePerfectSwell(270),
      windSpeedKts: 10.8,
      // opposite=90, sideshoreRight = 90+90 = 180.
      windDirectionDeg: 180,
    };
    const result = matchPointAgainstProfile(sideshore, tight);
    expect(["yellow", "green"]).toContain(result.status);
    expect(result.reasoning.warnings.join(" ")).toMatch(/Toleranz|windSpeed/);
  });

  it("Wind 12kts gegen 10kts (20% over) = red", () => {
    const overlimit = {
      ...makePerfectSwell(270),
      windSpeedKts: 12,
      windDirectionDeg: 180, // sideshoreRight
    };
    const result = matchPointAgainstProfile(overlimit, tight);
    expect(result.status).toBe("red");
  });
});
