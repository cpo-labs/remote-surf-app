import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const path = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.spec.ts", "tests/integration/**/*.spec.ts"],
    // Every file gets its own process, because lib/db connects on import.
    pool: "forks",
    coverage: { include: ["src/lib/**/*.ts"], reporter: ["text", "html"] },
  },
  resolve: {
    alias: {
      "@": path("./src"),
      // Next.js provides this module. It only guards the client bundle.
      "server-only": path("./tests/fixtures/empty.ts"),
    },
  },
});
