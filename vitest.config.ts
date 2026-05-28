import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.spec.ts", "tests/integration/**/*.spec.ts"],
    exclude: ["tests/e2e/**", "node_modules/**"],
    environment: "node",
    globals: false,
    // Integration-Tests touchen DB-Modul-init (DATABASE_URL muss VOR
    // `@/lib/db`-Import gesetzt sein). Forks + isolate=true geben jeder
    // Test-Datei einen eigenen Prozess mit frischem Module-Cache.
    pool: "forks",
    isolate: true,
    // Integration-Tests koennen DB-Setup machen (Migration applizieren) —
    // 5s ist da knapp.
    testTimeout: 30_000,
    reporters: process.env.CI ? ["default", "github-actions"] : ["default"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      include: [
        "src/lib/match/**",
        "src/lib/sync/**",
        "src/lib/spots/repository.ts",
        "src/lib/settings/repository.ts",
        "src/lib/profiles/repository.ts",
        "src/lib/i18n/**",
      ],
      exclude: ["**/*.spec.ts", "**/*.d.ts"],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
