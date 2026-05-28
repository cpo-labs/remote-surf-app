import { describe, expect, it } from "vitest";

import { parseAcceptLanguage } from "@/lib/i18n/accept-language";

describe("parseAcceptLanguage", () => {
  it("falls back to en for a missing header", () => {
    expect(parseAcceptLanguage(null)).toBe("en");
  });

  it("falls back to en for an empty header", () => {
    expect(parseAcceptLanguage("")).toBe("en");
  });

  it("falls back to en for a wildcard header", () => {
    expect(parseAcceptLanguage("*")).toBe("en");
  });

  it("returns de for a plain de tag", () => {
    expect(parseAcceptLanguage("de")).toBe("de");
  });

  it("returns de for regional de variants", () => {
    expect(parseAcceptLanguage("de-DE")).toBe("de");
    expect(parseAcceptLanguage("de-AT")).toBe("de");
  });

  it("returns de for a realistic German browser header", () => {
    expect(parseAcceptLanguage("de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7")).toBe(
      "de",
    );
  });

  it("returns en for a realistic English browser header", () => {
    expect(parseAcceptLanguage("en-US,en;q=0.9")).toBe("en");
  });

  it("returns en for an unsupported language", () => {
    expect(parseAcceptLanguage("fr-FR,fr;q=0.9")).toBe("en");
  });

  it("picks the first supported tag in order — de before en", () => {
    expect(parseAcceptLanguage("fr,de;q=0.9,en;q=0.8")).toBe("de");
  });

  it("skips unsupported tags and finds a later de tag", () => {
    expect(parseAcceptLanguage("fr-FR,fr;q=0.9,de;q=0.8")).toBe("de");
  });

  it("is case-insensitive", () => {
    expect(parseAcceptLanguage("DE-de")).toBe("de");
    expect(parseAcceptLanguage("EN-US")).toBe("en");
  });

  it("does not treat a substring match as a language tag", () => {
    // "den" / "english" duerfen NICHT als de/en durchgehen — nur exakte Tags
    // oder `xx-`-Varianten zaehlen.
    expect(parseAcceptLanguage("den,english")).toBe("en");
  });
});
