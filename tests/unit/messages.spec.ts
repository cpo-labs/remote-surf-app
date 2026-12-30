import { describe, expect, it } from "vitest";

import de from "@/lib/i18n/de.json";
import { t } from "@/lib/i18n/dict";
import en from "@/lib/i18n/en.json";

/** "a.b.c" -> placeholders used in the text. */
function flatten(node: object, path = ""): Record<string, string[]> {
  return Object.assign(
    {},
    ...Object.entries(node).map(([key, value]: [string, unknown]) =>
      typeof value === "string"
        ? { [path + key]: (value.match(/\{\w+\}/g) ?? []).sort() }
        : flatten(value as object, `${path}${key}.`),
    ),
  );
}

describe("messages", () => {
  it("German and English have the same keys and placeholders", () => {
    expect(flatten(de)).toEqual(flatten(en));
  });

  it("fills in values", () => {
    expect(t("en", "spots.count", { count: 0, max: 5 })).toBe("0 of 5");
  });
});
