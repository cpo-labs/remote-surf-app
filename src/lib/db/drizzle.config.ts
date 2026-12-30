import { existsSync } from "node:fs";

import { defineConfig } from "drizzle-kit";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

// Paths are relative to the repository root, where the npm scripts run.
export default defineConfig({
  schema: "./src/lib/db/schema.ts",
  out: "./src/lib/db/migrations",
  dialect: "turso",
  dbCredentials: {
    url: process.env.DATABASE_URL || "file:./data/remote-surf.db",
    authToken: process.env.DATABASE_AUTH_TOKEN || undefined,
  },
});
