import { describe, expect, it } from "vitest";

import { DEFAULT_PROFILE } from "@/lib/profiles/defaults";
import { matchPointAgainstProfile, windSector } from "@/lib/match/engine";
import { convertWindSpeed } from "@/lib/match/units";
import type { ConditionsProfileJSON } from "@/lib/profiles/types";

import {
  makeFlat,
  makeMassive,
  makeOnshoreStorm,
  makePerfectSwell,
  makeSideshoreModerate,
} from "../fixtures/forecast";
import { SPOTS } from "../fixtures/spots";

describe("matchPointAgainstProfile: status", () => {
  it("clean swell and offshore wind is green", () => {
    const result = matchPointAgainstProfile(makePerfectSwell(), DEFAULT_PROFILE);
    expect(result.status).toBe("green");
    expect(result.score).toBeGreaterThanOrEqual(75);
  });

  it("an onshore storm is red", () => {
    const result = matchPointAgainstProfile(makeOnshoreStorm(), DEFAULT_PROFILE);
    // 25 kts against an onshore limit of 8 kts.
    expect(result.status).toBe("red");
  });

  it("a flat day is red", () => {
    const result = matchPointAgainstProfile(makeFlat(), DEFAULT_PROFILE);
    // 0.2 m against a minimum of 0.8 m.
    expect(result.status).toBe("red");
    expect(result.reasoning.failed.length).toBeGreaterThan(0);
  });

  it("4.5 m is red with a maximum of 3 m", () => {
    const result = matchPointAgainstProfile(makeMassive(), DEFAULT_PROFILE);
    expect(result.status).toBe("red");
  });

  it("12 kts sideshore stays below the 15 kts limit", () => {
    const result = matchPointAgainstProfile(
      makeSideshoreModerate(),
      DEFAULT_PROFILE,
    );
    expect(result.status === "green" || result.status === "yellow").toBe(true);
  });
});

describe("matchPointAgainstProfile: missing data", () => {
  it("without swell data it is red", () => {
    const result = matchPointAgainstProfile(
      { windSpeedKts: 5, tideState: "mid" },
      DEFAULT_PROFILE,
    );
    expect(result.status).toBe("red");
    expect(result.reasoning.failed.join(" ")).toMatch(/essential swell data/);
  });

  it("missing wind only warns", () => {
    const result = matchPointAgainstProfile(
      {
        swellHeightM: 1.5,
        swellPeriodS: 12,
        swellDirectionDeg: 270,
        tideState: "mid",
      },
      DEFAULT_PROFILE,
    );
    expect(result.reasoning.warnings.join(" ")).toMatch(/wind/i);
  });

  it("an empty point is red", () => {
    const result = matchPointAgainstProfile({}, DEFAULT_PROFILE);
    expect(result.status).toBe("red");
    expect(result.reasoning.failed.join(" ")).toMatch(/no forecast data/);
  });
});

describe("matchPointAgainstProfile: score", () => {
  it("stays between 0 and 100", () => {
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
  it("wind from the land is offshore", () => {
    // The beach looks west (270), so the land is in the east (90).
    expect(windSector(90, 270)).toBe("offshore");
  });

  it("wind from the sea is onshore", () => {
    expect(windSector(270, 270)).toBe("onshore");
  });

  it("south wind at a west-facing beach is sideshore right", () => {
    expect(windSector(180, 270)).toBe("sideshoreRight");
  });

  it("north wind at a west-facing beach is sideshore left", () => {
    expect(windSector(0, 270)).toBe("sideshoreLeft");
  });

  it("an unknown direction counts as onshore, the strictest limit", () => {
    expect(windSector(Number.NaN, 270)).toBe("onshore");
  });
});

describe("convertWindSpeed", () => {
  it("keeps knots as they are", () => {
    expect(convertWindSpeed(10, "kts", "kts")).toBe(10);
  });

  it("converts km/h to knots", () => {
    const r = convertWindSpeed(10, "kmh", "kts");
    expect(r).toBeCloseTo(5.4, 1);
  });

  it("converts m/s to knots", () => {
    const r = convertWindSpeed(5, "m/s", "kts");
    expect(r).toBeCloseTo(9.7, 1);
  });

  it("takes the upper end of a Beaufort step", () => {
    expect(convertWindSpeed(4, "bft", "kts")).toBe(16);
  });

  it("reads unknown units as knots", () => {
    // @ts-expect-error: old data in the database may contain anything
    expect(convertWindSpeed(7, "knots", "kts")).toBe(7);
  });
});

describe("swell direction across north", () => {
  const wrapProfile: ConditionsProfileJSON = {
    ...DEFAULT_PROFILE,
    swellDirection: { minDeg: 350, maxDeg: 10 },
  };

  it("0° lies inside 350° to 10°", () => {
    const point = {
      ...makePerfectSwell(),
      swellDirectionDeg: 0,
    };
    const result = matchPointAgainstProfile(point, wrapProfile);
    expect(
      result.reasoning.failed.filter((m) => m.includes("Direction")).length,
    ).toBe(0);
  });

  it("180° comes from behind and is red", () => {
    const point = {
      ...makePerfectSwell(),
      swellDirectionDeg: 180,
    };
    const result = matchPointAgainstProfile(point, wrapProfile);
    expect(result.status).toBe("red");
    expect(result.reasoning.failed.join(" ")).toMatch(/swellDirection/i);
  });
});

describe("default profile", () => {
  it.each(SPOTS.map((s) => [s.slug, s.coastFacingDeg]))(
    "accepts a clean swell at %s (facing %i°)",
    (_slug, coastFacingDeg) => {
      const result = matchPointAgainstProfile(
        makePerfectSwell(coastFacingDeg),
        DEFAULT_PROFILE,
      );
      expect(["green", "yellow"]).toContain(result.status);
    },
  );
});

describe("wind tolerance of 10 %", () => {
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

  it("8 % above the limit warns", () => {
    const sideshore = {
      ...makePerfectSwell(270),
      windSpeedKts: 10.8,
      windDirectionDeg: 180, // sideshore right
    };
    const result = matchPointAgainstProfile(sideshore, tight);
    expect(["yellow", "green"]).toContain(result.status);
    expect(result.reasoning.warnings.join(" ")).toMatch(/windSpeed/);
  });

  it("20 % above the limit fails", () => {
    const overlimit = {
      ...makePerfectSwell(270),
      windSpeedKts: 12,
      windDirectionDeg: 180, // sideshore right
    };
    const result = matchPointAgainstProfile(overlimit, tight);
    expect(result.status).toBe("red");
  });
});
