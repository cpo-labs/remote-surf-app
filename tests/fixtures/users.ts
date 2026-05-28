/**
 * 10 fiktive User mit Profilen die echte Surfer-Praeferenzen abbilden:
 *   - Locale-Mix (DE, EN)
 *   - Session-Dauer-Varianz (60-180 min)
 *   - Verschiedene Zeitfenster-Kombinationen (Frueh-Vogel, Mittag, Abend)
 *   - 1-3 Spots pro User aus der spot-Fixture-Liste
 */

import { SPOTS, type SpotFixture } from "./spots";

export type Locale = "de" | "en";

export interface UserFixture {
  id: string;
  email: string;
  name: string;
  locale: Locale;
  sessionDurationMinutes: number;
  /** Spot-Slugs aus SPOTS. Reihenfolge = User-Praeferenz (erster = favorit). */
  spotSlugs: readonly string[];
  /** Vereinfachte Time-Window-Praeferenz fuer Tests. */
  preferredWindows: Array<"morning" | "lunch" | "afternoon" | "evening">;
}

export const USERS: readonly UserFixture[] = [
  {
    id: "u-anja",
    email: "anja@test.local",
    name: "Anja Becker",
    locale: "de",
    sessionDurationMinutes: 90,
    spotSlugs: ["ericeira-praia-do-sul", "ericeira-ribeira-dilhas"],
    preferredWindows: ["morning", "evening"],
  },
  {
    id: "u-ben",
    email: "ben@test.local",
    name: "Ben Carter",
    locale: "en",
    sessionDurationMinutes: 120,
    spotSlugs: ["hossegor-la-graviere"],
    preferredWindows: ["morning", "afternoon"],
  },
  {
    id: "u-chiara",
    email: "chiara@test.local",
    name: "Chiara Ricci",
    locale: "en",
    sessionDurationMinutes: 60,
    spotSlugs: ["sennen-cove", "mundaka"],
    preferredWindows: ["lunch"],
  },
  {
    id: "u-david",
    email: "david@test.local",
    name: "David Olsen",
    locale: "de",
    sessionDurationMinutes: 180,
    spotSlugs: ["sylt-westerland"],
    preferredWindows: ["morning"],
  },
  {
    id: "u-elena",
    email: "elena@test.local",
    name: "Elena Marin",
    locale: "en",
    sessionDurationMinutes: 120,
    spotSlugs: ["tofino-cox-bay"],
    preferredWindows: ["morning", "afternoon"],
  },
  {
    id: "u-felipe",
    email: "felipe@test.local",
    name: "Felipe Rojas",
    locale: "en",
    sessionDurationMinutes: 150,
    spotSlugs: ["pichilemu-punta-de-lobos"],
    preferredWindows: ["morning", "lunch", "afternoon"],
  },
  {
    id: "u-gita",
    email: "gita@test.local",
    name: "Gita Wibawa",
    locale: "en",
    sessionDurationMinutes: 90,
    spotSlugs: ["uluwatu"],
    preferredWindows: ["morning", "afternoon"],
  },
  {
    id: "u-hannes",
    email: "hannes@test.local",
    name: "Hannes Schmidt",
    locale: "de",
    sessionDurationMinutes: 120,
    spotSlugs: ["jeffreys-bay-supertubes"],
    preferredWindows: ["morning"],
  },
  {
    id: "u-ian",
    email: "ian@test.local",
    name: "Ian Roberts",
    locale: "en",
    sessionDurationMinutes: 120,
    spotSlugs: [
      "ericeira-praia-do-sul",
      "hossegor-la-graviere",
      "mundaka",
    ],
    preferredWindows: ["morning", "evening"],
  },
  {
    id: "u-julia",
    email: "julia@test.local",
    name: "Julia Vogel",
    locale: "de",
    sessionDurationMinutes: 90,
    spotSlugs: ["ericeira-ribeira-dilhas", "ericeira-praia-do-sul"],
    preferredWindows: ["morning", "lunch", "afternoon", "evening"],
  },
];

export function userById(id: string): UserFixture {
  const found = USERS.find((u) => u.id === id);
  if (!found) throw new Error(`Unknown user fixture id: ${id}`);
  return found;
}

export function spotsForUser(user: UserFixture): SpotFixture[] {
  return user.spotSlugs.map(
    (slug) => SPOTS.find((s) => s.slug === slug)!,
  );
}
