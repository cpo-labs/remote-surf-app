import { config as dotenvConfig } from "dotenv";
dotenvConfig({ path: ".env.local" });

import { defineConfig } from "drizzle-kit";

const DATABASE_URL =
  process.env.DATABASE_URL ?? "file:./data/remote-surf.db";
const isTurso =
  DATABASE_URL.startsWith("libsql:") || DATABASE_URL.startsWith("https:");

export default defineConfig({
  // Paths are relative to the repo root (where drizzle-kit is invoked from
  // via `npm run db:*`), not to this file.
  schema: "./src/lib/db/schema.ts",
  out: "./src/lib/db/migrations",
  dialect: isTurso ? "turso" : "sqlite",
  dbCredentials: isTurso
    ? {
        url: DATABASE_URL,
        authToken: process.env.DATABASE_AUTH_TOKEN,
      }
    : { url: DATABASE_URL },
  strict: true,
  verbose: true,
});
